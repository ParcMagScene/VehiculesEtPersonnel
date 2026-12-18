#!/usr/bin/env node
/**
 * Tests API — réglages et alertes des plaques lues.
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - POST /api/video/cameras/:id/scan-plates ;
 * - POST /api/video/plates ;
 * - GET/PUT /api/video/plate-alert-windows ;
 * - GET/PUT /api/video/plate-retention ;
 * - GET/PUT /api/video/plate-unknown-rules ;
 * - GET /api/video/plate-alerts, /:id/image, /ack-all, /:id/ack ;
 * - GET /api/video/plate-marks/:plate.
 *
 * Les modèles d'IA ne sont pas chargés : le scan répond 503.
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

const CAMERA_ID = 915;
const PLATE = 'AB123CD';

const root = await mkdtemp(join(tmpdir(), 'emag-plate-settings-'));
const clipDir = join(root, 'clips');
await mkdir(clipDir, { recursive: true });
await writeFile(join(clipDir, 'alert.jpg'), 'alertdata');
process.env.VIDEO_AI_CLIP_DIR = clipDir;
process.env.VIDEO_AI_DIR = join(root, 'detections');
// Dossier de modèles vide : le scan répond 503 sans lancer de modèle.
process.env.VIDEO_AI_PLATE_DIR = join(root, 'plate-models');

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO cameras (id, name, ip, enabled) VALUES (?, 'Plaques test', '10.0.0.95', 1)`,
).run(CAMERA_ID);

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'plate-settings', isAdmin: true, permissions: {} };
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
  db.prepare('DELETE FROM video_plates WHERE camera_id = ?').run(CAMERA_ID);
  db.prepare('DELETE FROM video_plate_alerts WHERE camera_id = ?').run(CAMERA_ID);
  db.prepare('DELETE FROM video_plate_marks WHERE plate = ?').run(PLATE);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('vidéo — plaques lues (réglages et alertes)', () => {
  it('refuse le scan avec un identifiant invalide ou sans modèles', async () => {
    const badId = await send('POST', '/api/video/cameras/abc/scan-plates', {});
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error, 'ID invalide');

    const noModels = await send('POST', `/api/video/cameras/${CAMERA_ID}/scan-plates`, {});
    assert.equal(noModels.status, 503);
    assert.equal(noModels.body.error, 'Modèles de plaques absents (npm run ai:plates)');
  });

  it('range une lecture, fusionne un doublon, pose une fiche', async () => {
    const unknownCamera = await send('POST', '/api/video/plates', {
      camera_id: 999,
      plate: PLATE,
    });
    assert.equal(unknownCamera.status, 404);
    assert.equal(unknownCamera.body.error, 'Caméra introuvable');

    const created = await send('POST', '/api/video/plates', {
      camera_id: CAMERA_ID,
      plate: PLATE,
      score: 0.9,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.created, true);
    assert.equal(created.body.cameraId, CAMERA_ID);
    assert.equal(created.body.cameraName, 'Plaques test');
    assert.equal(typeof created.body.id, 'number');

    const merged = await send('POST', '/api/video/plates', {
      camera_id: CAMERA_ID,
      plate: PLATE,
      score: 0.8,
    });
    assert.equal(merged.status, 200);
    assert.equal(merged.body.success, true);
    assert.equal(merged.body.created, false);
    assert.equal(merged.body.id, created.body.id);

    const label = await send('POST', `/api/video/plates/${created.body.id}/label`, {
      label: 'Client test',
    });
    assert.equal(label.status, 200);
    assert.equal(label.body.mark.label, 'Client test');

    const mark = await send('GET', `/api/video/plate-marks/${PLATE}`);
    assert.equal(mark.status, 200);
    assert.equal(mark.body.mark.label, 'Client test');

    const unknownMark = await send('GET', '/api/video/plate-marks/ZZ999ZZ');
    assert.equal(unknownMark.status, 200);
    assert.equal(unknownMark.body.mark, null);
  });

  it('lit et change les plages horaires des alertes', async () => {
    const initial = await send('GET', '/api/video/plate-alert-windows');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.kind, 'watch');
    assert.ok(Array.isArray(initial.body.windows));
    assert.ok(Array.isArray(initial.body.defaults));

    const badKind = await send('GET', '/api/video/plate-alert-windows?kind=nope');
    assert.equal(badKind.status, 400);
    assert.equal(badKind.body.error, 'Genre de plages inconnu');

    const put = await send('PUT', '/api/video/plate-alert-windows', {
      kind: 'watch',
      windows: [{ start: '08:00', end: '18:00' }],
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.kind, 'watch');
    assert.deepEqual(put.body.windows, [{ start: '08:00', end: '18:00' }]);

    const after = await send('GET', '/api/video/plate-alert-windows?kind=watch');
    assert.deepEqual(after.body.windows, [{ start: '08:00', end: '18:00' }]);

    const badWindow = await send('PUT', '/api/video/plate-alert-windows', {
      kind: 'watch',
      windows: [{ start: '25:00', end: 'bad' }],
    });
    assert.equal(badWindow.status, 400);
    assert.equal(badWindow.body.error, 'Heure illisible (HH:MM attendu)');
  });

  it('demande une confirmation avant la purge des lectures', async () => {
    const initial = await send('GET', '/api/video/plate-retention');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.success, true);
    assert.equal(typeof initial.body.days, 'number');
    assert.equal(typeof initial.body.pending.readings, 'number');
    assert.equal(typeof initial.body.pending.alerts, 'number');

    const oldDate = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      `INSERT INTO video_plates (camera_id, plate, score, detected_at)
       VALUES (?, 'ZZ999ZZ', 0.5, ?)`,
    ).run(CAMERA_ID, oldDate);

    const pending = await send('PUT', '/api/video/plate-retention', { days: 30 });
    assert.equal(pending.status, 409);
    assert.equal(pending.body.error, 'Confirmation requise avant la purge');
    assert.ok(pending.body.pending.readings >= 1);

    const confirmed = await send('PUT', '/api/video/plate-retention', {
      days: 30,
      confirm: true,
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.success, true);
    assert.equal(confirmed.body.days, 30);
    assert.ok(confirmed.body.purged.readings >= 1);

    const after = await send('GET', '/api/video/plate-retention');
    assert.equal(after.body.days, 30);
  });

  it('lit et change les règles des plaques inconnues', async () => {
    const initial = await send('GET', '/api/video/plate-unknown-rules');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.success, true);
    assert.equal(typeof initial.body.rules.maxPerHour, 'number');

    const put = await send('PUT', '/api/video/plate-unknown-rules', {
      maxPerHour: 5,
      cooldownMinutes: 0,
    });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body.rules, { maxPerHour: 5, cooldownMinutes: 0 });

    const bad = await send('PUT', '/api/video/plate-unknown-rules', {
      maxPerHour: 0,
      cooldownMinutes: 10,
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'Plafond par heure : entre 1 et 500');
  });

  it('liste les alertes, sert leur image et les marque comme vues', async () => {
    const insert = db.prepare(
      `INSERT INTO video_plate_alerts (plate, camera_id, image, kind, detected_at)
       VALUES (?, ?, ?, 'watch', ?)`,
    );
    const now = new Date().toISOString();
    const withImage = Number(insert.run(PLATE, CAMERA_ID, 'alert.jpg', now).lastInsertRowid);
    const missingFile = Number(insert.run(PLATE, CAMERA_ID, 'absent.jpg', now).lastInsertRowid);
    const noImage = Number(insert.run(PLATE, CAMERA_ID, null, now).lastInsertRowid);

    const list = await send('GET', '/api/video/plate-alerts');
    assert.equal(list.status, 200);
    assert.equal(list.body.success, true);
    assert.ok(list.body.unread >= 3);
    assert.equal(typeof list.body.blocked, 'number');
    assert.ok(Array.isArray(list.body.alerts));

    const badId = await send('GET', '/api/video/plate-alerts/abc/image');
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error, 'ID invalide');
    const unknown = await send('GET', '/api/video/plate-alerts/999999/image');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error, 'Alerte introuvable');

    const image = await fetch(`${baseUrl}/api/video/plate-alerts/${withImage}/image`);
    assert.equal(image.status, 200);
    assert.equal(await image.text(), 'alertdata');
    const ghost = await send('GET', `/api/video/plate-alerts/${missingFile}/image`);
    assert.equal(ghost.status, 404);
    assert.equal(ghost.body.error, 'Image introuvable');
    const empty = await send('GET', `/api/video/plate-alerts/${noImage}/image`);
    assert.equal(empty.status, 404);
    assert.equal(empty.body.error, 'Image absente');

    const ack = await send('POST', `/api/video/plate-alerts/${withImage}/ack`);
    assert.equal(ack.status, 200);
    assert.equal(ack.body.changed, 1);
    const ackAgain = await send('POST', `/api/video/plate-alerts/${withImage}/ack`);
    assert.equal(ackAgain.body.changed, 0);

    const ackAll = await send('POST', '/api/video/plate-alerts/ack-all');
    assert.equal(ackAll.status, 200);
    assert.ok(ackAll.body.changed >= 2);
    assert.equal(ackAll.body.unread, 0);
  });
});
