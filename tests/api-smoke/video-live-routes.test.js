#!/usr/bin/env node
/**
 * Tests API — événements du direct et surveillance IA.
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - GET /api/video/live-events ;
 * - GET /api/video/live-events/:id/still et /clip ;
 * - GET /api/video/live-watch et PUT /api/video/live-watch.
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const CAMERA_ID = 905;
const OTHER_CAMERA_ID = 906;

const root = await mkdtemp(join(tmpdir(), 'emag-live-routes-'));
const clipDir = join(root, 'clips');
await mkdir(clipDir, { recursive: true });
await writeFile(join(clipDir, 'still-905.jpg'), 'jpegdata');
await writeFile(join(clipDir, 'clip-905.mp4'), 'mp4data');
process.env.VIDEO_AI_CLIP_DIR = clipDir;

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO cameras (id, name, ip, enabled) VALUES (?, 'Live test', '10.0.0.97', 1)`,
).run(CAMERA_ID);
db.prepare(
  `INSERT OR IGNORE INTO cameras (id, name, ip, enabled) VALUES (?, 'Live test 2', '10.0.0.96', 1)`,
).run(OTHER_CAMERA_ID);
db.prepare('DELETE FROM video_live_events WHERE camera_id IN (?, ?)').run(
  CAMERA_ID,
  OTHER_CAMERA_ID,
);
function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'live', isAdmin: true, permissions: {} };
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
  setupVideoRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('vidéo — événements du direct', () => {
  it('liste les événements avec filtre date et caméra', async () => {
    const now = new Date();
    const midday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    const localDate = `${midday.getFullYear()}-${String(midday.getMonth() + 1).padStart(2, '0')}-${String(midday.getDate()).padStart(2, '0')}`;
    const inserted = db
      .prepare(
        `INSERT INTO video_live_events (camera_id, detected_at, score, bbox, still, clip)
         VALUES (?, ?, ?, ?, 'still-905.jpg', 'clip-905.mp4')`,
      )
      .run(CAMERA_ID, midday.toISOString(), 0.9, JSON.stringify([1, 2, 3, 4]));

    const res = await send('GET', `/api/video/live-events?date=${localDate}&cameraId=${CAMERA_ID}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    const event = res.body.events.find((item) => item.id === Number(inserted.lastInsertRowid));
    assert.ok(event);
    assert.equal(event.cameraId, CAMERA_ID);
    assert.equal(event.cameraName, 'Live test');
    assert.deepEqual(event.bbox, [1, 2, 3, 4]);
    assert.equal(event.still, true);
    assert.equal(event.clip, true);

    const otherCamera = await send(
      'GET',
      `/api/video/live-events?date=${localDate}&cameraId=${OTHER_CAMERA_ID}`,
    );
    assert.equal(otherCamera.status, 200);
    assert.deepEqual(otherCamera.body.events, []);

    const otherDate = await send('GET', '/api/video/live-events?date=1999-01-01');
    assert.equal(otherDate.status, 200);
    assert.deepEqual(otherDate.body.events, []);
  });

  it('sert l’image fixe et l’extrait, ou renvoie 404', async () => {
    const event = db
      .prepare('SELECT id FROM video_live_events WHERE camera_id = ? ORDER BY id DESC')
      .get(CAMERA_ID);
    assert.ok(event);

    const still = await fetch(`${baseUrl}/api/video/live-events/${event.id}/still`);
    assert.equal(still.status, 200);
    assert.equal(still.headers.get('cache-control'), 'private, max-age=3600');
    assert.equal(await still.text(), 'jpegdata');

    const clip = await fetch(`${baseUrl}/api/video/live-events/${event.id}/clip`);
    assert.equal(clip.status, 200);
    assert.equal(await clip.text(), 'mp4data');

    const badId = await send('GET', '/api/video/live-events/abc/still');
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error, 'ID invalide');

    const missing = await send('GET', '/api/video/live-events/999999/still');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'Image absente');

    const missingClip = await send('GET', '/api/video/live-events/999999/clip');
    assert.equal(missingClip.status, 404);
    assert.equal(missingClip.body.error, 'Extrait absent');

    const noFiles = db
      .prepare(
        `INSERT INTO video_live_events (camera_id, detected_at, score, bbox)
         VALUES (?, ?, 0.5, NULL)`,
      )
      .run(OTHER_CAMERA_ID, new Date().toISOString());
    const emptyStill = await send('GET', `/api/video/live-events/${noFiles.lastInsertRowid}/still`);
    assert.equal(emptyStill.status, 404);
    assert.equal(emptyStill.body.error, 'Image absente');
    const emptyClip = await send('GET', `/api/video/live-events/${noFiles.lastInsertRowid}/clip`);
    assert.equal(emptyClip.status, 404);
    assert.equal(emptyClip.body.error, 'Extrait absent');

    const ghost = db
      .prepare(
        `INSERT INTO video_live_events (camera_id, detected_at, score, bbox, still, clip)
         VALUES (?, ?, 0.5, NULL, 'absent.jpg', 'absent.mp4')`,
      )
      .run(OTHER_CAMERA_ID, new Date().toISOString());
    const ghostStill = await send('GET', `/api/video/live-events/${ghost.lastInsertRowid}/still`);
    assert.equal(ghostStill.status, 404);
    assert.equal(ghostStill.body.error, 'Fichier absent');
    const ghostClip = await send('GET', `/api/video/live-events/${ghost.lastInsertRowid}/clip`);
    assert.equal(ghostClip.status, 404);
    assert.equal(ghostClip.body.error, 'Fichier absent');
  });

  it('lit et change la liste des caméras surveillées', async () => {
    const initial = await send('GET', '/api/video/live-watch');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.success, true);
    assert.equal(typeof initial.body.enabled, 'boolean');
    assert.equal(typeof initial.body.limit, 'number');
    assert.deepEqual(initial.body.stored, []);
    const camera = initial.body.cameras.find((item) => item.id === CAMERA_ID);
    assert.ok(camera);
    assert.equal(camera.name, 'Live test');
    assert.equal(camera.watched, false);

    const empty = await send('PUT', '/api/video/live-watch', { cameraIds: [] });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error, 'Choisissez au moins une caméra');

    const unknown = await send('PUT', '/api/video/live-watch', { cameraIds: [999] });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.error, 'Caméra inactive ou inconnue: 999');

    const saved = await send('PUT', '/api/video/live-watch', { cameraIds: [CAMERA_ID] });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.success, true);
    assert.ok(Array.isArray(saved.body.cameraIds));

    const after = await send('GET', '/api/video/live-watch');
    assert.equal(after.status, 200);
    assert.deepEqual(after.body.stored, [CAMERA_ID]);
  });
});
