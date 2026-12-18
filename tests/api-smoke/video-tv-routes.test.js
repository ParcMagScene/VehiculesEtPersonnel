#!/usr/bin/env node
/**
 * Tests API — routes TV de la vidéo (jeton d'écran X-TV-Token).
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - GET /api/video/tv/cameras ;
 * - POST /api/video/tv/cameras/:id/whep.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const TOKEN = 'tv-smoke-token-1234567890';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoTvRoutes } = await import('../../apps/api/videoTvRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO display_screens (name, token, is_active) VALUES ('TV smoke', ?, 1)`,
).run(TOKEN);

let server;
let baseUrl;

async function send(method, path, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-TV-Token'] = token;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  db.prepare('DELETE FROM cameras WHERE enabled = 1').run();
  const app = express();
  app.use(express.json());
  setupVideoTvRoutes(app);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.prepare('DELETE FROM display_screens WHERE token = ?').run(TOKEN);
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('vidéo — routes TV', () => {
  it('exige un jeton TV valide pour lister les caméras', async () => {
    const missing = await send('GET', '/api/video/tv/cameras');
    assert.equal(missing.status, 401);

    const unknown = await send(
      'GET',
      '/api/video/tv/cameras',
      undefined,
      'unknown-token-1234567890',
    );
    assert.equal(unknown.status, 403);

    const list = await send('GET', '/api/video/tv/cameras', undefined, TOKEN);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, []);
  });

  it('valide le corps WHEP TV et refuse une caméra inconnue', async () => {
    const missing = await send('POST', '/api/video/tv/cameras/999999/whep', { sdp: 'offer' });
    assert.equal(missing.status, 401);

    const invalidBody = await send('POST', '/api/video/tv/cameras/999999/whep', {}, TOKEN);
    assert.equal(invalidBody.status, 400);

    const badId = await send('POST', '/api/video/tv/cameras/abc/whep', { sdp: 'offer' }, TOKEN);
    assert.equal(badId.status, 400);
    assert.deepEqual(badId.body, { success: false, error: 'ID invalide' });

    const ghost = await send('POST', '/api/video/tv/cameras/999999/whep', { sdp: 'offer' }, TOKEN);
    assert.equal(ghost.status, 404);
    assert.deepEqual(ghost.body, { success: false, error: 'Caméra introuvable' });
  });
});
