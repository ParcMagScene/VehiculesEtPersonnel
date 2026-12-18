#!/usr/bin/env node
/**
 * Tests API — rapport groupé et temps d'utilisation du parc matériel.
 *
 * Couvre les contrats HTTP extraits de equipmentRoutes.js :
 * - POST /api/equipment/report ;
 * - GET/POST /api/equipment/:id/usage-time.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupEquipmentUsageRoutes } = await import('../../apps/api/equipmentUsageRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'usage-test@local', 'usage-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'usage-test', isAdmin: true, permissions: {} };
  next();
}

let server;
let baseUrl;
let plainId;
let serializedId;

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
  plainId = Number(
    db
      .prepare("INSERT INTO equipment (name, reference) VALUES ('Équipement usage', 'REF-USAGE')")
      .run().lastInsertRowid,
  );
  serializedId = Number(
    db
      .prepare(
        "INSERT INTO equipment (name, reference, serial_number) VALUES ('Équipement sérialisé', 'REF-SER', 'SN-USAGE-1')",
      )
      .run().lastInsertRowid,
  );

  const app = express();
  app.use(express.json());
  setupEquipmentUsageRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('equipment — rapport groupé et temps d’utilisation', () => {
  it('valide la sélection et renvoie les détails groupés', async () => {
    const invalid = await send('POST', '/api/equipment/report', { equipment_ids: [] });
    assert.equal(invalid.status, 400);

    const report = await send('POST', '/api/equipment/report', { equipment_ids: [plainId] });
    assert.equal(report.status, 200);
    assert.equal(report.body.success, true);
    assert.equal(report.body.data.length, 1);
    assert.equal(report.body.data[0].id, plainId);
    assert.deepEqual(report.body.data[0].usage_history, []);
  });

  it('réserve le temps d’utilisation aux équipements sérialisés', async () => {
    const ghost = await send('GET', '/api/equipment/999999/usage-time');
    assert.equal(ghost.status, 404);
    assert.deepEqual(ghost.body, { success: false, error: 'Équipement non trouvé' });

    const plain = await send('GET', `/api/equipment/${plainId}/usage-time`);
    assert.equal(plain.status, 400);
    assert.match(plain.body.error, /sérialisés/);

    const empty = await send('GET', `/api/equipment/${serializedId}/usage-time`);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, { success: true, data: [] });
  });

  it('enregistre un relevé horaire valide', async () => {
    const badDate = await send('POST', `/api/equipment/${serializedId}/usage-time`, {
      usage_date: '2026-13-40',
      hours: 2,
    });
    assert.equal(badDate.status, 400);
    assert.deepEqual(badDate.body, { success: false, error: 'Date de relevé invalide' });

    const badHours = await send('POST', `/api/equipment/${serializedId}/usage-time`, {
      usage_date: '2026-12-18',
      hours: -1,
    });
    assert.equal(badHours.status, 400);
    assert.match(badHours.body.error, /positif ou nul/);

    const created = await send('POST', `/api/equipment/${serializedId}/usage-time`, {
      usage_date: '2026-12-18',
      hours: 3.5,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.data.hours, 3.5);
    assert.equal(created.body.data.usage_date, '2026-12-18');

    const list = await send('GET', `/api/equipment/${serializedId}/usage-time`);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 1);
    assert.equal(list.body.data[0].hours, 3.5);
  });
});
