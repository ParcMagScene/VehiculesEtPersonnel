#!/usr/bin/env node
/**
 * Tests API — analyses IA en tâche de fond (routes `/analyze`).
 *
 * Vérifie le contrat utilisé par le panneau vidéo :
 * - lancement en 202 avec une tâche « en_cours » ;
 * - refus en 409 quand une analyse tourne déjà sur la même caméra ;
 * - avancement lu en base, puis fin en « termine » avec le nombre d'images ;
 * - analyse coupée par un redémarrage : la tâche reprend au démarrage.
 *
 * Le moteur réel (ffmpeg + modèle YOLOX) est remplacé par un bouchon : pas de
 * modèle, pas de vidéo, pas de vignette. Le test reste rapide et hors réseau.
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
// Évite de toucher au MediaMTX de développement lors de la purge des paths.
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const CAMERA_ID = 901;
// Date locale sans fuseau : l'heure du segment se calcule pareil partout.
const START = '2026-12-11T10:00:20';

// Dossiers jetables : la purge ne doit jamais toucher la vraie archive.
const root = await mkdtemp(join(tmpdir(), 'emag-ia-jobs-'));
const archiveDir = join(root, 'archive');
const detectionsDir = join(root, 'detections');
await mkdir(join(archiveDir, `cam-${CAMERA_ID}-sub`), { recursive: true });
await mkdir(detectionsDir, { recursive: true });
// Seul le nom du segment compte pour la route : le contenu n'est pas lu.
await writeFile(
  join(archiveDir, `cam-${CAMERA_ID}-sub`, '2026-12-11_10-00-00-000001.mp4'),
  'segment factice',
);
process.env.VIDEO_ARCHIVE_DIR = archiveDir;
process.env.VIDEO_AI_DIR = detectionsDir;

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 501, name: 'video-ia', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function startServer(options = {}) {
  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin, options);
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

const jobUrl = (jobId) => `/api/video/cameras/${CAMERA_ID}/analyze/${jobId}`;

async function waitForJob(baseUrl, jobId, wanted) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const { status, body } = await send(baseUrl, 'GET', jobUrl(jobId));
    assert.equal(status, 200);
    if (body.job.status === wanted) return body.job;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return assert.fail(`analyse ${jobId} : état « ${wanted} » non atteint`);
}

after(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('analyse IA en tâche de fond', () => {
  let server;
  let baseUrl;
  let jobId;
  // Résolution du bouchon : garde la tâche « en_cours » tant qu'on ne l'appelle pas.
  let pending = null;
  const calls = [];
  const analyzeStub = (options) => {
    calls.push(options);
    return new Promise((resolve) => {
      pending = resolve;
    });
  };

  before(async () => {
    ({ server, baseUrl } = await startServer({ analyze: analyzeStub }));
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('lance l’analyse en 202 et rend la tâche en cours', async () => {
    const { status, body } = await send(
      baseUrl,
      'POST',
      `/api/video/cameras/${CAMERA_ID}/analyze`,
      {
        start: START,
        duration: 60,
      },
    );
    assert.equal(status, 202);
    assert.equal(body.success, true);
    assert.equal(body.job.cameraId, CAMERA_ID);
    assert.equal(body.job.start, START);
    assert.equal(body.job.status, 'en_cours');
    assert.equal(body.job.frames, 0);
    assert.ok(body.job.id);
    jobId = body.job.id;

    // Le moteur reçoit le segment archivé et le décalage de départ.
    assert.equal(calls.length, 1);
    assert.equal(calls[0].maxFrames, 60);
    assert.equal(calls[0].startSec, 20);
    assert.ok(calls[0].filePath.endsWith('2026-12-11_10-00-00-000001.mp4'));
  });

  it('refuse une deuxième analyse en 409 avec la tâche en cours', async () => {
    const { status, body } = await send(
      baseUrl,
      'POST',
      `/api/video/cameras/${CAMERA_ID}/analyze`,
      {
        start: START,
        duration: 60,
      },
    );
    assert.equal(status, 409);
    assert.equal(body.success, false);
    assert.match(body.error, /déjà en cours/);
    assert.equal(body.job.id, jobId);
    assert.equal(body.job.status, 'en_cours');
    assert.equal(calls.length, 1, 'le moteur ne relance pas une analyse');
  });

  it('rend l’avancement écrit en base', async () => {
    calls[0].onProgress(10);
    const { status, body } = await send(baseUrl, 'GET', jobUrl(jobId));
    assert.equal(status, 200);
    assert.equal(body.job.status, 'en_cours');
    assert.equal(body.job.frames, 10);
  });

  it('passe en terminé avec le nombre d’images', async () => {
    pending({ frames: 42, events: [] });
    const job = await waitForJob(baseUrl, jobId, 'termine');
    assert.equal(job.frames, 42);
    assert.equal(job.persons, 0);
    assert.equal(job.error, null);
    assert.ok(job.finishedAt);
  });

  it('rend 404 pour une tâche inconnue', async () => {
    const { status, body } = await send(baseUrl, 'GET', jobUrl('inconnue'));
    assert.equal(status, 404);
    assert.equal(body.success, false);
  });

  it('rend 400 pour des paramètres invalides', async () => {
    const { status } = await send(baseUrl, 'POST', `/api/video/cameras/${CAMERA_ID}/analyze`, {
      start: 'pas-une-date',
    });
    assert.equal(status, 400);
  });
});

describe('analyse reprise après un redémarrage', () => {
  let server;
  let baseUrl;

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('reprend la tâche restée en cours au démarrage', async () => {
    // Une tâche « en_cours » que le redémarrage a laissée sans travailleur.
    const calls = [];
    db.prepare(
      `INSERT INTO video_ai_jobs
        (id, camera_id, start, duration, start_sec, file_path, status, started_at)
       VALUES (?, ?, ?, ?, ?, ?, 'en_cours', ?)`,
    ).run('901-redemarrage', CAMERA_ID, START, 60, 20, 'segment.mp4', new Date().toISOString());

    // Nouveau montage des routes : c'est le démarrage de l'API.
    ({ server, baseUrl } = await startServer({
      analyze: async (options) => {
        calls.push(options);
        return { frames: 7, events: [] };
      },
    }));

    const job = await waitForJob(baseUrl, '901-redemarrage', 'termine');
    assert.equal(job.frames, 7);
    assert.equal(job.error, null);
    assert.ok(job.finishedAt);
    assert.equal(calls.length, 1, 'le moteur reprend le travail');
    assert.equal(calls[0].startSec, 20, 'le décalage enregistré est repris');
  });

  it('accepte une nouvelle analyse après la reprise', async () => {
    const { status, body } = await send(
      baseUrl,
      'POST',
      `/api/video/cameras/${CAMERA_ID}/analyze`,
      {
        start: START,
        duration: 5,
      },
    );
    assert.equal(status, 202);
    assert.equal(body.job.status, 'en_cours');

    const job = await waitForJob(baseUrl, body.job.id, 'termine');
    assert.equal(job.frames, 7);
  });
});

describe('ré-analyse du même segment', () => {
  let server;
  let baseUrl;
  const person = {
    cameraId: CAMERA_ID,
    detectedAt: '2026-12-11T10:00:25.000Z',
    trackId: 1,
    score: 0.9,
    bbox: [0.1, 0.2, 0.4, 0.6],
    timeSec: 5,
  };
  const countDetections = () =>
    db.prepare('SELECT COUNT(*) AS total FROM video_detections WHERE camera_id = ?').get(CAMERA_ID)
      .total;

  // Heure de la personne renvoyée par le bouchon : certains tests la changent.
  let personTime = person.detectedAt;

  before(async () => {
    ({ server, baseUrl } = await startServer({
      analyze: async () => ({ frames: 30, events: [{ ...person, detectedAt: personTime }] }),
    }));
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('remplace les détections au lieu de les ajouter', async () => {
    // Deux écritures du même instant, dans deux formats : la seconde analyse
    // ne doit pas dupliquer, même si la chaîne d'heure diffère.
    const formats = ['2026-12-11T10:00:20', '2026-12-11 10:00:20'];
    for (const [pass, start] of formats.entries()) {
      const { status, body } = await send(
        baseUrl,
        'POST',
        `/api/video/cameras/${CAMERA_ID}/analyze`,
        { start, duration: 60 },
      );
      assert.equal(status, 202);
      const job = await waitForJob(baseUrl, body.job.id, 'termine');
      assert.equal(job.persons, 1);
      assert.equal(countDetections(), 1, `passage ${pass + 1} : une seule ligne attendue`);
    }
  });

  it('garde le nom du fichier et le décalage du segment sur la ligne', () => {
    const row = db
      .prepare('SELECT * FROM video_detections WHERE camera_id = ? ORDER BY id DESC LIMIT 1')
      .get(CAMERA_ID);
    assert.equal(row.segment_file, '2026-12-11_10-00-00-000001.mp4', 'sans dossier');
    assert.equal(row.segment_sec, 20);
  });

  it('écrit une seule ligne pour la même personne vue de deux départs', async () => {
    // Deux analyses du même fichier, avec des départs différents : la même
    // personne au même instant donne la même clé, donc une seule ligne.
    for (const start of ['2026-12-11T10:00:10.5', '2026-12-11T10:00:50.5']) {
      const { status, body } = await send(
        baseUrl,
        'POST',
        `/api/video/cameras/${CAMERA_ID}/analyze`,
        { start, duration: 60 },
      );
      assert.equal(status, 202);
      await waitForJob(baseUrl, body.job.id, 'termine');
      assert.equal(countDetections(), 1, `départ ${start} : une seule ligne attendue`);
    }
  });

  it('garde les détections des autres segments', async () => {
    // Un autre fichier est un autre segment : sa détection ne remplace rien.
    await writeFile(
      join(archiveDir, `cam-${CAMERA_ID}-sub`, '2026-12-11_10-30-00-000001.mp4'),
      'segment factice',
    );
    const other = '2026-12-11T10:30:05';
    const { status, body } = await send(
      baseUrl,
      'POST',
      `/api/video/cameras/${CAMERA_ID}/analyze`,
      {
        start: other,
        duration: 60,
      },
    );
    assert.equal(status, 202);
    await waitForJob(baseUrl, body.job.id, 'termine');
    assert.equal(countDetections(), 2, 'les deux segments restent enregistrés');
  });

  it('regroupe deux départs séparés de quelques millisecondes', async () => {
    // Le client peut envoyer 11:00:10 ou 11:00:10.013 pour le même segment.
    // Les deux départs encadrent aussi le passage d'une seconde à l'autre :
    // un arrondi laisserait deux lignes, une tolérance non.
    await writeFile(
      join(archiveDir, `cam-${CAMERA_ID}-sub`, '2026-12-11_11-00-00-000001.mp4'),
      'segment factice',
    );
    const rowsOf = () =>
      db
        .prepare('SELECT * FROM video_detections WHERE camera_id = ? AND segment_file = ?')
        .all(CAMERA_ID, '2026-12-11_11-00-00-000001.mp4');
    const starts = [
      '2026-12-11T11:00:10.013',
      '2026-12-11T11:00:10.499',
      '2026-12-11T11:00:10.501',
    ];
    for (const [pass, start] of starts.entries()) {
      const { status, body } = await send(
        baseUrl,
        'POST',
        `/api/video/cameras/${CAMERA_ID}/analyze`,
        { start, duration: 60 },
      );
      assert.equal(status, 202);
      await waitForJob(baseUrl, body.job.id, 'termine');
      assert.equal(rowsOf().length, 1, `passage ${pass + 1} : une seule ligne attendue`);
    }
    assert.ok(
      Math.abs(rowsOf()[0].segment_sec - 10.501) < 1e-6,
      'la ligne garde le décalage réel du dernier passage',
    );
  });

  it('garde deux passages à des heures différentes', async () => {
    // Deux passages réels dans le même fichier : deux heures, deux lignes.
    await writeFile(
      join(archiveDir, `cam-${CAMERA_ID}-sub`, '2026-12-11_12-00-00-000001.mp4'),
      'segment factice',
    );
    const rowsOf = () =>
      db
        .prepare(
          `SELECT detected_at FROM video_detections
           WHERE camera_id = ? AND segment_file = ?
           ORDER BY detected_at`,
        )
        .all(CAMERA_ID, '2026-12-11_12-00-00-000001.mp4');
    const passages = ['2026-12-11T12:00:20.000Z', '2026-12-11T12:01:40.000Z'];
    for (const [pass, at] of passages.entries()) {
      personTime = at;
      const { status, body } = await send(
        baseUrl,
        'POST',
        `/api/video/cameras/${CAMERA_ID}/analyze`,
        { start: '2026-12-11T12:00:10', duration: 120 },
      );
      assert.equal(status, 202);
      await waitForJob(baseUrl, body.job.id, 'termine');
      assert.equal(rowsOf().length, pass + 1, `passage ${pass + 1} : une ligne de plus`);
    }
    assert.deepEqual(
      rowsOf().map((row) => row.detected_at),
      passages,
      'les deux heures sont gardées',
    );
    personTime = person.detectedAt;
  });

  it('efface une ligne sans nom de fichier tombée dans la fenêtre analysée', async () => {
    // Ligne écrite avant la colonne `segment_file` : pas de clé, seulement
    // l'heure de la détection. Une ré-analyse du même segment doit l'effacer.
    await writeFile(
      join(archiveDir, `cam-${CAMERA_ID}-sub`, '2026-12-11_13-00-00-000001.mp4'),
      'segment factice',
    );
    const start = '2026-12-11T13:00:10';
    const startMs = new Date(start).getTime();
    const insertLegacy = db.prepare(
      `INSERT INTO video_detections
        (camera_id, label, track_id, detected_at, segment_start, score, bbox)
       VALUES (?, 'person', ?, ?, ?, 0.8, '[0.1,0.2,0.4,0.6]')`,
    );
    // Une ligne dans la fenêtre analysée (60 s), une autre après.
    const inside = insertLegacy.run(
      CAMERA_ID,
      91,
      new Date(startMs + 15_000).toISOString(),
      start,
    ).lastInsertRowid;
    const outside = insertLegacy.run(
      CAMERA_ID,
      92,
      new Date(startMs + 120_000).toISOString(),
      start,
    ).lastInsertRowid;

    const { status, body } = await send(
      baseUrl,
      'POST',
      `/api/video/cameras/${CAMERA_ID}/analyze`,
      { start, duration: 60 },
    );
    assert.equal(status, 202);
    await waitForJob(baseUrl, body.job.id, 'termine');

    const exists = (id) =>
      db.prepare('SELECT COUNT(*) AS total FROM video_detections WHERE id = ?').get(id).total;
    assert.equal(exists(inside), 0, 'ligne sans nom de fichier effacée');
    assert.equal(exists(outside), 1, 'ligne hors fenêtre conservée');
    const rows = db
      .prepare('SELECT * FROM video_detections WHERE camera_id = ? AND segment_file = ?')
      .all(CAMERA_ID, '2026-12-11_13-00-00-000001.mp4');
    assert.equal(rows.length, 1, 'la nouvelle ligne est écrite');
  });
});

describe('migration de la clé naturelle', () => {
  const legacyFile = '2026-12-11_09-14-00-000001.mp4';
  const legacyKey = '2026-12-11T09:14:23.000Z';

  const insertRow = () =>
    db.prepare(
      `INSERT INTO video_detections
        (camera_id, label, track_id, detected_at, segment_start, segment_file, segment_sec,
         score, bbox)
       VALUES (?, 'person', ?, ?, '2026-12-11T09:14:00', ?, ?, ?, ?)`,
    );

  it('normalise une ligne ancienne et retire un doublon avant l’index', async () => {
    const { runVideoMigrations } = await import('../../apps/api/migrations/video-v1.js');
    // La table du test porte déjà l'index : on le retire pour poser un doublon
    // écrit avant la clé naturelle (chemin complet, millisecondes, boîte brute).
    db.exec('DROP INDEX IF EXISTS idx_video_detections_naturel');
    const insert = insertRow();
    const first = insert.run(
      CAMERA_ID,
      71,
      '2026-12-11T09:14:22.687Z',
      `/Users/ladmin/eM@g/archive/cam-${CAMERA_ID}-sub/${legacyFile}`,
      22.687,
      0.8,
      '[190.1234,314.5678,117.9012,111.005]',
    ).lastInsertRowid;
    const second = insert.run(
      CAMERA_ID,
      72,
      '2026-12-11T09:14:22.700Z',
      `/autre/archive/cam-${CAMERA_ID}-sub/${legacyFile}`,
      22.7,
      0.9,
      '[190.1232,314.5682,117.9012,111.0049]',
    ).lastInsertRowid;

    // C'est le démarrage de l'API.
    runVideoMigrations(db);

    const rows = db
      .prepare('SELECT * FROM video_detections WHERE camera_id = ? AND detected_at = ?')
      .all(CAMERA_ID, legacyKey);
    assert.equal(rows.length, 1, 'un seul passage après normalisation');
    assert.ok([first, second].includes(rows[0].id), 'une des deux lignes d’origine est gardée');
    assert.equal(rows[0].segment_file, legacyFile, 'nom du fichier sans dossier');
    assert.equal(rows[0].bbox, '[190.123,314.568,117.901,111.005]', 'boîte arrondie au millième');

    const index = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_video_detections_naturel'`,
      )
      .get();
    assert.ok(index, 'index unique recréé');

    // La clé naturelle refuse maintenant un second passage identique.
    assert.throws(
      () =>
        insert.run(
          CAMERA_ID,
          73,
          legacyKey,
          legacyFile,
          23,
          0.8,
          '[190.123,314.568,117.901,111.005]',
        ),
      /UNIQUE/,
    );
  });
});
