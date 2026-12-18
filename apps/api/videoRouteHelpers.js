// ═══════════════════════════════════════════════════════════════
// Module Vidéo — Helpers partagés des routes (purge des paths
// orphelins, limitation de débit, journal d'accès, projection caméra).
// Extraits de videoRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { describeNetworkError, purgeOrphanStreamPaths } from './videoProxyService.js';
import { surveillanceFlags } from './videoSurveillance.js';

// ── Purge des paths orphelins au démarrage du module ──
// Une caméra supprimée avant le correctif de nettoyage, ou une base restaurée,
// laisse des paths `cam-<id>` / `playback-<id>` sans caméra en face. On les
// retire une fois par processus, au premier chargement du module Vidéo
// (`GET /api/video/cameras`), sans bloquer la réponse.
let orphanPurgeLaunched = false;
function launchOrphanPathPurgeOnce() {
  if (orphanPurgeLaunched) return;
  orphanPurgeLaunched = true;
  let ids;
  try {
    ids = db
      .prepare('SELECT id FROM cameras')
      .all()
      .map((row) => row.id);
  } catch (error) {
    logger.warn(`Purge des paths orphelins: lecture des caméras impossible (${error.message})`);
    return;
  }
  purgeOrphanStreamPaths(ids)
    .then((result) => {
      if (result.removed.length) {
        logger.info(`📹 Paths orphelins retirés: ${result.removed.join(', ')}`);
      }
    })
    .catch((error) => {
      logger.warn(`Purge des paths orphelins impossible: ${error.message}`);
    });
}

// Rate limiting simple pour les flux vidéo
const streamRateMap = new Map();
// Image du direct : une même image demandée deux fois de suite vient du cache.
// Le cache est court et borné ; il évite un lancement de ffmpeg par vignette.
const LIVE_FRAME_CACHE_MS = 2000;
const LIVE_FRAME_CACHE_MAX = 32;
const liveFrameCache = new Map();
const STREAM_RATE_WINDOW = 60_000; // 1 min
const STREAM_RATE_MAX = 120; // max 120 requêtes/min par user (grid 16 + rotation)

// Purge auto des entrées périmées (toutes les 5 min).
// unref() : ne pas empêcher le processus (ex. `node --test`) de se terminer
// quand tous les tests sont finis.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of streamRateMap) {
    if (now - entry.windowStart > STREAM_RATE_WINDOW * 2) streamRateMap.delete(key);
  }
  for (const [key, entry] of streamStartMap) {
    if (now - entry.windowStart > STREAM_LOOP_WINDOW * 2) streamStartMap.delete(key);
  }
}, 300_000).unref();

function checkStreamRate(userId) {
  const now = Date.now();
  const key = `stream_${userId}`;
  const entry = streamRateMap.get(key);
  if (!entry || now - entry.windowStart > STREAM_RATE_WINDOW) {
    streamRateMap.set(key, { windowStart: now, count: 1 });
    return true;
  }
  entry.count++;
  return entry.count <= STREAM_RATE_MAX;
}

// Signal de boucle de reconnexion.
// Un écran sain ouvre un flux par caméra, puis le garde. Une boucle (négociation
// qui échoue, réseau instable, onglet qui se recharge) relance la même caméra
// sans arrêt. On compte les ouvertures réussies par utilisateur et par caméra,
// sur une minute, et on écrit un avertissement au-delà du seuil.
const streamStartMap = new Map();
const STREAM_LOOP_WINDOW = 60_000; // 1 min
const STREAM_LOOP_MAX = 8; // ouvertures du même flux par minute

function trackStreamStart(userId, cameraId, userName) {
  const now = Date.now();
  const key = `start_${userId}`;
  const entry = streamStartMap.get(key);
  if (!entry || now - entry.windowStart > STREAM_LOOP_WINDOW) {
    streamStartMap.set(key, {
      windowStart: now,
      cameras: new Map([[cameraId, 1]]),
      warned: new Set(),
    });
    return;
  }
  const count = (entry.cameras.get(cameraId) || 0) + 1;
  entry.cameras.set(cameraId, count);
  if (count > STREAM_LOOP_MAX && !entry.warned.has(cameraId)) {
    entry.warned.add(cameraId);
    logger.warn(
      `⚠️ Boucle de reconnexion vidéo : ${count} ouvertures du flux caméra ${cameraId} ` +
        `en moins d'une minute (utilisateur ${userName || userId}) — vérifiez l'écran et le réseau`,
    );
  }
}

// Nom affiché pour le journal vidéo. Le jeton JWT peut ne pas porter `name`
// (ancien jeton, compte migré) : on le relit alors en base, puis on retombe
// sur l'adresse email. Sans cela, `user_name` restait vide dans
// `video_access_logs` alors que `user_id` était bien connu.
function resolveUserName(userId, userName) {
  if (userName) return userName;
  if (!userId) return null;
  try {
    const row = db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId);
    return row?.name || row?.email || null;
  } catch {
    return null;
  }
}

// Helper log d'accès vidéo
function logVideoAccess(
  userId,
  userName,
  cameraId,
  cameraName,
  action,
  ipAddress,
  details = null,
  extras = {},
) {
  try {
    const {
      userAgent = null,
      requestId = null,
      resourceUri = null,
      responseStatus = null,
    } = extras;
    db.prepare(
      `INSERT INTO video_access_logs (
        user_id, user_name, camera_id, camera_name, action, ip_address, details,
        user_agent, request_id, resource_uri, response_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      resolveUserName(userId, userName),
      cameraId,
      cameraName,
      action,
      ipAddress,
      details,
      userAgent,
      requestId,
      resourceUri,
      responseStatus,
    );
  } catch (e) {
    logger.warn('Log vidéo:', e.message);
  }
}

// [T-P0-17] Masque les credentials dans une URI RTSP avant persistance/log.
// `rtsp://user:pass@host:port/path` -> `rtsp://***@host:port/path`.
// Voir docs/02-Securite/VIDEO_HARDENING.md §5.
export function maskRtspUri(uri) {
  if (!uri || typeof uri !== 'string') return null;
  // Match `scheme://user:pass@` ou `scheme://user@`
  return uri.replace(/^(rtsp|rtsps|http|https):\/\/[^@/]+@/i, (_m, scheme) => `${scheme}://***@`);
}

// Réponse commune quand la source RTSP est injoignable (probe TCP en échec).
export function sendWhepSourceUnreachable(res, routeLabel, target, probe) {
  const message = `Source RTSP injoignable (${target.host}:${target.port}) — ${describeNetworkError(probe.errorCode)}`;
  logger.warn(`${routeLabel}: SOURCE_UNREACHABLE ${message}`);
  return res.status(502).json({
    success: false,
    code: 'SOURCE_UNREACHABLE',
    error: message,
    detail: {
      host: target.host,
      port: target.port,
      errorCode: probe.errorCode,
      timeoutMs: probe.timeoutMs ?? null,
    },
  });
}

// [CONFIG CAMÉRA] Projection sûre vers le client : jamais de mot de passe
// chiffré ni d'URL RTSP contenant des identifiants. Les drapeaux permettent au
// formulaire d'afficher « déjà défini » sans exposer le secret.
export function toClientCamera(camera) {
  if (!camera) return camera;
  const { password_encrypted: passwordEncrypted, rtsp_url: rtspUrl, ...rest } = camera;
  return {
    ...rest,
    has_password: !!passwordEncrypted,
    has_custom_rtsp_url: !!rtspUrl,
    // Les quatre interrupteurs de surveillance, en booleens lisibles.
    ...surveillanceFlags(camera),
  };
}

// Le formulaire ne reçoit pas l'URL complète (elle peut contenir des
// identifiants) et peut envoyer des champs vides. Une valeur vide conserve la
// configuration existante au lieu de l'effacer involontairement.
export function resolveCameraUpdate(existing, input = {}) {
  const keepExisting = (value, current) =>
    value === undefined || value === null || value === '' ? current : value;
  return {
    rtsp_url: keepExisting(input.rtsp_url, existing.rtsp_url),
    username: keepExisting(input.username, existing.username),
  };
}

export {
  checkStreamRate,
  launchOrphanPathPurgeOnce,
  LIVE_FRAME_CACHE_MAX,
  LIVE_FRAME_CACHE_MS,
  liveFrameCache,
  logVideoAccess,
  resolveUserName,
  trackStreamStart,
};
