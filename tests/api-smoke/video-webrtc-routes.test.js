#!/usr/bin/env node
/**
 * Tests API — sessions WebRTC (WHEP) et relecture NVR.
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - POST /api/video/cameras/:id/whep ;
 * - POST /api/video/sessions/:token/close ;
 * - GET /api/video/sessions ;
 * - POST /api/video/cameras/:id/playback.
 *
 * Aucun flux vidéo ni proxy : seules la base, les sessions en mémoire et les
 * validations HTTP sont exercées.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoWebrtcRoutes } = await import('../../apps/api/videoWebrtcRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');
const { getSession, storeSession } = await import('../../apps/api/videoProxyService.js');

const CAMERA_ID = 9801;
const DISABLED_CAMERA_ID = 9802;
const SESSION_TOKEN = 'test-webrtc-active';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user =
    req.get('x-test-user') === 'admin'
      ? { id: 981, name: 'video-admin', isAdmin: true, permissions: {} }
      : { id: 982, name: 'video-user', isAdmin: false, permissions: {} };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ error: 'Accès refusé' });
  next();
}

async function send(key, method, path, body) {
  const headers = { 'x-test-user': key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function cleanup() {
  db.prepare('DELETE FROM video_access_logs WHERE camera_id IN (?, ?)').run(
    CAMERA_ID,
    DISABLED_CAMERA_ID,
  );
  db.prepare('DELETE FROM video_sessions WHERE camera_id IN (?, ?)').run(
    CAMERA_ID,
    DISABLED_CAMERA_ID,
  );
  db.prepare('DELETE FROM cameras WHERE id IN (?, ?)').run(CAMERA_ID, DISABLED_CAMERA_ID);
}

before(async () => {
  cleanup();
  db.prepare(
    `INSERT INTO cameras (id, name, ip, rtsp_url, enabled)
     VALUES (?, 'WebRTC test', '127.0.0.1', 'rtsp://127.0.0.1:1/live', 1)`,
  ).run(CAMERA_ID);
  db.prepare(
    `INSERT INTO cameras (id, name, ip, enabled)
     VALUES (?, 'WebRTC disabled', '127.0.0.1', 0)`,
  ).run(DISABLED_CAMERA_ID);

  const app = express();
  app.use(express.json());
  setupVideoWebrtcRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('vidéo — sessions WebRTC et relecture', () => {
  it('valide les routes WHEP et refuse les caméras absentes ou désactivées', async () => {
    const forbidden = await send('user', 'GET', '/api/video/sessions');
    assert.equal(forbidden.status, 403);

    const badId = await send('admin', 'POST', '/api/video/cameras/abc/whep', { sdp: 'v=0' });
    assert.equal(badId.status, 400);
    assert.deepEqual(badId.body, { success: false, error: 'ID invalide' });

    const missing = await send('admin', 'POST', '/api/video/cameras/999999/whep', { sdp: 'v=0' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, {
      success: false,
      error: 'Caméra introuvable ou désactivée',
    });

    const disabled = await send('admin', 'POST', `/api/video/cameras/${DISABLED_CAMERA_ID}/whep`, {
      sdp: 'v=0',
    });
    assert.equal(disabled.status, 404);

    const noSdp = await send('admin', 'POST', `/api/video/cameras/${CAMERA_ID}/whep`, {});
    assert.equal(noSdp.status, 400);

    const unreachable = await send('admin', 'POST', `/api/video/cameras/${CAMERA_ID}/whep`, {
      sdp: 'v=0',
    });
    assert.equal(unreachable.status, 502);
    assert.equal(unreachable.body.success, false);
    assert.equal(unreachable.body.code, 'SOURCE_UNREACHABLE');
  });

  it('liste les sessions actives et ferme une session WHEP', async () => {
    db.prepare(
      `INSERT INTO video_sessions (camera_id, user_id, session_token, status)
       VALUES (?, 981, ?, 'active')`,
    ).run(CAMERA_ID, SESSION_TOKEN);
    storeSession(SESSION_TOKEN, { cameraId: CAMERA_ID, userId: 981, location: null });

    const list = await send('admin', 'GET', '/api/video/sessions');
    assert.equal(list.status, 200);
    const found = list.body.find((session) => session.session_token === SESSION_TOKEN);
    assert.ok(found);
    assert.equal(found.camera_name, 'WebRTC test');

    const closed = await send('admin', 'POST', `/api/video/sessions/${SESSION_TOKEN}/close`);
    assert.equal(closed.status, 200);
    assert.deepEqual(closed.body, { success: true });

    const row = db
      .prepare('SELECT status, ended_at FROM video_sessions WHERE session_token = ?')
      .get(SESSION_TOKEN);
    assert.equal(row.status, 'closed');
    assert.ok(row.ended_at);
    assert.equal(getSession(SESSION_TOKEN), null);

    const log = db
      .prepare(`SELECT * FROM video_access_logs WHERE camera_id = ? AND action = 'stop_stream'`)
      .get(CAMERA_ID);
    assert.ok(log);

    const unknown = await send('admin', 'POST', '/api/video/sessions/inconnue/close');
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.body, { success: true });
  });

  it('valide la relecture NVR avant toute ouverture de flux', async () => {
    const payload = {
      sdp: 'v=0',
      startTime: '2026-12-18 00:00:00',
      endTime: '2026-12-18 01:00:00',
    };

    const invalidBody = await send('admin', 'POST', `/api/video/cameras/${CAMERA_ID}/playback`, {});
    assert.equal(invalidBody.status, 400);

    const badId = await send('admin', 'POST', '/api/video/cameras/abc/playback', payload);
    assert.equal(badId.status, 400);
    assert.deepEqual(badId.body, { success: false, error: 'ID invalide' });

    const missing = await send('admin', 'POST', '/api/video/cameras/999999/playback', payload);
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, {
      success: false,
      error: 'Caméra introuvable ou désactivée',
    });

    const noChannel = await send(
      'admin',
      'POST',
      `/api/video/cameras/${CAMERA_ID}/playback`,
      payload,
    );
    assert.equal(noChannel.status, 400);
    assert.deepEqual(noChannel.body, {
      success: false,
      error: 'Cette caméra ne supporte pas la relecture',
    });
  });
});
