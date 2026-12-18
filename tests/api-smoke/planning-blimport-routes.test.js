#!/usr/bin/env node
/**
 * Tests API — sous-modules BL/BP extraits de planning/blImportRoutes.js.
 *
 * Vérifie :
 * - GET /api/planning/bl-imports et /:id (routeur principal) ;
 * - GET /api/planning/bp-items (articles BP) ;
 * - PUT /api/planning/bp-items/:id/match (matching matériel) ;
 * - extractAFFromFilename (helpers).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { extractAFFromFilename } = await import('../../apps/api/planning/blImportHelpers.js');
const { setupBLImportRoutes } = await import('../../apps/api/planning/blImportRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'bl-test@local', 'bl-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'bl-test', isAdmin: true, permissions: {} };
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
  setupBLImportRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('planning — sous-modules BL/BP', () => {
  it('extrait un numéro d’affaire depuis un nom de fichier', () => {
    assert.equal(extractAFFromFilename('BL-AF12345.pdf'), 'AF12345');
    assert.equal(extractAFFromFilename('document.pdf'), null);
  });

  it('liste les imports BL et refuse un import inconnu', async () => {
    const list = await send('GET', '/api/planning/bl-imports');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));

    const missing = await send('GET', '/api/planning/bl-imports/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Import BL non trouvé' });
  });

  it('liste les articles BP d’une affaire sans article', async () => {
    const items = await send('GET', '/api/planning/bp-items?affaire_id=AF-TEST');
    assert.equal(items.status, 200);
    assert.ok(Array.isArray(items.body.items));
    assert.equal(items.body.total, 0);
  });

  it('route le matching matériel d’un article BP', async () => {
    const res = await send('PUT', '/api/planning/bp-items/999999/match', {});
    assert.ok([400, 404].includes(res.status));
  });
});
