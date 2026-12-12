// ═══════════════════════════════════════════════════════════════
// videoArchiveService.js — Archivage des segments sur le serveur
// ═══════════════════════════════════════════════════════════════
// Le NVR ne garde que quelques jours. MediaMTX enregistre le sous-flux de
// chaque caméra sur le disque du serveur, puis supprime les segments plus
// vieux que la durée de conservation. La relecture lit ces fichiers quand le
// NVR n'a plus rien pour la date demandée.

import { existsSync } from 'node:fs';
import { rm, statfs } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import logger from './logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Racine de l'archive : par défaut `<repo>/archive`.
export const ARCHIVE_DIR = process.env.VIDEO_ARCHIVE_DIR
  ? resolve(process.env.VIDEO_ARCHIVE_DIR)
  : resolve(__dirname, '../../archive');

// 336 h = 14 jours.
export const ARCHIVE_RETENTION_HOURS = Number(process.env.VIDEO_ARCHIVE_RETENTION_HOURS) || 336;
// En dessous de ce seuil, l'enregistrement s'arrête pour ne pas remplir le disque.
export const ARCHIVE_MIN_FREE_GB = Number(process.env.VIDEO_ARCHIVE_MIN_FREE_GB) || 20;
// Un segment par heure : 24 fichiers par caméra et par jour.
const SEGMENT_DURATION = process.env.VIDEO_ARCHIVE_SEGMENT || '1h';

const MEDIAMTX_API = process.env.MEDIAMTX_API_URL || 'http://127.0.0.1:9997';
const PLAYBACK_URL = process.env.MEDIAMTX_PLAYBACK_URL || 'http://127.0.0.1:9996';

/** Nom du chemin MediaMTX qui porte l'enregistrement d'une caméra. */
export function archiveStreamName(cameraId) {
  return `cam-${cameraId}-sub`;
}

function mtxHeaders(extra = {}) {
  const user = process.env.MEDIAMTX_USER || '';
  const pass = process.env.MEDIAMTX_PASSWORD || '';
  const auth = user
    ? { Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` }
    : {};
  return { ...auth, ...extra };
}

/** Espace libre du disque qui porte l'archive, en Go. */
export async function freeSpaceGb() {
  try {
    const stats = await statfs(ARCHIVE_DIR);
    return (stats.bavail * stats.bsize) / 1e9;
  } catch {
    return null;
  }
}

/** Enregistrement activé pour une caméra (création ou mise à jour du chemin). */
export async function ensureArchivePath(camera, subRtspUrl) {
  const name = archiveStreamName(camera.id);
  const free = await freeSpaceGb();
  const enoughSpace = free === null || free >= ARCHIVE_MIN_FREE_GB;
  const body = {
    source: subRtspUrl,
    // Pas de lecture à la demande : l'enregistrement doit tourner en continu.
    sourceOnDemand: false,
    record: enoughSpace,
    // MediaMTX exige %path dans le chemin : il le remplace par le nom du flux.
    recordPath: join(ARCHIVE_DIR, '%path', '%Y-%m-%d_%H-%M-%S-%f'),
    recordFormat: 'fmp4',
    recordSegmentDuration: SEGMENT_DURATION,
    recordDeleteAfter: `${ARCHIVE_RETENTION_HOURS}h`,
  };

  if (!enoughSpace) {
    logger.warn(
      `Archive ${name}: ${Math.round(free)} Go libres seulement — enregistrement suspendu`,
    );
  }

  try {
    const current = await fetch(`${MEDIAMTX_API}/v3/config/paths/get/${name}`, {
      headers: mtxHeaders(),
      signal: AbortSignal.timeout(2000),
    });
    if (current.ok) {
      const config = await current.json().catch(() => null);
      if (
        config &&
        config.source === subRtspUrl &&
        config.record === enoughSpace &&
        config.recordDeleteAfter === body.recordDeleteAfter
      ) {
        return true;
      }
      const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/patch/${name}`, {
        method: 'PATCH',
        headers: mtxHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        logger.warn(`Archive ${name}: mise à jour impossible (${res.status})`);
        return false;
      }
      logger.info(`📼 Archive ${name} mise à jour`);
      return true;
    }

    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/add/${name}`, {
      method: 'POST',
      headers: mtxHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      logger.warn(`Archive ${name}: création impossible (${res.status})`);
      return false;
    }
    logger.info(`📼 Archive ${name} activée (${ARCHIVE_RETENTION_HOURS} h de conservation)`);
    return true;
  } catch (e) {
    logger.warn(`Archive ${name}: MediaMTX injoignable (${e.message})`);
    return false;
  }
}

/**
 * Retire le chemin d'enregistrement d'une caméra dans MediaMTX.
 * Sans cela, MediaMTX continue d'écrire dans le dossier supprimé et le recrée.
 */
export async function removeArchivePath(cameraId) {
  const name = archiveStreamName(cameraId);
  try {
    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/delete/${name}`, {
      method: 'DELETE',
      headers: mtxHeaders(),
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok || res.status === 404) return { removed: res.ok };
    logger.warn(`Archive ${name}: retrait impossible (${res.status})`);
    return { removed: false, status: res.status };
  } catch (error) {
    logger.warn(`Archive ${name}: MediaMTX injoignable (${error.message})`);
    return { removed: false, error: error.message };
  }
}

/** Supprime les segments archivés d'une caméra (dossier `cam-<id>-sub`). */
export async function removeArchiveFiles(cameraId) {
  const name = archiveStreamName(cameraId);
  const dir = join(ARCHIVE_DIR, name);
  if (!existsSync(dir)) return { removed: false, absent: true };
  try {
    await rm(dir, { recursive: true, force: true });
    return { removed: true };
  } catch (error) {
    logger.warn(`Archive ${name}: suppression impossible (${error.message})`);
    return { removed: false };
  }
}

/** Segments archivés d'une caméra pour une date (heure locale du serveur). */
export async function listArchiveSegments(cameraId, date) {
  const name = archiveStreamName(cameraId);
  const start = new Date(`${date}T00:00:00`).toISOString();
  const end = new Date(`${date}T23:59:59.999`).toISOString();
  try {
    const res = await fetch(
      `${PLAYBACK_URL}/list?path=${encodeURIComponent(name)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
      { headers: mtxHeaders(), signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return { available: false, segments: [] };
    const list = await res.json();
    const segments = (Array.isArray(list) ? list : []).map((item) => ({
      start: item.start,
      duration: item.duration,
      url: item.url,
    }));
    return { available: true, segments };
  } catch (e) {
    logger.warn(`Archive ${name}: liste indisponible (${e.message})`);
    return { available: false, segments: [] };
  }
}

/** Flux d'un segment archivé (fMP4 lisible directement par un navigateur). */
export async function openArchiveSegment(cameraId, start, duration) {
  const name = archiveStreamName(cameraId);
  const res = await fetch(
    `${PLAYBACK_URL}/get?path=${encodeURIComponent(name)}&start=${encodeURIComponent(start)}&duration=${encodeURIComponent(duration)}`,
    { headers: mtxHeaders(), signal: AbortSignal.timeout(15000) },
  );
  if (!res.ok) throw new Error(`Archive: segment indisponible (${res.status})`);
  return res;
}

/** État de l'archive : espace, chemins enregistrés, caméras suivies. */
export async function archiveStatus(cameras = []) {
  const free = await freeSpaceGb();
  const paths = [];
  for (const camera of cameras) {
    const name = archiveStreamName(camera.id);
    try {
      const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/get/${name}`, {
        headers: mtxHeaders(),
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const config = await res.json();
        paths.push({ cameraId: camera.id, name, recording: !!config.record });
      } else {
        paths.push({ cameraId: camera.id, name, recording: false });
      }
    } catch {
      paths.push({ cameraId: camera.id, name, recording: false });
    }
  }
  return {
    dir: ARCHIVE_DIR,
    retentionHours: ARCHIVE_RETENTION_HOURS,
    minFreeGb: ARCHIVE_MIN_FREE_GB,
    freeGb: free === null ? null : Math.round(free),
    paths,
  };
}
