// ═══════════════════════════════════════════════════════════════
// videoArchiveService.js — Archivage des segments sur le serveur
// ═══════════════════════════════════════════════════════════════
// Le NVR ne garde que quelques jours. MediaMTX enregistre le sous-flux de
// chaque caméra sur le disque du serveur, puis supprime les segments plus
// vieux que la durée de conservation. La relecture lit ces fichiers quand le
// NVR n'a plus rien pour la date demandée.

import { existsSync } from 'node:fs';
import { readdir, rm, stat, statfs } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import logger from './logger.js';
import { defaultMtxUrl, getStreamPrefix } from './videoProxyService.js';
import { cameraRecords } from './videoSurveillance.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Racine de l'archive : par défaut `<repo>/archive`.
export const ARCHIVE_DIR = process.env.VIDEO_ARCHIVE_DIR
  ? resolve(process.env.VIDEO_ARCHIVE_DIR)
  : resolve(__dirname, '../../archive');

// 336 h = 14 jours.
export const ARCHIVE_RETENTION_HOURS = Number(process.env.VIDEO_ARCHIVE_RETENTION_HOURS) || 336;
// L'archive locale est coupée par défaut : sans `VIDEO_ARCHIVE_ENABLED=true`,
// aucun chemin d'enregistrement ne tire les flux des caméras (le NVR ne
// supporte pas 16 flux permanents de plus). Pour archiver, mettre
// `VIDEO_ARCHIVE_ENABLED=true` sur un seul environnement : DEV et PROD
// partagent un MediaMTX et les mêmes caméras.
export function archiveRecordingEnabled() {
  const raw = String(process.env.VIDEO_ARCHIVE_ENABLED ?? '')
    .trim()
    .toLowerCase();
  return ['true', '1', 'yes', 'on'].includes(raw);
}
// En dessous de ce seuil, l'enregistrement s'arrête pour ne pas remplir le disque.
export const ARCHIVE_MIN_FREE_GB = Number(process.env.VIDEO_ARCHIVE_MIN_FREE_GB) || 20;
// Un segment par heure : 24 fichiers par caméra et par jour.
const SEGMENT_DURATION = process.env.VIDEO_ARCHIVE_SEGMENT || '1h';

// Meme garde-fou qu'en videoProxyService : en test, pas de vrai proxy.
const MEDIAMTX_API = process.env.MEDIAMTX_API_URL || defaultMtxUrl(9997);
const PLAYBACK_URL = process.env.MEDIAMTX_PLAYBACK_URL || defaultMtxUrl(9996);
let archiveDisabledLogged = false;

/**
 * Nom du chemin MediaMTX qui porte l'enregistrement d'une caméra.
 * Il est préfixé comme les autres chemins : MediaMTX nomme le dossier avec le
 * nom du chemin (il exige `%path` dans `recordPath`).
 */
export function archiveStreamName(cameraId) {
  return `${getStreamPrefix()}cam-${cameraId}-sub`;
}

/**
 * Ancien nom, sans préfixe. Les segments déjà écrits sont dans
 * `archive/cam-<id>-sub` : ce nom sert encore à les relire, par un chemin
 * déclaré sans enregistrement (voir ensureArchiveReadPath).
 */
export function legacyArchiveStreamName(cameraId) {
  return `cam-${cameraId}-sub`;
}

/** Dossier des segments d'un chemin (`%path` vaut le nom du chemin). */
export function archiveDirForName(name) {
  return join(ARCHIVE_DIR, name);
}

/** Noms à essayer en lecture : le préfixé, puis l'ancien. */
function readNames(cameraId) {
  return [...new Set([archiveStreamName(cameraId), legacyArchiveStreamName(cameraId)])];
}

// Un segment écrit il y a plus longtemps que ce délai n'est plus une preuve :
// le dossier peut garder les fichiers d'un enregistrement arrêté.
export const ARCHIVE_FRESH_MS = Number(process.env.VIDEO_ARCHIVE_FRESH_MS) || 2 * 60 * 60 * 1000;

/**
 * Fichiers réellement écrits pour un chemin d'archive.
 *
 * `fresh` est vrai quand le dossier porte au moins un octet écrit depuis
 * `freshMs` : c'est la preuve que l'enregistrement produit des fichiers, et
 * pas seulement que le proxy le déclare.
 */
export async function archiveFilesFor(name, options = {}) {
  const now = Number(options.now) || Date.now();
  const freshMs = Number(options.freshMs) > 0 ? Number(options.freshMs) : ARCHIVE_FRESH_MS;
  const dir = archiveDirForName(name);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    // Dossier absent : rien n'a encore été écrit.
    return { dir, files: 0, bytes: 0, newestAt: null, fresh: false };
  }
  let files = 0;
  let bytes = 0;
  let newest = null;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    try {
      const info = await stat(join(dir, entry.name));
      files += 1;
      bytes += info.size;
      if (newest === null || info.mtimeMs > newest) newest = info.mtimeMs;
    } catch {
      // Fichier retiré pendant la lecture : on l'ignore.
    }
  }
  const fresh = newest !== null && bytes > 0 && now - newest <= freshMs;
  return {
    dir,
    files,
    bytes,
    newestAt: newest === null ? null : new Date(newest).toISOString(),
    fresh,
  };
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

/**
 * Enregistrement activé pour une caméra (création ou mise à jour du chemin),
 * puis ancien dossier rendu lisible.
 */
export async function ensureArchivePath(camera, subRtspUrl) {
  const ok = await ensureArchiveRecordingPath(camera, subRtspUrl);
  // Les segments écrits avant le préfixe restent dans `archive/cam-<id>-sub`.
  await ensureArchiveReadPath(camera.id, subRtspUrl);
  return ok;
}

/** Active l'enregistrement du sous-flux sur le chemin préfixé. */
async function ensureArchiveRecordingPath(camera, subRtspUrl) {
  const name = archiveStreamName(camera.id);
  const free = await freeSpaceGb();
  const enoughSpace = free === null || free >= ARCHIVE_MIN_FREE_GB;
  const recording = enoughSpace && archiveRecordingEnabled() && cameraRecords(camera);
  const body = {
    source: subRtspUrl,
    // Enregistrement coupé : lecture à la demande, pour ne pas tirer le flux.
    // Sinon, pas de lecture à la demande : l'enregistrement tourne en continu.
    sourceOnDemand: !recording,
    record: recording,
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
  if (!recording && enoughSpace && !archiveDisabledLogged) {
    archiveDisabledLogged = true;
    logger.info(
      `📼 Archive ${name}: enregistrement désactivé (réglage global ou caméra), chemin en lecture seule`,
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
        config.record === recording &&
        config.sourceOnDemand === !recording &&
        (!recording || config.recordDeleteAfter === body.recordDeleteAfter)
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
 * Déclare l'ancien chemin `cam-<id>-sub` en lecture seule, quand son dossier
 * existe encore. Sans enregistrement : il sert seulement à relire les segments
 * écrits avant le préfixe.
 * Un chemin déjà déclaré n'est jamais modifié : dans l'autre environnement, il
 * peut encore enregistrer.
 */
export async function ensureArchiveReadPath(cameraId, subRtspUrl) {
  const name = legacyArchiveStreamName(cameraId);
  if (!existsSync(archiveDirForName(name))) return { created: false, absent: true };
  try {
    const current = await fetch(`${MEDIAMTX_API}/v3/config/paths/get/${name}`, {
      headers: mtxHeaders(),
      signal: AbortSignal.timeout(2000),
    });
    if (current.ok) {
      const config = await current.json().catch(() => null);
      // Enregistrement encore actif, ou source tirée en continu : les deux
      // doivent être arrêtés. Sinon le chemin ne sert plus qu'à la relecture.
      const idle = config && !config.record && config.sourceOnDemand === true;
      if (idle) return { created: false, exists: true };
      // Le chemin enregistre encore : il doublerait le chemin préfixé. On le
      // repasse en lecture seule, sans toucher aux fichiers déjà écrits.
      // `sourceOnDemand` évite de tirer le flux de la caméra pour rien : la
      // relecture lit les fichiers, elle n'a pas besoin de la source.
      const patched = await fetch(`${MEDIAMTX_API}/v3/config/paths/patch/${name}`, {
        method: 'PATCH',
        headers: mtxHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ record: false, sourceOnDemand: true }),
      });
      if (!patched.ok) {
        logger.warn(`Archive ${name}: passage en lecture seule impossible (${patched.status})`);
        return { created: false, exists: true, patched: false };
      }
      logger.info(`📼 Archive ${name} repassée en lecture seule (plus de double enregistrement)`);
      return { created: false, exists: true, patched: true };
    }
    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/add/${name}`, {
      method: 'POST',
      headers: mtxHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        source: subRtspUrl,
        sourceOnDemand: true,
        record: false,
        recordPath: join(ARCHIVE_DIR, '%path', '%Y-%m-%d_%H-%M-%S-%f'),
      }),
    });
    if (!res.ok) {
      logger.warn(`Archive ${name}: lecture seule impossible (${res.status})`);
      return { created: false, status: res.status };
    }
    logger.info(`📼 Archive ${name} relue en lecture seule (ancien nom)`);
    return { created: true };
  } catch (error) {
    logger.warn(`Archive ${name}: MediaMTX injoignable (${error.message})`);
    return { created: false, error: error.message };
  }
}

/**
 * Retire le chemin d'enregistrement d'une caméra dans MediaMTX.
 * Sans cela, MediaMTX continue d'écrire dans le dossier supprimé et le recrée.
 */
export async function removeArchivePath(cameraId) {
  // L'ancien nom `cam-<id>-sub` n'est jamais retiré : il est commun à DEV et
  // PROD, et il sert à relire les segments écrits avant le préfixe.
  const name = archiveStreamName(cameraId);
  try {
    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/delete/${name}`, {
      method: 'DELETE',
      headers: mtxHeaders(),
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) return { removed: true };
    if (res.status === 404) return { removed: false };
    logger.warn(`Archive ${name}: retrait impossible (${res.status})`);
    return { removed: false, status: res.status };
  } catch (error) {
    logger.warn(`Archive ${name}: MediaMTX injoignable (${error.message})`);
    return { removed: false, error: error.message };
  }
}

/**
 * Supprime les segments archivés d'une caméra : le dossier préfixé.
 * L'ancien dossier `cam-<id>-sub` n'est supprimé que si aucun préfixe n'est
 * configuré. Sinon il est commun à DEV et PROD : il peut porter les
 * enregistrements de l'autre environnement, et reste sur le disque.
 */
export async function removeArchiveFiles(cameraId) {
  const prefix = getStreamPrefix();
  const legacyName = legacyArchiveStreamName(cameraId);
  const dirs = [];
  const kept = [];
  let failed = false;
  for (const name of readNames(cameraId)) {
    const dir = archiveDirForName(name);
    if (!existsSync(dir)) continue;
    if (name === legacyName && prefix) {
      kept.push(name);
      continue;
    }
    try {
      await rm(dir, { recursive: true, force: true });
      dirs.push(name);
    } catch (error) {
      failed = true;
      logger.warn(`Archive ${name}: suppression impossible (${error.message})`);
    }
  }
  if (kept.length) {
    logger.info(
      `📼 Archive ${kept.join(', ')} conservée : dossier partagé avec l'autre environnement`,
    );
  }
  if (!dirs.length) return { removed: false, absent: !failed && !kept.length, kept };
  return { removed: true, dirs, kept };
}

// Un segment MediaMTX porte le nom `%Y-%m-%d_%H-%M-%S-%f` (voir recordPath).
const SEGMENT_NAME_RE = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?\.[a-z0-9]+$/i;

/** Début d'un segment, d'après son nom ; null si le nom est inconnu. */
export function segmentStartFromName(name) {
  const match = SEGMENT_NAME_RE.exec(String(name || ''));
  if (!match) return null;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Purge les segments de l'ancien dossier `cam-<id>-sub` au-delà de la durée de
 * conservation.
 *
 * Ce chemin ne sert plus qu'à la relecture : `record` est faux, donc MediaMTX
 * n'y applique jamais `recordDeleteAfter`. Sans purge, les segments écrits
 * avant le préfixe resteraient sur le disque pour toujours.
 *
 * Seuls les fichiers dont le début dépasse la conservation sont supprimés. Un
 * fichier au nom inconnu est signalé (`skipped`), jamais effacé.
 *
 * Le dossier préfixé `archive/<prefix>cam-<id>-sub` suit le même sort quand cet
 * environnement n'enregistre plus (`VIDEO_ARCHIVE_ENABLED=false`) : MediaMTX
 * n'y applique plus `recordDeleteAfter`, donc personne d'autre ne le nettoie.
 * Quand l'enregistrement est actif, le dossier préfixé n'est pas touché :
 * MediaMTX s'en charge.
 */
export async function purgeLegacyArchiveSegments(
  cameraIds = [],
  { now = new Date(), retentionHours = ARCHIVE_RETENTION_HOURS } = {},
) {
  const cutoff = now.getTime() - retentionHours * 60 * 60 * 1000;
  const result = {
    retentionHours,
    scanned: 0,
    removed: [],
    kept: 0,
    skipped: [],
    failed: [],
    dirs: [],
  };
  // Un environnement qui n'enregistre plus ne peut plus compter sur MediaMTX :
  // son dossier préfixé est purgé comme l'ancien.
  const recording = archiveRecordingEnabled();
  for (const cameraId of new Set(cameraIds.map((id) => String(id)))) {
    const names = [legacyArchiveStreamName(cameraId)];
    if (!recording) names.push(archiveStreamName(cameraId));
    for (const name of names) {
      const dir = archiveDirForName(name);
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        // Dossier absent : cette caméra n'a jamais été archivée là.
        if (error.code === 'ENOENT') continue;
        result.failed.push({ file: name, error: error.message });
        continue;
      }
      result.dirs.push(name);
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const file = `${name}/${entry.name}`;
        result.scanned += 1;
        const start = segmentStartFromName(entry.name);
        if (!start) {
          // Nom inconnu : ce n'est pas un segment, un humain décide.
          result.skipped.push(file);
          continue;
        }
        if (start.getTime() >= cutoff) {
          result.kept += 1;
          continue;
        }
        try {
          await rm(join(dir, entry.name), { force: true });
          result.removed.push(file);
        } catch (error) {
          result.failed.push({ file, error: error.message });
          logger.warn(`Archive ${file}: suppression impossible (${error.message})`);
        }
      }
    }
  }
  // Toujours une trace : sans elle, un passage sans suppression est invisible.
  // Le nombre de dossiers lus montre d'un coup d'œil que le dossier préfixé est
  // couvert : il double quand l'environnement n'enregistre plus.
  logger.info(
    `📼 Ancienne archive: ${result.removed.length} segment(s) purgé(s), ` +
      `${result.kept} gardé(s), ${result.scanned} fichier(s) vu(s) dans ` +
      `${result.dirs.length} dossier(s), conservation ${retentionHours} h`,
  );
  if (result.skipped.length) {
    logger.warn(`📼 Ancienne archive: ${result.skipped.length} fichier(s) au nom inconnu gardé(s)`);
  }
  return result;
}

/** Segments archivés d'une caméra pour une date (heure locale du serveur). */
export async function listArchiveSegments(cameraId, date) {
  const start = new Date(`${date}T00:00:00`).toISOString();
  const end = new Date(`${date}T23:59:59.999`).toISOString();
  // Chemin déclaré qui répond, mais sans segment pour la date : la date existe,
  // elle est simplement vide. On garde ce cas si l'autre dossier n'a rien.
  let emptyMatch = null;
  for (const name of readNames(cameraId)) {
    try {
      const res = await fetch(
        `${PLAYBACK_URL}/list?path=${encodeURIComponent(name)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
        { headers: mtxHeaders(), signal: AbortSignal.timeout(5000) },
      );
      // MediaMTX répond 404 « no recording segments found » quand le chemin
      // existe mais sans segment dans la plage : la date est vide, pas absente.
      if (res.status === 404) {
        emptyMatch = emptyMatch || { name };
        continue;
      }
      if (!res.ok) continue;
      const list = await res.json();
      const segments = (Array.isArray(list) ? list : []).map((item) => ({
        start: item.start,
        duration: item.duration,
        url: item.url,
      }));
      // Le nom préfixé peut être vide : l'ancien dossier porte alors la date.
      if (segments.length) return { available: true, segments, streamName: name };
      // Premier chemin déclaré et vide : c'est lui qui porte la date.
      emptyMatch = emptyMatch || { name };
    } catch (e) {
      logger.warn(`Archive ${name}: liste indisponible (${e.message})`);
      return { available: false, segments: [] };
    }
  }
  if (emptyMatch) return { available: true, segments: [], streamName: emptyMatch.name };
  return { available: false, segments: [] };
}

/** Flux d'un segment archivé (fMP4 lisible directement par un navigateur). */
export async function openArchiveSegment(cameraId, start, duration) {
  let lastStatus = 0;
  for (const name of readNames(cameraId)) {
    const res = await fetch(
      `${PLAYBACK_URL}/get?path=${encodeURIComponent(name)}&start=${encodeURIComponent(start)}&duration=${encodeURIComponent(duration)}`,
      { headers: mtxHeaders(), signal: AbortSignal.timeout(15000) },
    );
    if (res.ok) return res;
    lastStatus = res.status;
  }
  throw new Error(`Archive: segment indisponible (${lastStatus})`);
}

/** Configurations des chemins du proxy, indexées par nom. */
async function fetchPathConfigs() {
  const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/list`, {
    headers: mtxHeaders(),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) {
    throw new Error(`liste des chemins indisponible (HTTP ${res.status})`);
  }
  const items = (await res.json()).items || [];
  return new Map(items.map((item) => [item.name, item]));
}

/**
 * Chemins d'enregistrement attendus qui ne sont pas opérationnels dans MediaMTX.
 *
 * Un chemin peut disparaître sans que l'API le sache : purge, suppression
 * manuelle, retour à une configuration antérieure. Il peut aussi rester en
 * place avec `record=false` : l'enregistrement s'arrête alors sans bruit, sans
 * que le chemin disparaisse. La surveillance compare la liste réelle du proxy
 * aux chemins attendus pour les caméras données.
 *
 * - `missing` : chemin absent de la liste du proxy.
 * - `notRecording` : chemin présent, mais `record` n'y est pas actif.
 * - `stale` : chemin déclaré en enregistrement, mais dont le dossier d'archive
 *   ne porte aucun octet récent (`newestAt`, `bytes`). Le proxy peut se
 *   tromper : source coupée, disque plein, réglage modifié à la main.
 *
 * Sans enregistrement local (`VIDEO_ARCHIVE_ENABLED=false`), il n'y a rien à
 * surveiller : la liste attendue est vide.
 *
 * @returns {Promise<{expected: string[], missing: string[], notRecording: string[], stale: Array<{name: string, bytes: number, newestAt: string|null}>}>}
 */
export async function missingArchivePaths(cameraIds = [], options = {}) {
  if (!archiveRecordingEnabled()) return { expected: [], missing: [], notRecording: [], stale: [] };
  const expected = cameraIds.map((id) => archiveStreamName(id));
  if (!expected.length) return { expected: [], missing: [], notRecording: [], stale: [] };

  const config = await fetchPathConfigs();
  const present = (name) => config.has(name);
  const missing = expected.filter((name) => !present(name));
  // Chemin encore là, mais l'enregistrement n'est plus actif.
  const notRecording = expected.filter((name) => present(name) && config.get(name).record !== true);
  // Chemin qui déclare enregistrer, mais sans fichier récent sur le disque.
  const stale = [];
  for (const name of expected) {
    if (missing.includes(name) || notRecording.includes(name)) continue;
    const files = await archiveFilesFor(name, options);
    if (!files.fresh) stale.push({ name, bytes: files.bytes, newestAt: files.newestAt });
  }
  return { expected, missing, notRecording, stale };
}

/**
 * État de l'archive : espace, chemins enregistrés, caméras suivies, et état de
 * la surveillance des chemins.
 *
 * `watch` reprend ce que la surveillance écrit dans les logs : chemins absents
 * et chemins présents sans enregistrement. Une seule lecture du proxy suffit.
 *
 * `state` par chemin : `ok`, `absent`, `sans_enregistrement`, `desactive`
 * (environnement qui n'enregistre pas) ou `inconnu` (proxy illisible).
 *
 * `ok` demande deux preuves : le proxy enregistre, et le dossier d'archive
 * porte des octets écrits récemment (`bytes`, `files`, `newestAt`, `fresh`).
 * Le proxy seul ne suffit pas : il peut déclarer `record` et n'écrire aucun
 * fichier, par exemple quand la source est coupée.
 */
export async function archiveStatus(cameras = [], options = {}) {
  const free = await freeSpaceGb();
  const enabled = archiveRecordingEnabled();
  const names = cameras.map((camera) => ({
    cameraId: camera.id,
    name: archiveStreamName(camera.id),
  }));

  let config = null;
  let error = null;
  try {
    config = await fetchPathConfigs();
  } catch (e) {
    error = e.message;
  }

  // Deux sources : la liste du proxy et le disque. Un chemin est compté
  // actif seulement quand les deux disent oui.
  const paths = await Promise.all(
    names.map(async ({ cameraId, name }) => {
      const files = await archiveFilesFor(name, options);
      if (!config) {
        return { cameraId, name, present: null, recording: null, state: 'inconnu', ...files };
      }
      if (!config.has(name)) {
        return { cameraId, name, present: false, recording: false, state: 'absent', ...files };
      }
      const recording = config.get(name).record === true;
      return {
        cameraId,
        name,
        present: true,
        recording,
        state: !enabled ? 'desactive' : recording && files.fresh ? 'ok' : 'sans_enregistrement',
        ...files,
      };
    }),
  );

  const missing = paths.filter((path) => path.state === 'absent').map((path) => path.name);
  const notRecording = paths
    .filter((path) => path.state === 'sans_enregistrement')
    .map((path) => path.name);

  return {
    dir: ARCHIVE_DIR,
    enabled,
    retentionHours: ARCHIVE_RETENTION_HOURS,
    minFreeGb: ARCHIVE_MIN_FREE_GB,
    freeGb: free === null ? null : Math.round(free),
    watch: {
      enabled,
      checkedAt: new Date().toISOString(),
      expected: names.length,
      active: paths.filter((path) => path.state === 'ok').length,
      missing,
      notRecording,
      error,
    },
    paths,
  };
}
