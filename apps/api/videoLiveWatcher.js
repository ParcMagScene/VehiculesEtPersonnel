// ═══════════════════════════════════════════════════════════════
// videoLiveWatcher.js — Détection de personnes sur le direct
// ═══════════════════════════════════════════════════════════════
// Un seul ffmpeg par caméra surveillée, une image par seconde, et le modèle
// local. Quand une personne apparaît : un extrait 1080p de quelques secondes et
// une image fixe, rangés sous archive/live-clips. Le direct n'est pas
// enregistré en continu : le disque ne suivrait pas.
//
// Désactivé par défaut. Pour l'activer :
//   VIDEO_AI_LIVE=1
//   VIDEO_AI_LIVE_CAMERAS=1,4,5   (facultatif, sinon les quatre premières)
//   VIDEO_AI_LIVE_MAX=4           (plafond de caméras analysées en même temps)
//   VIDEO_AI_CLIP_SECONDS=8       (durée de l'extrait, 3 à 30 s)
//   VIDEO_AI_CLIP_COOLDOWN_S=30   (délai entre deux extraits d'une caméra)
//   VIDEO_AI_CLIP_DAYS=7          (conservation des fichiers)
//   VIDEO_AI_PLATES=0             (arrête la lecture des plaques de l'image
//                                  de l'événement ; active par défaut)

import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import db from './database.js';
import logger from './logger.js';
import { ensureLiveEventsTable } from './migrations/video-v1.js';
import { captureLiveFrame, watchLiveStream } from './videoAiService.js';
import {
  clipSeconds,
  cooldownMs,
  isCoolingDown,
  limitCameraIds,
  liveClipName,
  liveWatcherEnabled,
  liveWatchMax,
  parseCameraIds,
  platesWatcherEnabled,
  retentionDays,
} from './videoLiveEvents.js';
import { readWatchList } from './videoLiveSettings.js';
import { modelsInstalled, PLATE_THREADS } from './videoPlateModels.js';
import { readPlates } from './videoPlateReader.js';
import { recordPlate } from './videoPlates.js';
import { ensureMainStreamPath, proxyRtspUrl, streamNameFor } from './videoProxyService.js';
import {
  cameraAnalysable,
  cameraNotifies,
  cameraReadsPlates,
  surveillanceFlags,
} from './videoSurveillance.js';

const require = createRequire(import.meta.url);
const ffmpegPath = require('ffmpeg-static');
const __dirname = dirname(fileURLToPath(import.meta.url));

export const LIVE_CLIP_DIR = process.env.VIDEO_AI_CLIP_DIR
  ? resolve(process.env.VIDEO_AI_CLIP_DIR)
  : resolve(__dirname, '../../archive/live-clips');

const CLIP_SECONDS = clipSeconds(process.env.VIDEO_AI_CLIP_SECONDS);
const COOLDOWN_MS = cooldownMs(process.env.VIDEO_AI_CLIP_COOLDOWN_S);
const RETENTION_DAYS = retentionDays(process.env.VIDEO_AI_CLIP_DAYS);
const MAX_CAMERAS = liveWatchMax();
const PLATES_ENABLED = platesWatcherEnabled();
const RESTART_DELAY_MS = 10_000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

const controllers = new Map();
const lastEventByCamera = new Map();
const recording = new Set();
let started = false;
let purgeTimer = null;
let watchedIds = new Set();

/** Enregistre un extrait du direct dans un fichier MP4, sans réencodage. */
function recordClip(streamUrl, filePath, seconds) {
  return new Promise((done, fail) => {
    const child = spawn(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-rtsp_transport',
        'tcp',
        '-i',
        streamUrl,
        '-t',
        String(seconds),
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        '-y',
        filePath,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    const timer = setTimeout(
      () => {
        child.kill('SIGKILL');
        fail(new Error('extrait trop long à écrire'));
      },
      (seconds + 15) * 1000,
    );
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) done();
      else fail(new Error(stderr.slice(0, 200) || `ffmpeg ${code}`));
    });
  });
}

/**
 * Lit les plaques de l'image fixe d'un événement, après l'écriture en base.
 * Une seule lecture à la fois : quatre caméras ne lancent pas quatre analyses
 * en même temps sur le même processeur.
 */
let platesQueue = Promise.resolve();

/**
 * L'image fixe d'un événement ne part en lecture que si « Plaques » est actif
 * pour cette caméra. La détection de personnes peut rester active : les deux
 * interrupteurs sont indépendants.
 */
export function eventPlatesEnabled(camera) {
  return PLATES_ENABLED && cameraReadsPlates(camera);
}

function queueEventPlates(camera, stillName, at) {
  if (!eventPlatesEnabled(camera) || !stillName || !modelsInstalled()) return;
  platesQueue = platesQueue
    .then(() => readEventPlates(camera, stillName, at))
    .catch((error) => logger.warn(`Plaques: lecture impossible (${error.message})`));
}

// Une camera sans notifications range ses lectures sans creer d'alerte.
function storePlateReads(camera, reads, at, imageName = null) {
  const notify = cameraNotifies(camera);
  for (const read of reads) {
    const saved = recordPlate(db, {
      cameraId: camera.id,
      plate: read.text,
      score: read.score,
      image: imageName,
      detectedAt: at,
      source: 'live',
      notify,
    });
    if (saved.alert) {
      logger.warn(
        `Alerte plaque ${saved.plate}: vue caméra ${camera.id} (${camera.name || 'sans nom'})`,
      );
    }
  }
}

export async function readEventPlates(camera, stillName, at) {
  if (!eventPlatesEnabled(camera) || !stillName || !modelsInstalled()) return;
  const started = Date.now();
  try {
    const image = await readFile(join(LIVE_CLIP_DIR, stillName));
    const reads = await readPlates(image);
    storePlateReads(camera, reads, at, stillName);
    if (reads.length > 0) {
      logger.info(
        `Plaques caméra ${camera.id}: ${reads.length} lue(s) sur l'événement en ${Date.now() - started} ms`,
      );
    }
  } catch (error) {
    logger.warn(`Plaques caméra ${camera.id}: lecture impossible (${error.message})`);
  }
}

// Plaques seules : une image de temps en temps, sans detecter de personne.
// Aucun fichier n'est garde : la lecture part directement en base.
const PLATE_SAMPLE_MS = 15_000;

async function samplePlates(camera, streamUrl, signal, state) {
  if (state.busy || !modelsInstalled() || !PLATES_ENABLED) return;
  state.busy = true;
  try {
    const image = await captureLiveFrame(streamUrl);
    storePlateReads(camera, await readPlates(image), new Date());
  } catch (error) {
    if (!signal.aborted) logger.warn(`IA direct ${camera.id}: plaque non lue (${error.message})`);
  } finally {
    state.busy = false;
  }
}

/**
 * Écrit un événement : extrait, image fixe, puis ligne en base.
 * Exporté pour tester le chemin complet et pour un déclenchement manuel.
 */
export async function recordLiveEvent(camera, streamUrl, persons) {
  if (recording.has(camera.id)) return;
  const now = Date.now();
  if (isCoolingDown(lastEventByCamera.get(camera.id) || 0, now, COOLDOWN_MS)) return;
  lastEventByCamera.set(camera.id, now);
  recording.add(camera.id);

  const at = new Date(now);
  const clipName = liveClipName(camera.id, at, 'mp4');
  const stillName = liveClipName(camera.id, at, 'jpg');
  let clip = null;
  let still = null;
  try {
    await mkdir(LIVE_CLIP_DIR, { recursive: true });
    await recordClip(streamUrl, join(LIVE_CLIP_DIR, clipName), CLIP_SECONDS);
    clip = clipName;
  } catch (error) {
    logger.warn(`IA direct ${camera.id}: extrait impossible (${error.message})`);
  }
  try {
    const image = await captureLiveFrame(streamUrl);
    await writeFile(join(LIVE_CLIP_DIR, stillName), image);
    still = stillName;
  } catch (error) {
    logger.warn(`IA direct ${camera.id}: image fixe impossible (${error.message})`);
  }
  if (!clip && !still) {
    recording.delete(camera.id);
    return;
  }
  const best = persons.reduce((a, b) => (b.score > a.score ? b : a), persons[0]);
  try {
    db.prepare(
      `INSERT INTO video_live_events (camera_id, detected_at, score, bbox, still, clip)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      camera.id,
      at.toISOString(),
      Number(Number(best.score || 0).toFixed(3)),
      JSON.stringify((best.bbox || []).map((value) => Math.round(value))),
      still,
      clip,
    );
    logger.info(
      `IA direct ${camera.id} (${camera.name}): personne ${Number(best.score || 0).toFixed(2)}, extrait ${clip || 'aucun'}`,
    );
    // Lecture des plaques en fond : l'extrait et l'image sont déjà rangés.
    queueEventPlates(camera, still, at);
  } catch (error) {
    logger.warn(`IA direct ${camera.id}: écriture en base impossible (${error.message})`);
  } finally {
    recording.delete(camera.id);
  }
}

/**
 * Retire une boucle du registre, mais seulement si c'est bien la sienne.
 * Une relance enregistre une boucle plus récente avant que l'ancienne ne
 * s'arrête : sans ce contrôle, l'ancienne effacerait la nouvelle et une
 * deuxième boucle démarrerait pour la même caméra.
 */
function releaseController(cameraId, controller) {
  if (controllers.get(cameraId) === controller) controllers.delete(cameraId);
}

/** Surveille une caméra ; relance la boucle si le flux tombe. */
async function watchCamera(camera) {
  const controller = new AbortController();
  controllers.set(camera.id, controller);
  // MediaMTX ne connaît que les chemins déjà créés : celui du direct se crée ici,
  // sinon la lecture échoue en 400 (caméra jamais ouverte dans l'interface).
  await ensureMainStreamPath(camera);
  if (controller.signal.aborted || !watchedIds.has(camera.id)) {
    releaseController(camera.id, controller);
    return;
  }
  const streamUrl = proxyRtspUrl(streamNameFor(camera.id, 'cam'));
  const flags = surveillanceFlags(camera);
  watchLiveStream(streamUrl, {
    signal: controller.signal,
    // Détection de personnes coupée : l'image ne sert qu'aux plaques.
    onPersons: (persons) =>
      flags.personDetectEnabled ? recordLiveEvent(camera, streamUrl, persons) : undefined,
  })
    .catch((error) => {
      if (!controller.signal.aborted) {
        logger.warn(`IA direct ${camera.id}: ${error.message}`);
      }
    })
    .finally(() => {
      // La boucle peut s'arrêter après sa remplaçante : ne pas l'effacer.
      releaseController(camera.id, controller);
      if (controller.signal.aborted) return;
      setTimeout(() => {
        if (!started || !watchedIds.has(camera.id)) return;
        watchCamera(camera);
      }, RESTART_DELAY_MS).unref?.();
    });

  // Plaques seules : une image toutes les quinze secondes.
  if (flags.plateDetectEnabled && !flags.personDetectEnabled) {
    const state = { busy: false };
    const timer = setInterval(
      () => samplePlates(camera, streamUrl, controller.signal, state),
      PLATE_SAMPLE_MS,
    );
    controller.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    samplePlates(camera, streamUrl, controller.signal, state);
  }
}

/**
 * Applique une liste de caméras sans redémarrer le backend : arrête les boucles
 * des caméras écartées, démarre celles qui manquent. Liste vide = les premières
 * caméras actives, dans l'ordre du module Vidéo.
 * Rend les caméras réellement surveillées après l'appel.
 */
export function applyWatchList(ids) {
  if (!started) return [];
  const wanted = limitCameraIds(ids, MAX_CAMERAS);
  let cameras;
  try {
    cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1 ORDER BY sort_order, id').all();
  } catch (error) {
    logger.warn(`IA direct: lecture des caméras impossible (${error.message})`);
    return [];
  }
  // Une camera dont les deux detections sont coupees n'est pas analysee.
  const kept = (
    wanted.length > 0 ? cameras.filter((camera) => wanted.includes(camera.id)) : cameras
  ).filter((camera) => cameraAnalysable(camera));
  const target = kept.slice(0, MAX_CAMERAS);
  for (const id of [...watchedIds]) {
    if (target.some((camera) => camera.id === id)) continue;
    const controller = controllers.get(id);
    if (controller) {
      controller.abort();
      releaseController(id, controller);
    }
    watchedIds.delete(id);
  }
  for (const camera of target) {
    if (controllers.has(camera.id)) continue;
    watchedIds.add(camera.id);
    watchCamera(camera);
  }
  return target;
}

/**
 * Liste de surveillance à appliquer après un changement d'interrupteurs : la
 * sélection en cours est gardée, et la caméra modifiée y entre même si elle en
 * était sortie (caméra désactivée puis réactivée).
 */
export function watchIdsAfterFlagChange(currentIds, cameraId) {
  const ids = (Array.isArray(currentIds) ? currentIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id));
  const wanted = Number(cameraId);
  if (!Number.isFinite(wanted)) return ids;
  return ids.includes(wanted) ? ids : [...ids, wanted];
}

/**
 * Recalcule la surveillance après un changement d'interrupteurs. La boucle de
 * la caméra est arrêtée d'abord : elle lit ses drapeaux au démarrage, donc une
 * boucle en cours garderait les anciens.
 */
export function refreshCameraWatch(cameraId) {
  if (!started) return [];
  const id = Number(cameraId);
  if (Number.isFinite(id)) {
    const controller = controllers.get(id);
    if (controller) {
      controller.abort();
      releaseController(id, controller);
    }
    watchedIds.delete(id);
  }
  return applyWatchList(watchIdsAfterFlagChange([...watchedIds], id));
}

/** Caméras surveillées en ce moment. */
export function watchedCameraIds() {
  return [...watchedIds];
}

/**
 * Prépare les chemins MediaMTX de toutes les caméras actives, une fois au
 * démarrage. Une caméra jamais ouverte dans l'interface n'a pas de chemin : la
 * première lecture échoue en 400 et la surveillance perd une dizaine de
 * secondes. Les chemins sont à la demande (`sourceOnDemand`) : en préparer 16
 * n'ouvre aucun flux.
 */
export async function warmMainStreamPaths() {
  let cameras;
  try {
    cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1 ORDER BY sort_order, id').all();
  } catch (error) {
    logger.warn(`MediaMTX: caméras illisibles au démarrage (${error.message})`);
    return 0;
  }
  let ready = 0;
  for (const camera of cameras) {
    if (await ensureMainStreamPath(camera)) ready += 1;
  }
  logger.info(`MediaMTX: chemins prêts pour ${ready}/${cameras.length} caméra(s)`);
  return ready;
}

/** Supprime les extraits et les lignes plus vieux que la conservation. */
export async function purgeOldLiveEvents(now = Date.now()) {
  const cutoff = new Date(now - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  let removed = 0;
  try {
    const names = await readdir(LIVE_CLIP_DIR);
    for (const name of names) {
      const path = join(LIVE_CLIP_DIR, name);
      const info = await stat(path).catch(() => null);
      if (info && info.mtimeMs < cutoff.getTime()) {
        await unlink(path).catch(() => {});
        removed += 1;
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') logger.warn(`IA direct: purge des fichiers (${error.message})`);
  }
  try {
    db.prepare('DELETE FROM video_live_events WHERE detected_at < ?').run(cutoff.toISOString());
  } catch (error) {
    logger.warn(`IA direct: purge en base (${error.message})`);
  }
  if (removed > 0) logger.info(`IA direct: ${removed} fichier(s) purgé(s)`);
}

/** Démarre la surveillance (une seule fois par processus). */
export function startLiveWatcher() {
  if (started) return false;
  started = true;
  // Chemins MediaMTX créés une fois, en arrière-plan, avant toute lecture.
  void warmMainStreamPaths();
  if (!liveWatcherEnabled()) {
    logger.info('IA direct: désactivée (VIDEO_AI_LIVE)');
    return false;
  }
  ensureLiveEventsTable(db);

  const stored = readWatchList(db, MAX_CAMERAS);
  const ids = stored.length > 0 ? stored : parseCameraIds(process.env.VIDEO_AI_LIVE_CAMERAS);
  const cameras = applyWatchList(ids);
  if (cameras.length === 0) {
    logger.warn('IA direct: aucune caméra à surveiller');
    return false;
  }
  logger.info(
    `IA direct: ${cameras.length} caméra(s) surveillée(s) — extrait ${CLIP_SECONDS} s, conservation ${RETENTION_DAYS} j`,
  );
  logger.info(
    PLATES_ENABLED
      ? `Plaques sur événement: actives — ${PLATE_THREADS} fil(s), une lecture à la fois`
      : 'Plaques sur événement: arrêtées (VIDEO_AI_PLATES=0)',
  );
  purgeTimer = setInterval(() => {
    void purgeOldLiveEvents();
  }, PURGE_INTERVAL_MS);
  purgeTimer.unref?.();
  return true;
}

/** Arrête la surveillance (tests, arrêt propre). */
export function stopLiveWatcher() {
  started = false;
  for (const controller of controllers.values()) controller.abort();
  controllers.clear();
  watchedIds = new Set();
  if (purgeTimer) clearInterval(purgeTimer);
  purgeTimer = null;
}
