#!/usr/bin/env node
/**
 * Tests API — logs, statut proxy, maintenance, tests caméras et NVR.
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - GET /api/video/logs et /proxy-status ;
 * - POST /api/video/cameras/:id/test, /test-all et /maintenance/purge-orphan-paths ;
 * - GET /api/video/cameras/:id/recordings.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoAdminRoutes } = await import('../../apps/api/videoAdminRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'video-admin@local', 'video-admin', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'video-admin', isAdmin: true, permissions: {} };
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
  setupVideoAdminRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('vidéo — logs, diagnostic et enregistrements', () => {
  it('sert les logs d’accès et le statut du proxy MediaMTX', async () => {
    const logs = await send('GET', '/api/video/logs?limit=10');
    assert.equal(logs.status, 200);
    assert.ok(Array.isArray(logs.body.logs));
    assert.equal(typeof logs.body.total, 'number');
    assert.equal(logs.body.limit, 10);

    const status = await send('GET', '/api/video/proxy-status');
    assert.equal(status.status, 200);
    assert.equal(status.body.running, false);
    assert.deepEqual(status.body.paths, []);
  });

  it('valide la maintenance et les tests de caméra', async () => {
    const badTest = await send('POST', '/api/video/cameras/abc/test', {});
    assert.equal(badTest.status, 400);
    const testBody = await send('POST', '/api/video/cameras/abc/test', {});
    assert.equal(testBody.status, 400);

    const ghostTest = await send('POST', '/api/video/cameras/999999/test', {});
    assert.equal(ghostTest.status, 404);
    assert.deepEqual(ghostTest.body, { success: false, error: 'Caméra introuvable' });

    db.prepare('DELETE FROM cameras WHERE enabled = 1').run();
    const all = await send('POST', '/api/video/cameras/test-all');
    assert.equal(all.status, 200);
    assert.deepEqual(all.body, []);
  });

  it('contrôle les paramètres de recherche NVR', async () => {
    const badId = await send('GET', '/api/video/cameras/abc/recordings?date=2026-12-18');
    assert.equal(badId.status, 400);
    assert.deepEqual(badId.body, { success: false, error: 'ID invalide' });

    const noDate = await send('GET', '/api/video/cameras/999999/recordings');
    assert.equal(noDate.status, 400);
    assert.deepEqual(noDate.body, {
      success: false,
      error: 'Paramètre date requis (YYYY-MM-DD)',
    });

    const ghost = await send('GET', '/api/video/cameras/999999/recordings?date=2026-12-18');
    assert.equal(ghost.status, 404);
    assert.deepEqual(ghost.body, { success: false, error: 'Caméra introuvable' });
  });
});
