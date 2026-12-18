#!/usr/bin/env node
/**
 * Tests API — sérialisation d'un équipement (UID ou scission).
 *
 * Couvre les contrats HTTP extraits de equipmentRoutes.js :
 * - POST /api/equipment/:id/serialize.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupEquipmentSerializeRoutes } =
  await import('../../apps/api/equipmentSerializeRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'serialize-test@local', 'serialize-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'serialize-test', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

let server;
let baseUrl;

async function send(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const app = express();
  app.use(express.json());
  setupEquipmentSerializeRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('equipment — sérialisation', () => {
  it('attribue un UID à une ligne unique et refuse une seconde sérialisation', async () => {
    const ghost = await send('POST', '/api/equipment/999999/serialize');
    assert.equal(ghost.status, 404);
    assert.deepEqual(ghost.body, { success: false, error: 'Équipement introuvable' });

    const equipmentId = Number(
      db
        .prepare(
          "INSERT INTO equipment (name, reference, stock_quantity) VALUES ('Ligne unique', 'REF-UNIQUE', 1)",
        )
        .run().lastInsertRowid,
    );

    const created = await send('POST', `/api/equipment/${equipmentId}/serialize`);
    assert.equal(created.status, 200);
    assert.equal(created.body.success, true);
    assert.equal(created.body.deletedId, null);
    assert.equal(created.body.created.length, 1);
    assert.ok(created.body.created[0].uid);
    assert.match(created.body.message, /sérialisé — UID/);

    const duplicate = await send('POST', `/api/equipment/${equipmentId}/serialize`);
    assert.equal(duplicate.status, 400);
    assert.deepEqual(duplicate.body, {
      success: false,
      error: 'Cet équipement possède déjà un UID et sa quantité est de 1',
    });
  });

  it('exige des numéros de série distincts pour scinder une ligne déjà sérialisée', async () => {
    const equipmentId = Number(
      db
        .prepare(
          "INSERT INTO equipment (name, reference, serial_number, stock_quantity) VALUES ('Lot', 'REF-LOT', 'SN-LOT-BASE', 3)",
        )
        .run().lastInsertRowid,
    );

    const missingSerials = await send('POST', `/api/equipment/${equipmentId}/serialize`);
    assert.equal(missingSerials.status, 400);
    assert.match(missingSerials.body.error, /3 numéros de série distincts/);

    const tooFew = await send('POST', `/api/equipment/${equipmentId}/serialize`, {
      serials: ['SN-A', 'SN-A'],
    });
    assert.equal(tooFew.status, 400);
  });
});
