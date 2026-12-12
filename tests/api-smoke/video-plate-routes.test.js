#!/usr/bin/env node
/**
 * Tests API — plaques lues : image, véhicule du parc, fiche, alerte de suivi.
 *
 * Couvre les nouvelles routes de l'étape 4 :
 * - GET  /api/video/plates            (véhicule reconnu et fiche joints) ;
 * - GET  /api/video/plates/:id/image  (JPEG de l'image fixe) ;
 * - POST /api/video/plates/:id/label  (fiche libre) ;
 * - POST /api/video/plates/:id/alert  (suivi) ;
 * - POST /api/video/plates/:id/vehicle (véhicule créé dans le parc) ;
 * - GET  /api/video/plate-marks/:plate.
 *
 * Les modèles d'IA ne sont pas chargés : les lectures sont écrites en base.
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

const CAMERA_ID = 913;
const KNOWN_PLATE = 'DL622TF';
const UNKNOWN_PLATE = 'GZ741HV';
const VEHICLE_ID = 'TEST-20M3-PLATE';

const root = await mkdtemp(join(tmpdir(), 'emag-plates-'));
const clipDir = join(root, 'clips');
await mkdir(clipDir, { recursive: true });
// Un JPEG minimal : la route renvoie le fichier tel quel.
const IMAGE_NAME = `cam-${CAMERA_ID}-2026-12-12T10-00-00-000Z.jpg`;
const IMAGE_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]);
await writeFile(join(clipDir, IMAGE_NAME), IMAGE_BYTES);
process.env.VIDEO_AI_CLIP_DIR = clipDir;
process.env.VIDEO_AI_DIR = join(root, 'detections');

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { ensurePlatesTable } = await import('../../apps/api/migrations/video-v1.js');
const { ensurePlateMarksTable, setPlateMark } = await import('../../apps/api/videoPlateMarks.js');
const { recordPlate } = await import('../../apps/api/videoPlates.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 501, name: 'plaques', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

async function send(baseUrl, method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (path.endsWith('/image')) {
    return {
      status: res.status,
      type: res.headers.get('content-type'),
      bytes: await res.arrayBuffer(),
    };
  }
  return { status: res.status, body: await res.json().catch(() => null) };
}

let baseUrl;
let server;
let knownId;
let unknownId;

before(async () => {
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  db.prepare(
    `INSERT OR IGNORE INTO cameras (id, name, ip) VALUES (?, 'Plaques test', '10.0.0.98')`,
  ).run(CAMERA_ID);
  db.prepare('DELETE FROM video_plates WHERE camera_id = ?').run(CAMERA_ID);
  db.prepare('DELETE FROM video_plate_marks WHERE plate IN (?, ?)').run(KNOWN_PLATE, UNKNOWN_PLATE);
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
  db.prepare(
    `INSERT INTO vehicles (id, name, type, registration, photo)
     VALUES (?, 'Sprinter test', 'VL 20 m3', 'DL-622-TF', 'DL-622-TF.jpg')`,
  ).run(VEHICLE_ID);

  knownId = recordPlate(db, {
    cameraId: CAMERA_ID,
    plate: KNOWN_PLATE,
    score: 0.9,
    image: IMAGE_NAME,
  }).id;
  unknownId = recordPlate(db, {
    cameraId: CAMERA_ID,
    plate: UNKNOWN_PLATE,
    score: 0.7,
    image: IMAGE_NAME,
  }).id;

  const started = await startServer();
  server = started.server;
  baseUrl = started.baseUrl;
});

after(async () => {
  db.prepare('DELETE FROM video_plates WHERE camera_id = ?').run(CAMERA_ID);
  db.prepare('DELETE FROM video_plate_marks WHERE plate IN (?, ?)').run(KNOWN_PLATE, UNKNOWN_PLATE);
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
  server?.close();
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('GET /api/video/plates', () => {
  it('joint le véhicule du parc quand la plaque est connue', async () => {
    const { status, body } = await send(baseUrl, 'GET', `/api/video/plates?cameraId=${CAMERA_ID}`);
    assert.equal(status, 200);
    const known = body.plates.find((row) => row.plateRaw === KNOWN_PLATE);
    assert.equal(known.plate, 'DL-622-TF');
    assert.equal(known.vehicle.id, VEHICLE_ID);
    assert.equal(known.vehicle.name, 'Sprinter test');
    assert.equal(known.vehicle.photo, 'DL-622-TF.jpg');
    assert.equal(known.mark, null);
  });

  it('rend un véhicule nul pour une plaque inconnue', async () => {
    const { body } = await send(baseUrl, 'GET', `/api/video/plates?plate=${UNKNOWN_PLATE}`);
    const row = body.plates.find((item) => item.plateRaw === UNKNOWN_PLATE);
    assert.equal(row.plate, 'GZ-741-HV');
    assert.equal(row.vehicle, null);
  });
});

describe('GET /api/video/plates/:id/image', () => {
  it('renvoie le JPEG de la lecture', async () => {
    const { status, type, bytes } = await send(
      baseUrl,
      'GET',
      `/api/video/plates/${unknownId}/image`,
    );
    assert.equal(status, 200);
    assert.match(type, /image\/jpeg/);
    assert.deepEqual(Buffer.from(bytes), IMAGE_BYTES);
  });

  it('répond 404 pour un numéro inconnu', async () => {
    const { status } = await send(baseUrl, 'GET', '/api/video/plates/999999/image');
    assert.equal(status, 404);
  });

  it('répond 404 quand la lecture n a pas d image', async () => {
    const id = recordPlate(db, { cameraId: CAMERA_ID, plate: 'AA111AA' }).id;
    const { status } = await send(baseUrl, 'GET', `/api/video/plates/${id}/image`);
    assert.equal(status, 404);
    db.prepare('DELETE FROM video_plates WHERE id = ?').run(id);
  });
});

describe('POST /api/video/plates/:id/label', () => {
  it('garde la fiche et l utilisateur', async () => {
    const { status, body } = await send(baseUrl, 'POST', `/api/video/plates/${unknownId}/label`, {
      label: '  Livreur   UPS ',
      userId: 4,
    });
    assert.equal(status, 200);
    assert.equal(body.mark.label, 'Livreur UPS');
    assert.equal(body.mark.userId, 4);
  });

  it('refuse une fiche vide', async () => {
    const { status } = await send(baseUrl, 'POST', `/api/video/plates/${unknownId}/label`, {
      label: '   ',
    });
    assert.equal(status, 400);
  });

  it('répond 404 pour un numéro inconnu', async () => {
    const { status } = await send(baseUrl, 'POST', '/api/video/plates/999999/label', {
      label: 'Test',
    });
    assert.equal(status, 404);
  });
});

describe('POST /api/video/plates/:id/alert', () => {
  it('active puis arrête le suivi', async () => {
    const on = await send(baseUrl, 'POST', `/api/video/plates/${unknownId}/alert`, {
      active: true,
    });
    assert.equal(on.status, 200);
    assert.equal(on.body.mark.alert, true);
    assert.ok(on.body.mark.alertAt);
    // Une lecture suivante est signalée.
    assert.equal(recordPlate(db, { cameraId: CAMERA_ID, plate: UNKNOWN_PLATE }).alert, true);

    const off = await send(baseUrl, 'POST', `/api/video/plates/${unknownId}/alert`, {
      active: false,
    });
    assert.equal(off.body.mark.alert, false);
    assert.equal(off.body.mark.alertAt, null);
  });
});

describe('POST /api/video/plates/:id/vehicle', () => {
  it('crée le véhicule, l attribue et le rend dans la liste', async () => {
    const id = recordPlate(db, { cameraId: CAMERA_ID, plate: 'ZZ222ZZ' }).id;
    db.prepare(
      'INSERT OR IGNORE INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)',
    ).run(501, 'Test plaques', 'test-plaques@emag.local', 'test');

    const created = await send(baseUrl, 'POST', `/api/video/plates/${id}/vehicle`, {
      name: 'Fourgon test',
      userId: 501,
      label: 'VL 20m3',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.vehicle.id, 'ZZ-222-ZZ');
    assert.equal(created.body.vehicle.name, 'Fourgon test');
    assert.equal(created.body.vehicle.type, 'VL 20m3');
    assert.equal(created.body.mark.userId, 501);

    const parked = db
      .prepare('SELECT name, registration, type FROM vehicles WHERE id = ?')
      .get('ZZ-222-ZZ');
    assert.equal(parked.registration, 'ZZ-222-ZZ');
    assert.equal(parked.type, 'VL 20m3');

    const list = await send(baseUrl, 'GET', `/api/video/plates?plate=ZZ222ZZ`);
    assert.equal(list.body.plates[0].vehicle.name, 'Fourgon test');

    // Deuxième enregistrement : refusé.
    const again = await send(baseUrl, 'POST', `/api/video/plates/${id}/vehicle`, {});
    assert.equal(again.status, 400);
    assert.match(again.body.error, /déjà dans le parc/);

    db.prepare('DELETE FROM video_plates WHERE id = ?').run(id);
    db.prepare('DELETE FROM video_plate_marks WHERE plate = ?').run('ZZ222ZZ');
    db.prepare('DELETE FROM vehicles WHERE id = ?').run('ZZ-222-ZZ');
    db.prepare('DELETE FROM users WHERE id = ?').run(501);
  });

  it('refuse un utilisateur inconnu', async () => {
    const id = recordPlate(db, { cameraId: CAMERA_ID, plate: 'YY333YY' }).id;
    const { status, body } = await send(baseUrl, 'POST', `/api/video/plates/${id}/vehicle`, {
      userId: 9999,
    });
    assert.equal(status, 400);
    assert.match(body.error, /Utilisateur inconnu/);
    db.prepare('DELETE FROM video_plates WHERE id = ?').run(id);
  });
});

describe('plages horaires des alertes', () => {
  it('rend les plages par défaut', async () => {
    const { status, body } = await send(baseUrl, 'GET', '/api/video/plate-alert-windows');
    assert.equal(status, 200);
    assert.deepEqual(
      body.windows.map((item) => `${item.start}-${item.end}`),
      ['00:00-08:00', '12:00-14:00', '18:00-00:00'],
    );
  });

  it('enregistre de nouvelles plages', async () => {
    const put = await send(baseUrl, 'PUT', '/api/video/plate-alert-windows', {
      windows: [{ start: '21:00', end: '23:30' }],
    });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body.windows, [{ start: '21:00', end: '23:30' }]);

    const get = await send(baseUrl, 'GET', '/api/video/plate-alert-windows');
    assert.deepEqual(get.body.windows, [{ start: '21:00', end: '23:30' }]);
  });

  it('garde deux jeux de plages séparés', async () => {
    await send(baseUrl, 'PUT', '/api/video/plate-alert-windows', {
      windows: [{ start: '21:00', end: '23:30' }],
    });
    const put = await send(baseUrl, 'PUT', '/api/video/plate-alert-windows?kind=unknown', {
      windows: [{ start: '02:00', end: '05:00' }],
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.kind, 'unknown');
    assert.deepEqual(put.body.windows, [{ start: '02:00', end: '05:00' }]);

    const suivies = await send(baseUrl, 'GET', '/api/video/plate-alert-windows');
    assert.deepEqual(suivies.body.windows, [{ start: '21:00', end: '23:30' }]);
    const inconnues = await send(baseUrl, 'GET', '/api/video/plate-alert-windows?kind=unknown');
    assert.deepEqual(inconnues.body.windows, [{ start: '02:00', end: '05:00' }]);
    assert.deepEqual(
      inconnues.body.defaults.map((item) => `${item.start}-${item.end}`),
      ['00:00-08:00', '12:00-14:00', '18:00-00:00'],
    );

    const bad = await send(baseUrl, 'GET', '/api/video/plate-alert-windows?kind=autre');
    assert.equal(bad.status, 400);
  });

  it('rend et enregistre le plafond et le délai des inconnues', async () => {
    const base = await send(baseUrl, 'GET', '/api/video/plate-unknown-rules');
    assert.equal(base.status, 200);
    assert.deepEqual(base.body.rules, { maxPerHour: 12, cooldownMinutes: 30 });

    const put = await send(baseUrl, 'PUT', '/api/video/plate-unknown-rules', {
      maxPerHour: 4,
      cooldownMinutes: 15,
    });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body.rules, { maxPerHour: 4, cooldownMinutes: 15 });

    const after = await send(baseUrl, 'GET', '/api/video/plate-unknown-rules');
    assert.deepEqual(after.body.rules, { maxPerHour: 4, cooldownMinutes: 15 });

    const bad = await send(baseUrl, 'PUT', '/api/video/plate-unknown-rules', {
      maxPerHour: 0,
      cooldownMinutes: 15,
    });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Plafond/);

    // Remise des valeurs par défaut pour les autres tests.
    await send(baseUrl, 'PUT', '/api/video/plate-unknown-rules', {
      maxPerHour: 12,
      cooldownMinutes: 30,
    });
  });

  it('rend et change le délai de conservation, avec purge', async () => {
    const base = await send(baseUrl, 'GET', '/api/video/plate-retention');
    assert.equal(base.status, 200);
    assert.equal(base.body.days, 30);
    // L'écran annonce la prochaine purge et les lignes à venir.
    assert.ok('nextPurgeAt' in base.body);
    assert.equal(typeof base.body.pending.readings, 'number');
    assert.equal(typeof base.body.pending.alerts, 'number');

    // Une lecture très ancienne part à l'enregistrement du délai.
    db.prepare(
      `INSERT INTO video_plates (camera_id, plate, detected_at, seen_at, hits, source)
       VALUES (?, 'ZZ999ZZ', ?, ?, 1, 'live')`,
    ).run(CAMERA_ID, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z');

    // L'aperçu annonce les lignes, sans rien effacer.
    const preview = await send(baseUrl, 'GET', '/api/video/plate-retention?days=14');
    assert.equal(preview.status, 200);
    assert.ok(preview.body.pending.readings >= 1);
    const stillThere = db
      .prepare('SELECT COUNT(*) AS n FROM video_plates WHERE plate = ?')
      .get('ZZ999ZZ').n;
    assert.equal(stillThere, 1);

    // Sans accord, la route refuse et ne change rien.
    const refuse = await send(baseUrl, 'PUT', '/api/video/plate-retention', { days: 14 });
    assert.equal(refuse.status, 409);
    assert.match(refuse.body.error, /Confirmation requise/);
    assert.ok(refuse.body.pending.readings >= 1);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM video_plates WHERE plate = ?').get('ZZ999ZZ').n,
      1,
    );

    const put = await send(baseUrl, 'PUT', '/api/video/plate-retention', {
      days: 14,
      confirm: true,
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.days, 14);
    assert.ok(put.body.purged.readings >= 1);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS n FROM video_plates WHERE plate = ?').get('ZZ999ZZ').n,
      0,
    );

    const after = await send(baseUrl, 'GET', '/api/video/plate-retention');
    assert.equal(after.body.days, 14);

    const bad = await send(baseUrl, 'PUT', '/api/video/plate-retention', { days: 0 });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Délai de conservation/);

    // Valeur par défaut pour les autres tests.
    await send(baseUrl, 'PUT', '/api/video/plate-retention', { days: 30, confirm: true });
  });

  it('refuse une heure illisible', async () => {
    const bad = await send(baseUrl, 'PUT', '/api/video/plate-alert-windows', {
      windows: [{ start: '9h', end: '10:00' }],
    });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Heure illisible/);
  });

  it('ne crée pas d alerte hors des plages', async () => {
    db.prepare('DELETE FROM video_plate_alerts').run();
    await send(baseUrl, 'PUT', '/api/video/plate-alert-windows', {
      windows: [{ start: '03:00', end: '04:00' }],
    });
    setPlateMark(db, 'KK444KK', { alert: true });

    // 03 h 30 : dans la plage.
    const inside = recordPlate(db, {
      cameraId: CAMERA_ID,
      plate: 'KK444KK',
      detectedAt: new Date(2026, 11, 12, 3, 30, 0).toISOString(),
    });
    assert.equal(inside.alert, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_plate_alerts').get().n, 1);

    // 10 h du matin, heure locale : hors plage, donc pas d'alerte de plus.
    const outside = recordPlate(db, {
      cameraId: CAMERA_ID,
      plate: 'KK444KK',
      detectedAt: new Date(2026, 11, 12, 10, 0, 0).toISOString(),
    });
    assert.equal(outside.alert, false);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_plate_alerts').get().n, 1);

    db.prepare('DELETE FROM video_plates WHERE plate = ?').run('KK444KK');
    db.prepare('DELETE FROM video_plate_marks WHERE plate = ?').run('KK444KK');
    db.prepare('DELETE FROM video_plate_alerts WHERE plate = ?').run('KK444KK');
    // Remise des plages par défaut pour les autres tests.
    await send(baseUrl, 'PUT', '/api/video/plate-alert-windows', {
      windows: [
        { start: '00:00', end: '08:00' },
        { start: '12:00', end: '14:00' },
        { start: '18:00', end: '00:00' },
      ],
    });
  });
});

describe('alertes de suivi', () => {
  it('liste une plaque suivie vue, puis la marque comme vue', async () => {
    db.prepare('DELETE FROM video_plate_alerts').run();
    // Toute la journée : ce test ne dépend pas des plages horaires.
    await send(baseUrl, 'PUT', '/api/video/plate-alert-windows', {
      windows: [{ start: '00:00', end: '00:00' }],
    });
    setPlateMark(db, UNKNOWN_PLATE, { alert: true });
    const reading = recordPlate(db, {
      cameraId: CAMERA_ID,
      plate: UNKNOWN_PLATE,
      image: IMAGE_NAME,
      // Hors de la fenêtre de fusion : c'est une nouvelle vue.
      detectedAt: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(reading.alert, true);

    const list = await send(baseUrl, 'GET', '/api/video/plate-alerts');
    assert.equal(list.status, 200);
    assert.equal(list.body.unread, 1);
    assert.equal(list.body.alerts.length, 1);
    const alert = list.body.alerts[0];
    assert.equal(alert.plate, 'GZ-741-HV');
    assert.equal(alert.kind, 'watch');
    assert.equal(alert.cameraId, CAMERA_ID);
    assert.equal(alert.cameraName, 'Plaques test');

    const image = await send(baseUrl, 'GET', `/api/video/plate-alerts/${alert.id}/image`);
    assert.equal(image.status, 200);
    assert.match(image.type, /image\/jpeg/);

    const ack = await send(baseUrl, 'POST', `/api/video/plate-alerts/${alert.id}/ack`);
    assert.equal(ack.status, 200);
    assert.equal(ack.body.changed, 1);
    assert.equal(ack.body.unread, 0);

    const after = await send(baseUrl, 'GET', '/api/video/plate-alerts');
    assert.equal(after.body.alerts.length, 0);
    // La vue reste lisible avec `unread=0`.
    const all = await send(baseUrl, 'GET', '/api/video/plate-alerts?unread=0');
    assert.equal(all.body.alerts.length, 1);
  });

  it('marque toutes les alertes comme vues', async () => {
    db.prepare('DELETE FROM video_plate_alerts').run();
    setPlateMark(db, KNOWN_PLATE, { alert: true });
    const later = new Date(Date.now() + 120_000).toISOString();
    recordPlate(db, { cameraId: CAMERA_ID, plate: KNOWN_PLATE, detectedAt: later });
    recordPlate(db, { cameraId: CAMERA_ID + 1, plate: KNOWN_PLATE, detectedAt: later });

    const all = await send(baseUrl, 'POST', '/api/video/plate-alerts/ack-all');
    assert.equal(all.status, 200);
    assert.equal(all.body.unread, 0);
    assert.ok(all.body.changed >= 2);
    setPlateMark(db, KNOWN_PLATE, { alert: false });
  });

  it('signale une plaque inconnue vue la nuit', async () => {
    db.prepare('DELETE FROM video_plate_alerts').run();
    // Plages des plaques inconnues : la nuit.
    await send(baseUrl, 'PUT', '/api/video/plate-alert-windows?kind=unknown', {
      windows: [{ start: '00:00', end: '08:00' }],
    });
    const night = new Date(2026, 11, 12, 3, 0, 0).toISOString();
    const read = recordPlate(db, {
      cameraId: CAMERA_ID,
      plate: 'XX999XX',
      image: IMAGE_NAME,
      detectedAt: night,
    });
    assert.equal(read.alert, true);
    assert.equal(read.alertKind, 'unknown');

    const list = await send(baseUrl, 'GET', '/api/video/plate-alerts');
    assert.equal(list.body.unread, 1);
    assert.equal(list.body.blocked, 0);
    assert.equal(list.body.alerts[0].plate, 'XX-999-XX');
    assert.equal(list.body.alerts[0].kind, 'unknown');

    db.prepare('DELETE FROM video_plate_alerts').run();
    db.prepare('DELETE FROM video_plates WHERE plate = ?').run('XX999XX');
    // Toute la journée pour les inconnues, avant les autres tests.
    await send(baseUrl, 'PUT', '/api/video/plate-alert-windows?kind=unknown', {
      windows: [{ start: '00:00', end: '00:00' }],
    });
  });

  it('refuse un numéro d alerte illisible', async () => {
    const bad = await send(baseUrl, 'POST', '/api/video/plate-alerts/0/ack');
    assert.equal(bad.status, 400);
    const missing = await send(baseUrl, 'GET', '/api/video/plate-alerts/999999/image');
    assert.equal(missing.status, 404);
  });
});

describe('GET /api/video/plate-marks/:plate', () => {
  it('rend la fiche connue d une plaque', async () => {
    setPlateMark(db, KNOWN_PLATE, { label: 'Visiteur', alert: true });
    const { status, body } = await send(baseUrl, 'GET', `/api/video/plate-marks/${KNOWN_PLATE}`);
    assert.equal(status, 200);
    assert.equal(body.mark.plate, 'DL-622-TF');
    assert.equal(body.mark.label, 'Visiteur');
    assert.equal(body.mark.alert, true);
  });

  it('rend une fiche nulle pour une plaque sans fiche', async () => {
    const { status, body } = await send(baseUrl, 'GET', '/api/video/plate-marks/XX999XX');
    assert.equal(status, 200);
    assert.equal(body.mark, null);
  });
});
