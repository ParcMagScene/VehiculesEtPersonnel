#!/usr/bin/env node
/**
 * Tests API — presets vidéo multi-caméras (routes CRUD).
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - GET    /api/video/presets ;
 * - POST   /api/video/presets ;
 * - PUT    /api/video/presets/:id ;
 * - DELETE /api/video/presets/:id.
 *
 * Aucun flux vidéo ni proxy : seules la base et les routes sont exercées.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const TEST_USER_ID = 777;

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: TEST_USER_ID, name: 'presets', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

let server;
let baseUrl;

function cleanup() {
  db.prepare('DELETE FROM camera_presets WHERE user_id = ?').run(TEST_USER_ID);
}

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
  cleanup();
  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('vidéo — presets CRUD', () => {
  it('crée un preset puis le relit dans la liste', async () => {
    const created = await send('POST', '/api/video/presets', {
      name: 'test-preset-a',
      camera_ids: [1, 2],
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'test-preset-a');
    assert.deepEqual(created.body.camera_ids, [1, 2]);
    assert.equal(created.body.size, 2);

    const list = await send('GET', '/api/video/presets');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));
    assert.ok(list.body.some((p) => p.id === created.body.id && p.name === 'test-preset-a'));
  });

  it('modifie puis supprime un preset', async () => {
    const created = await send('POST', '/api/video/presets', {
      name: 'test-preset-b',
      camera_ids: [1, 2],
    });
    const id = created.body.id;

    const updated = await send('PUT', `/api/video/presets/${id}`, {
      name: 'test-preset-b2',
      camera_ids: [1, 2, 3],
      size: 3,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'test-preset-b2');
    assert.deepEqual(updated.body.camera_ids, [1, 2, 3]);
    assert.equal(updated.body.size, 3);

    const deleted = await send('DELETE', `/api/video/presets/${id}`);
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, { success: true });

    const missing = await send('DELETE', `/api/video/presets/${id}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'Preset introuvable');
  });

  it('refuse un identifiant ou un corps invalide', async () => {
    const badId = await send('PUT', '/api/video/presets/abc', {});
    assert.equal(badId.status, 400);

    const badBody = await send('POST', '/api/video/presets', {
      name: 'test-preset-c',
      camera_ids: [1],
    });
    assert.equal(badBody.status, 400);
  });
});
