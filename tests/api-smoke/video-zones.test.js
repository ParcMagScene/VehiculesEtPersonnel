#!/usr/bin/env node
/**
 * Tests API — zones de détection d'une caméra (étape 1).
 *
 * Couvre :
 * - la fonction pure `isInZones` (centre de la boîte, bord, zone sans effet) ;
 * - les routes GET et PUT `/api/video/cameras/:id/zones` ;
 * - le schéma de validation (zone dans le cadre, huit zones au plus) ;
 * - le filtrage à l'écriture : une analyse ne garde que les personnes des
 *   zones actives, et garde tout quand il n'y en a pas ;
 * - la suppression d'une camera, qui retire ses zones, ses detections et ses
 *   fichiers sur le disque (vignettes et segments archives).
 *
 * Le moteur IA est remplacé par un bouchon : deux personnes, une dans la
 * zone, une dehors. Pas de modèle, pas de vidéo lue.
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const CAMERA_ID = 902;
const START = '2026-12-11T10:00:20';
const ZONES_URL = `/api/video/cameras/${CAMERA_ID}/zones`;

const root = await mkdtemp(join(tmpdir(), 'emag-zones-'));
const archiveDir = join(root, 'archive');
const segmentDir = join(archiveDir, `cam-${CAMERA_ID}-sub`);
await mkdir(segmentDir, { recursive: true });
await mkdir(join(root, 'detections'), { recursive: true });
// Seul le nom du segment compte pour la route.
await writeFile(join(segmentDir, '2026-12-11_10-00-00-000001.mp4'), 'segment factice');
process.env.VIDEO_ARCHIVE_DIR = archiveDir;
process.env.VIDEO_AI_DIR = join(root, 'detections');

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { isInZones } = await import('../../apps/api/videoDetections.js');
const { zonesUpdateSchema } = await import('../../apps/api/schemas/video.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');
const { DETECTIONS_DIR } = await import('../../apps/api/videoAiService.js');
const { ARCHIVE_DIR, archiveStreamName, legacyArchiveStreamName } =
  await import('../../apps/api/videoArchiveService.js');

db.prepare(`INSERT OR IGNORE INTO cameras (id, name, ip) VALUES (?, 'Zone test', '10.0.0.99')`).run(
  CAMERA_ID,
);
db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(CAMERA_ID);
db.prepare('DELETE FROM video_detections WHERE camera_id = ?').run(CAMERA_ID);

function authenticateToken(req, _res, next) {
  req.user = { id: 501, name: 'zones', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function startServer(options = {}) {
  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin, options);
  // Comme l'API réelle : le validateur lève une AppError, ce gestionnaire la
  // transforme en 400. Sans lui, Express répondrait 500.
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
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function waitForJob(baseUrl, jobId, wanted) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const { status, body } = await send(
      baseUrl,
      'GET',
      `/api/video/cameras/${CAMERA_ID}/analyze/${jobId}`,
    );
    assert.equal(status, 200);
    if (body.job.status === wanted) return body.job;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return assert.fail(`analyse ${jobId} : état « ${wanted} » non atteint`);
}

after(async () => {
  db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(CAMERA_ID);
  db.prepare('DELETE FROM video_detections WHERE camera_id = ?').run(CAMERA_ID);
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('isInZones', () => {
  const zone = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
  // Une boîte de 40 px à 640 px : le centre vaut 256, soit 0,4.
  const inside = [236, 236, 40, 40];
  const outside = [556, 556, 40, 40];

  it('garde tout sans zone active', () => {
    assert.equal(isInZones([], inside), true);
    assert.equal(isInZones([{ ...zone, enabled: 0 }], outside), true);
    assert.equal(isInZones(null, outside), true);
  });

  it('garde une boîte dont le centre est dans la zone', () => {
    assert.equal(isInZones([zone], inside), true);
  });

  it('écarte une boîte dont le centre est dehors', () => {
    assert.equal(isInZones([zone], outside), false);
  });

  it('accepte un centre posé sur le bord', () => {
    // Centre à 128 px, soit 0,2 : bord gauche et haut de la zone.
    assert.equal(isInZones([zone], [108, 108, 40, 40]), true);
  });

  it('refuse une boîte illisible', () => {
    assert.equal(isInZones([zone], [1, 2]), false);
  });
});

describe('validation des zones', () => {
  it('accepte une zone dans le cadre', () => {
    const result = zonesUpdateSchema.safeParse({ zones: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }] });
    assert.equal(result.success, true);
  });

  it('refuse une zone hors cadre', () => {
    const result = zonesUpdateSchema.safeParse({ zones: [{ x: 0.8, y: 0, w: 0.5, h: 0.5 }] });
    assert.equal(result.success, false);
  });

  it('refuse plus de huit zones', () => {
    const zones = Array.from({ length: 9 }, () => ({ x: 0, y: 0, w: 0.1, h: 0.1 }));
    assert.equal(zonesUpdateSchema.safeParse({ zones }).success, false);
  });
});

describe('routes des zones', () => {
  let server;
  let baseUrl;

  before(async () => {
    ({ server, baseUrl } = await startServer());
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('lit une liste vide', async () => {
    const { status, body } = await send(baseUrl, 'GET', ZONES_URL);
    assert.equal(status, 200);
    assert.deepEqual(body.zones, []);
  });

  it('remplace la liste des zones', async () => {
    const { status, body } = await send(baseUrl, 'PUT', ZONES_URL, {
      zones: [
        { name: 'Portail', x: 0.2, y: 0.2, w: 0.4, h: 0.4 },
        { name: 'Quai', x: 0, y: 0.6, w: 0.3, h: 0.4 },
      ],
    });
    assert.equal(status, 200);
    assert.equal(body.zones.length, 2);
    assert.equal(body.zones[0].name, 'Portail');
    assert.equal(body.zones[0].enabled, 1);
  });

  it('remplace par une liste vide', async () => {
    const { status, body } = await send(baseUrl, 'PUT', ZONES_URL, { zones: [] });
    assert.equal(status, 200);
    assert.deepEqual(body.zones, []);
  });

  it('refuse une zone hors cadre en 400', async () => {
    const { status, body } = await send(baseUrl, 'PUT', ZONES_URL, {
      zones: [{ name: 'Trop large', x: 0.8, y: 0, w: 0.5, h: 0.5 }],
    });
    assert.equal(status, 400);
    assert.equal(body.success, false);
    assert.deepEqual(body.details, ['zones.0: Zone hors cadre']);
    // Rien n'est écrit : la liste reste vide.
    const after = await send(baseUrl, 'GET', ZONES_URL);
    assert.deepEqual(after.body.zones, []);
  });

  it('rend 400 pour un identifiant invalide', async () => {
    const { status } = await send(baseUrl, 'GET', '/api/video/cameras/abc/zones');
    assert.equal(status, 400);
  });

  it('rend 404 pour une caméra inconnue', async () => {
    const { status } = await send(baseUrl, 'GET', '/api/video/cameras/9999/zones');
    assert.equal(status, 404);
  });
});

describe('suppression d’une caméra', () => {
  let server;
  let baseUrl;
  let thumbnailPath;
  let sharedSegmentPath = null;
  let otherThumbnailPath;
  let segmentPath;
  const DELETED_ID = 903;
  const url = `/api/video/cameras/${DELETED_ID}/zones`;

  before(async () => {
    ({ server, baseUrl } = await startServer());
    db.prepare(
      `INSERT OR IGNORE INTO cameras (id, name, ip) VALUES (?, 'Zone supprimee', '10.0.0.98')`,
    ).run(DELETED_ID);
    await send(baseUrl, 'PUT', url, {
      zones: [{ name: 'Portail', x: 0.2, y: 0.2, w: 0.4, h: 0.4 }],
    });
    db.prepare(
      `INSERT INTO video_detections (camera_id, detected_at, score, bbox)
       VALUES (?, '2026-12-11T10:00:20', 0.9, '[10,10,40,40]')`,
    ).run(DELETED_ID);
    // Fichiers sur le disque : une vignette de la camera, une vignette d'une
    // autre camera (elle doit rester), et un segment archive.
    thumbnailPath = join(DETECTIONS_DIR, `${DELETED_ID}-2026-12-11T10-00-20-000Z-1.jpg`);
    otherThumbnailPath = join(DETECTIONS_DIR, `${DELETED_ID}0-2026-12-11T10-00-20-000Z-1.jpg`);
    // Le dossier de la camera porte le nom de son chemin d'enregistrement.
    const ownSegments = join(ARCHIVE_DIR, archiveStreamName(DELETED_ID));
    segmentPath = join(ownSegments, '2026-12-11_10-00-00-000001.mp4');
    await writeFile(thumbnailPath, 'vignette factice');
    await writeFile(otherThumbnailPath, 'vignette autre camera');
    await mkdir(ownSegments, { recursive: true });
    await writeFile(segmentPath, 'segment factice');
    // Dossier de l'ancien nom, commun a DEV et PROD : il doit rester.
    if (archiveStreamName(DELETED_ID) !== legacyArchiveStreamName(DELETED_ID)) {
      const sharedSegments = join(ARCHIVE_DIR, legacyArchiveStreamName(DELETED_ID));
      sharedSegmentPath = join(sharedSegments, '2026-12-11_10-00-00-000001.mp4');
      await mkdir(sharedSegments, { recursive: true });
      await writeFile(sharedSegmentPath, 'segment partage');
    }
  });

  after(async () => {
    await rm(thumbnailPath, { force: true });
    await rm(otherThumbnailPath, { force: true });
    await rm(segmentPath, { force: true });
    if (sharedSegmentPath) await rm(sharedSegmentPath, { force: true });
    db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(DELETED_ID);
    db.prepare('DELETE FROM video_detections WHERE camera_id = ?').run(DELETED_ID);
    db.prepare('DELETE FROM cameras WHERE id = ?').run(DELETED_ID);
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('supprime aussi les zones, les détections et les fichiers de la caméra', async () => {
    const zones = db
      .prepare('SELECT COUNT(*) AS n FROM video_zones WHERE camera_id = ?')
      .get(DELETED_ID);
    assert.equal(zones.n, 1);
    const detectionsBefore = db
      .prepare('SELECT COUNT(*) AS n FROM video_detections WHERE camera_id = ?')
      .get(DELETED_ID);
    assert.equal(detectionsBefore.n, 1);
    // Les fichiers sont bien la avant la suppression.
    assert.equal(existsSync(thumbnailPath), true);
    assert.equal(existsSync(segmentPath), true);

    const { status } = await send(baseUrl, 'DELETE', `/api/video/cameras/${DELETED_ID}`);
    assert.equal(status, 200);

    const left = db
      .prepare('SELECT COUNT(*) AS n FROM video_zones WHERE camera_id = ?')
      .get(DELETED_ID);
    assert.equal(left.n, 0);
    const detections = db
      .prepare('SELECT COUNT(*) AS n FROM video_detections WHERE camera_id = ?')
      .get(DELETED_ID);
    assert.equal(detections.n, 0);
    const camera = db.prepare('SELECT id FROM cameras WHERE id = ?').get(DELETED_ID);
    assert.equal(camera, undefined);
    // Ni vignette, ni segment : rien ne reste sur le disque.
    assert.equal(existsSync(thumbnailPath), false);
    assert.equal(existsSync(join(ARCHIVE_DIR, archiveStreamName(DELETED_ID))), false);
    // Le dossier de l'ancien nom peut porter les enregistrements de PROD.
    if (sharedSegmentPath) {
      assert.equal(existsSync(sharedSegmentPath), true, 'dossier partage conserve');
    }
    // La vignette d'une autre camera n'est pas touchee.
    assert.equal(existsSync(otherThumbnailPath), true);
  });
});

describe('analyse filtrée par les zones', () => {
  let server;
  let baseUrl;
  const events = [
    {
      cameraId: CAMERA_ID,
      detectedAt: '2026-12-11T10:00:25.000Z',
      trackId: 1,
      score: 0.9,
      bbox: [236, 236, 40, 40],
      timeSec: 5,
    },
    {
      cameraId: CAMERA_ID,
      detectedAt: '2026-12-11T10:00:25.000Z',
      trackId: 2,
      score: 0.8,
      bbox: [556, 556, 40, 40],
      timeSec: 5,
    },
  ];
  const rows = () =>
    db.prepare('SELECT id, bbox FROM video_detections WHERE camera_id = ?').all(CAMERA_ID);
  const analyzeOnce = async () => {
    const { status, body } = await send(
      baseUrl,
      'POST',
      `/api/video/cameras/${CAMERA_ID}/analyze`,
      { start: START, duration: 60 },
    );
    assert.equal(status, 202);
    return waitForJob(baseUrl, body.job.id, 'termine');
  };
  const setZones = (zones) => send(baseUrl, 'PUT', ZONES_URL, { zones });

  before(async () => {
    ({ server, baseUrl } = await startServer({
      analyze: async () => ({ frames: 10, events }),
    }));
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('garde seulement la personne de la zone', async () => {
    await setZones([{ name: 'Portail', x: 0.2, y: 0.2, w: 0.4, h: 0.4 }]);
    const job = await analyzeOnce();
    assert.equal(job.persons, 1);
    assert.equal(rows().length, 1);
  });

  it('garde tout quand la zone est retirée', async () => {
    await setZones([]);
    const job = await analyzeOnce();
    assert.equal(job.persons, 2);
    assert.equal(rows().length, 2);
  });

  it('garde tout quand la zone est désactivée', async () => {
    await setZones([{ x: 0.2, y: 0.2, w: 0.4, h: 0.4, enabled: false }]);
    const job = await analyzeOnce();
    assert.equal(job.persons, 2);
    assert.equal(rows().length, 2);
  });
});
