#!/usr/bin/env node
/**
 * Tests API — PTZ, snapshots et image du flux vidéo.
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - POST /api/video/cameras/:id/ptz ;
 * - GET /api/video/cameras/:id/snapshot ;
 * - GET /api/video/cameras/:id/frame.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoCaptureRoutes } = await import('../../apps/api/videoCaptureRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'capture-test', isAdmin: true, permissions: {} };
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
  db.prepare('DELETE FROM cameras WHERE id = 999999').run();
  const app = express();
  app.use(express.json());
  setupVideoCaptureRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('vidéo — PTZ, snapshot et image du flux', () => {
  it('valide les commandes PTZ et refuse une caméra inconnue', async () => {
    const invalid = await send('POST', '/api/video/cameras/999999/ptz', { command: 'spin' });
    assert.equal(invalid.status, 400);

    const ghost = await send('POST', '/api/video/cameras/999999/ptz', { command: 'left' });
    assert.equal(ghost.status, 404);
    assert.deepEqual(ghost.body, { success: false, error: 'Caméra introuvable' });

    const badId = await send('POST', '/api/video/cameras/abc/ptz', { command: 'left' });
    assert.equal(badId.status, 400);
    assert.deepEqual(badId.body, { success: false, error: 'ID invalide' });
  });

  it('refuse snapshot et frame pour un identifiant invalide ou inconnu', async () => {
    const badSnapshot = await send('GET', '/api/video/cameras/abc/snapshot');
    assert.equal(badSnapshot.status, 400);
    assert.deepEqual(badSnapshot.body, { success: false, error: 'ID invalide' });

    const ghostSnapshot = await send('GET', '/api/video/cameras/999999/snapshot');
    assert.equal(ghostSnapshot.status, 404);
    assert.deepEqual(ghostSnapshot.body, { success: false, error: 'Caméra introuvable' });

    const badFrame = await send('GET', '/api/video/cameras/abc/frame');
    assert.equal(badFrame.status, 400);
    assert.deepEqual(badFrame.body, { success: false, error: 'ID invalide' });

    const ghostFrame = await send('GET', '/api/video/cameras/999999/frame');
    assert.equal(ghostFrame.status, 404);
    assert.deepEqual(ghostFrame.body, { success: false, error: 'Caméra introuvable' });
  });
});
