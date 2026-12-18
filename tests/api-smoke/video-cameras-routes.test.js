#!/usr/bin/env node
/**
 * Tests API — routes caméras et surveillance (`videoCamerasRoutes.js`).
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - GET/POST/PUT/DELETE /api/video/cameras ;
 * - POST /api/video/cameras/password ;
 * - GET /api/video/surveillance et PUT /api/video/cameras/:id/surveillance.
 *
 * Aucun flux vidéo ni proxy : seules la base et les routes sont exercées.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoCamerasRoutes } = await import('../../apps/api/videoCamerasRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');
const { ensureCameraPlanColumns, ensurePlatesTable } =
  await import('../../apps/api/migrations/video-v1.js');
const { ensurePlateAlertBlocksTable } = await import('../../apps/api/videoPlateAlertBlocks.js');
const { ensurePlateAlertsTable, ensurePlateMarksTable } =
  await import('../../apps/api/videoPlateMarks.js');

const CAMERA_NAMES = ['test-cam-a', 'test-cam-a2', 'test-cam-b'];

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user =
    req.get('x-test-user') === 'admin'
      ? { id: 401, name: 'video-admin', isAdmin: true, permissions: {} }
      : { id: 402, name: 'video-user', isAdmin: false, permissions: {} };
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
  const placeholders = CAMERA_NAMES.map(() => '?').join(', ');
  db.prepare(`DELETE FROM cameras WHERE name IN (${placeholders})`).run(...CAMERA_NAMES);
}

before(async () => {
  cleanup();
  ensureCameraPlanColumns(db);
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  ensurePlateAlertsTable(db);
  ensurePlateAlertBlocksTable(db);

  const app = express();
  app.use(express.json());
  setupVideoCamerasRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('vidéo — caméras et surveillance', () => {
  it('gère le CRUD des caméras sans exposer les secrets', async () => {
    const forbidden = await send('user', 'GET', '/api/video/cameras');
    assert.equal(forbidden.status, 403);

    const invalid = await send('admin', 'POST', '/api/video/cameras', { name: 'Sans IP' });
    assert.equal(invalid.status, 400);

    const badIp = await send('admin', 'POST', '/api/video/cameras', {
      name: 'test-cam-a',
      ip: 'pas une ip !',
    });
    assert.equal(badIp.status, 400);

    const created = await send('admin', 'POST', '/api/video/cameras', {
      name: 'test-cam-a',
      brand: 'Dahua',
      ip: '192.168.1.50',
      password: 'secret-cam',
      enabled: false,
      channel: 2,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'test-cam-a');
    assert.equal(created.body.has_password, true);
    assert.equal(created.body.has_custom_rtsp_url, false);
    assert.equal(created.body.password_encrypted, undefined);
    assert.equal(created.body.rtsp_url, undefined);
    assert.equal(typeof created.body.recordEnabled, 'boolean');
    const cameraId = created.body.id;

    const list = await send('admin', 'GET', '/api/video/cameras');
    assert.equal(list.status, 200);
    const found = list.body.find((c) => c.id === cameraId);
    assert.ok(found);
    assert.equal(found.password_encrypted, undefined);

    const detail = await send('admin', 'GET', `/api/video/cameras/${cameraId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, cameraId);
    assert.equal(detail.body.has_password, true);

    const badId = await send('admin', 'GET', '/api/video/cameras/abc');
    assert.equal(badId.status, 400);

    const missing = await send('admin', 'GET', '/api/video/cameras/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Caméra introuvable' });

    const updated = await send('admin', 'PUT', `/api/video/cameras/${cameraId}`, {
      name: 'test-cam-a2',
      password: '',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'test-cam-a2');
    assert.equal(updated.body.has_password, true);

    const missingPut = await send('admin', 'PUT', '/api/video/cameras/999999', {
      name: 'Inconnue',
    });
    assert.equal(missingPut.status, 404);

    const password = await send('admin', 'POST', '/api/video/cameras/password', {
      password: 'nouveau-secret',
    });
    assert.equal(password.status, 200);
    assert.equal(password.body.success, true);
    assert.ok(password.body.updated >= 1);

    const invalidPassword = await send('admin', 'POST', '/api/video/cameras/password', {});
    assert.equal(invalidPassword.status, 400);

    const badDelete = await send('admin', 'DELETE', '/api/video/cameras/abc');
    assert.equal(badDelete.status, 400);

    const missingDelete = await send('admin', 'DELETE', '/api/video/cameras/999999');
    assert.equal(missingDelete.status, 404);

    const removed = await send('admin', 'DELETE', `/api/video/cameras/${cameraId}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.success, true);
    assert.ok(removed.body.files);
    assert.equal(typeof removed.body.files.thumbnails, 'number');
    assert.ok('archive' in removed.body.files);

    const gone = await send('admin', 'GET', `/api/video/cameras/${cameraId}`);
    assert.equal(gone.status, 404);
  });

  it('renvoie et modifie les réglages de surveillance', async () => {
    const surveillance = await send('admin', 'GET', '/api/video/surveillance');
    assert.equal(surveillance.status, 200);
    assert.equal(surveillance.body.success, true);
    assert.ok(Array.isArray(surveillance.body.cameras));
    assert.ok(surveillance.body.watcher && 'enabled' in surveillance.body.watcher);
    for (const key of [
      'plateRetentionDays',
      'nextPurgeAt',
      'unknownRules',
      'watchWindows',
      'unknownWindows',
    ]) {
      assert.ok(key in surveillance.body.alerts, `${key} attendu dans alerts`);
    }

    const created = await send('admin', 'POST', '/api/video/cameras', {
      name: 'test-cam-b',
      ip: '192.168.1.51',
      enabled: false,
    });
    assert.equal(created.status, 201);
    const cameraId = created.body.id;

    const invalidBody = await send(
      'admin',
      'PUT',
      `/api/video/cameras/${cameraId}/surveillance`,
      {},
    );
    assert.equal(invalidBody.status, 400);
    assert.deepEqual(invalidBody.body, { success: false, error: 'Aucun réglage reconnu' });

    const badId = await send('admin', 'PUT', '/api/video/cameras/abc/surveillance', {
      record_enabled: false,
    });
    assert.equal(badId.status, 400);

    const missing = await send('admin', 'PUT', '/api/video/cameras/999999/surveillance', {
      record_enabled: false,
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Caméra introuvable' });

    const updated = await send('admin', 'PUT', `/api/video/cameras/${cameraId}/surveillance`, {
      plate_detect_enabled: false,
      alert_notify_enabled: false,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.success, true);
    assert.equal(updated.body.camera.plateDetectEnabled, false);
    assert.equal(updated.body.camera.alertNotifyEnabled, false);
    assert.equal(updated.body.camera.recordEnabled, true);

    const reread = await send('admin', 'GET', '/api/video/surveillance');
    const camera = reread.body.cameras.find((c) => c.id === cameraId);
    assert.ok(camera);
    assert.equal(camera.plateDetectEnabled, false);
    assert.equal(camera.alertNotifyEnabled, false);

    const removed = await send('admin', 'DELETE', `/api/video/cameras/${cameraId}`);
    assert.equal(removed.status, 200);
  });
});
