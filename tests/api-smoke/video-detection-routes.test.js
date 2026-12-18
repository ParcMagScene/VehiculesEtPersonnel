#!/usr/bin/env node
/**
 * Tests API — détections locales (IA).
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - POST /api/video/cameras/:id/analyze et GET .../analyze/:jobId ;
 * - GET  /api/video/cameras/:id/detections ;
 * - GET  /api/video/cameras/:id/zones et PUT .../zones ;
 * - GET  /api/video/detections/:id/thumbnail, /zoom et /clip ;
 * - POST /api/video/ai/detect.
 *
 * Le moteur IA est remplacé par un bouchon : pas de modèle, pas de vidéo.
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

const CAMERA_ID = 903;
const OTHER_CAMERA_ID = 904;
const START = '2026-12-11T10:00:20';

const root = await mkdtemp(join(tmpdir(), 'emag-detections-'));
const archiveDir = join(root, 'archive');
const detectionsDir = join(root, 'detections');
await mkdir(join(archiveDir, `cam-${CAMERA_ID}-sub`), { recursive: true });
await mkdir(detectionsDir, { recursive: true });
// Seul le nom du segment compte pour la route : le contenu n'est pas lu.
await writeFile(
  join(archiveDir, `cam-${CAMERA_ID}-sub`, '2026-12-11_10-00-00-000001.mp4'),
  'segment factice',
);
await writeFile(join(detectionsDir, 'thumb-test.jpg'), 'jpegdata');
process.env.VIDEO_ARCHIVE_DIR = archiveDir;
process.env.VIDEO_AI_DIR = detectionsDir;

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO cameras (id, name, ip) VALUES (?, 'Détection test', '10.0.0.98')`,
).run(CAMERA_ID);
db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(CAMERA_ID);
db.prepare('DELETE FROM video_detections WHERE camera_id IN (?, ?)').run(
  CAMERA_ID,
  OTHER_CAMERA_ID,
);
db.prepare('DELETE FROM video_ai_jobs WHERE camera_id = ?').run(CAMERA_ID);

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'detections', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function fakeAnalyze({ onProgress }) {
  if (typeof onProgress === 'function') onProgress(10);
  return { frames: 4, events: [] };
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

async function waitForJob(jobId, wanted) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const res = await send('GET', `/api/video/cameras/${CAMERA_ID}/analyze/${jobId}`);
    assert.equal(res.status, 200);
    if (res.body.job.status === wanted) return res.body.job;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return assert.fail(`analyse ${jobId} : état « ${wanted} » non atteint`);
}

before(async () => {
  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin, { analyze: fakeAnalyze });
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

describe('vidéo — détections locales (IA)', () => {
  it('lance une analyse, lit son état et refuse une analyse déjà en cours', async () => {
    const bad = await send('POST', `/api/video/cameras/${CAMERA_ID}/analyze`, { start: 'nope' });
    assert.equal(bad.status, 400);

    const missing = await send('POST', `/api/video/cameras/${CAMERA_ID}/analyze`, {
      start: '2026-12-10T10:00:00',
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'Aucun segment archivé pour cet instant');

    const launched = await send('POST', `/api/video/cameras/${CAMERA_ID}/analyze`, {
      start: START,
      duration: 10,
    });
    assert.equal(launched.status, 202);
    assert.equal(launched.body.success, true);
    const jobId = launched.body.job.id;
    assert.equal(launched.body.job.cameraId, CAMERA_ID);

    const finished = await waitForJob(jobId, 'termine');
    assert.equal(finished.frames, 4);
    assert.equal(finished.persons, 0);

    const wrongCamera = await send('GET', `/api/video/cameras/${OTHER_CAMERA_ID}/analyze/${jobId}`);
    assert.equal(wrongCamera.status, 404);
    const unknown = await send('GET', `/api/video/cameras/${CAMERA_ID}/analyze/unknown`);
    assert.equal(unknown.status, 404);

    db.prepare(
      `INSERT INTO video_ai_jobs (id, camera_id, start, duration, start_sec, file_path, status, started_at)
       VALUES (?, ?, ?, ?, ?, ?, 'en_cours', ?)`,
    ).run('run-903', CAMERA_ID, START, 10, 0, 'segment.mp4', new Date().toISOString());
    const conflict = await send('POST', `/api/video/cameras/${CAMERA_ID}/analyze`, {
      start: START,
      duration: 10,
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, 'Analyse déjà en cours pour cette caméra');
    assert.equal(conflict.body.job.id, 'run-903');
    db.prepare('DELETE FROM video_ai_jobs WHERE id = ?').run('run-903');
  });

  it('liste les détections d’une date et refuse les paramètres invalides', async () => {
    const bad = await send('GET', `/api/video/cameras/${OTHER_CAMERA_ID}/detections?date=nope`);
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.body, { success: false, error: 'Paramètres invalides' });

    const now = new Date();
    const midday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    const localDate = `${midday.getFullYear()}-${String(midday.getMonth() + 1).padStart(2, '0')}-${String(midday.getDate()).padStart(2, '0')}`;
    db.prepare(
      `INSERT INTO video_detections (camera_id, label, detected_at, score, bbox, thumbnail)
       VALUES (?, 'person', ?, ?, ?, ?)`,
    ).run(
      OTHER_CAMERA_ID,
      midday.toISOString(),
      0.9,
      JSON.stringify([1, 2, 3, 4]),
      'thumb-test.jpg',
    );

    const res = await fetch(
      `${baseUrl}/api/video/cameras/${OTHER_CAMERA_ID}/detections?date=${localDate}`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.equal(body.cameraId, OTHER_CAMERA_ID);
    assert.equal(body.date, localDate);
    assert.equal(body.detections.length, 1);
    assert.deepEqual(body.detections[0].bbox, [1, 2, 3, 4]);
  });

  it('sert la vignette et refuse zoom et clip sans segment', async () => {
    const row = db
      .prepare('SELECT id FROM video_detections WHERE camera_id = ? ORDER BY id DESC')
      .get(OTHER_CAMERA_ID);
    assert.ok(row);

    const thumb = await fetch(`${baseUrl}/api/video/detections/${row.id}/thumbnail`);
    assert.equal(thumb.status, 200);
    assert.equal(await thumb.text(), 'jpegdata');

    const noThumb = await send('GET', '/api/video/detections/999999/thumbnail');
    assert.equal(noThumb.status, 404);
    assert.equal(noThumb.body.error, 'Vignette absente');

    const zoom = await send('GET', `/api/video/detections/${row.id}/zoom`);
    assert.equal(zoom.status, 404);
    assert.equal(zoom.body.error, 'Segment absent');

    const clip = await send('GET', `/api/video/detections/${row.id}/clip`);
    assert.equal(clip.status, 404);
    assert.equal(clip.body.error, 'Segment absent');

    const unknownZoom = await send('GET', '/api/video/detections/999999/zoom');
    assert.equal(unknownZoom.status, 404);
    assert.equal(unknownZoom.body.error, 'Détection inconnue');
    const unknownClip = await send('GET', '/api/video/detections/999999/clip');
    assert.equal(unknownClip.status, 404);
    assert.equal(unknownClip.body.error, 'Détection inconnue');
  });

  it('gère les zones et refuse une image absente', async () => {
    const badId = await send('GET', '/api/video/cameras/abc/zones');
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error, 'ID invalide');

    const missingCamera = await send('GET', '/api/video/cameras/999999/zones');
    assert.equal(missingCamera.status, 404);
    assert.equal(missingCamera.body.error, 'Caméra introuvable');

    const put = await send('PUT', `/api/video/cameras/${CAMERA_ID}/zones`, {
      zones: [{ name: 'Portail', x: 0.2, y: 0.2, w: 0.4, h: 0.4 }],
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.zones.length, 1);
    assert.equal(put.body.zones[0].name, 'Portail');

    const get = await send('GET', `/api/video/cameras/${CAMERA_ID}/zones`);
    assert.equal(get.status, 200);
    assert.equal(get.body.zones.length, 1);

    const badImage = await send('POST', '/api/video/ai/detect', { image: 'pas-une-image' });
    assert.equal(badImage.status, 400);
    assert.equal(badImage.body.error, 'Image base64 attendue');
  });
});
