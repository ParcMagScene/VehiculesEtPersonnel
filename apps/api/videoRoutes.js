// ═══════════════════════════════════════════════════════════════
// MODULE SURVEILLANCE VIDÉO — eM@g
// Routes REST : cameras CRUD, WebRTC, PTZ, snapshots, logs
// ═══════════════════════════════════════════════════════════════

import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { verifyTvToken } from './middleware/tvAuth.js';
import { ensureCameraPlanColumns, ensurePlatesTable } from './migrations/video-v1.js';
import { validate } from './schemas/imports.js';
import {
  cameraCreateSchema,
  cameraPasswordSchema,
  cameraTestSchema,
  cameraUpdateSchema,
  plateCreateSchema,
  playbackSchema,
  presetCreateSchema,
  presetUpdateSchema,
  ptzSchema,
  whepSchema,
  zonesUpdateSchema,
} from './schemas/video.js';
import {
  analyzeSegment,
  captureLiveFrame,
  cropImage,
  detectImage,
  DETECTION_RETENTION_DAYS,
  DETECTIONS_DIR,
  exportClip,
  purgeDetectionFiles,
  removeDetectionFiles,
  writeThumbnail,
} from './videoAiService.js';
import {
  archiveDirForName,
  archiveStatus,
  archiveStreamName,
  ensureArchivePath,
  legacyArchiveStreamName,
  listArchiveSegments,
  openArchiveSegment,
  removeArchiveFiles,
  removeArchivePath,
} from './videoArchiveService.js';
import { detectionBox, detectionTime, isInZones, segmentName } from './videoDetections.js';
import { cleanCameraIds, liveWatcherEnabled, liveWatchMax } from './videoLiveEvents.js';
import { readWatchList, saveWatchList } from './videoLiveSettings.js';
import {
  applyWatchList,
  LIVE_CLIP_DIR,
  refreshCameraWatch,
  startLiveWatcher,
  watchedCameraIds,
} from './videoLiveWatcher.js';
import { countBlockedPlateAlerts, ensurePlateAlertBlocksTable } from './videoPlateAlertBlocks.js';
import {
  ALERT_WINDOW_KINDS,
  defaultAlertWindows,
  readAlertWindows,
  saveAlertWindows,
} from './videoPlateAlertWindows.js';
import {
  ackAllPlateAlerts,
  ackPlateAlert,
  attachVehicle,
  cleanLabel,
  countPlateAlerts,
  ensurePlateAlertsTable,
  ensurePlateMarksTable,
  getPlateMark,
  listPlateAlerts,
  parkIndex,
  setPlateMark,
} from './videoPlateMarks.js';
import { modelsInstalled } from './videoPlateModels.js';
import { readPlates } from './videoPlateReader.js';
import {
  previewPlatePurge,
  purgePlateData,
  readNextPlatePurgeAt,
  readPlateRetentionDays,
  savePlateRetentionDays,
  setNextPlatePurgeAt,
} from './videoPlateRetention.js';
import { formatPlate, normalizePlate, recordPlate } from './videoPlates.js';
import { readUnknownRules, saveUnknownRules } from './videoPlateUnknownRules.js';
import {
  buildPlaybackRtspUrl,
  buildRtspUrl,
  decryptPassword,
  describeNetworkError,
  encryptPassword,
  ensureMainStreamPath,
  extractDahuaChannel,
  extractPasswordFromRtspUrl,
  fetchSnapshot,
  generateSessionToken,
  getProxyStatus,
  getRtspTarget,
  getSession,
  probeRtspEndpoint,
  proxyRtspUrl,
  purgeOrphanStreamPaths,
  registerPlaybackInProxy,
  registerStreamInProxy,
  removeSession,
  removeStreamFromProxy,
  searchNvrRecordings,
  sendPTZCommand,
  storeSession,
  streamNameFor,
  VideoProxyError,
  whepDelete,
  whepExchange,
  whepPlaybackExchange,
} from './videoProxyService.js';
import { cameraNotifies, surveillanceFlags, surveillancePatch } from './videoSurveillance.js';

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

export function setupVideoRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { analyze = analyzeSegment } = {},
) {
  // Les colonnes de position sur le plan doivent exister, meme sur une base
  // creee sans migration (tests). L appel est idempotent.
  ensureCameraPlanColumns(db);
  // Tables des plaques lues (étape 4) : idempotent, utile sans migration.
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  ensurePlateAlertsTable(db);
  ensurePlateAlertBlocksTable(db);

  // Surveillance du direct : ne démarre que si VIDEO_AI_LIVE=1.
  startLiveWatcher();

  // ═══ Garde d'accès ═══
  // Le module est réservé aux administrateurs dans l'interface : toutes les
  // routes utilisateur portent `requireAdmin`, y compris le cycle de vie du
  // flux (`cameras/:id/whep`, `sessions/:token/close`), les captures et les
  // presets. La variante TV (`tv/...`) s'authentifie par jeton d'écran.
  // `requireNotReadOnly` reste utilisé par l'édition d'une caméra.

  // ════════════════════════════════════════
  // CAMERAS CRUD
  // ════════════════════════════════════════

  // GET /api/video/cameras — Liste toutes les caméras
  app.get('/api/video/cameras', authenticateToken, requireAdmin, (_req, res) => {
    launchOrphanPathPurgeOnce();
    try {
      const cameras = db
        .prepare(
          `
        SELECT id, name, brand, model, ip, rtsp_url, rtsp_port, http_port,
               username, password_encrypted, ptz_supported, location, affaire_id,
               zone, enabled, stream_profile, channel, status, sort_order, notes,
               plan_floor, plan_x, plan_y, plan_angle,
               last_seen, created_at, updated_at
        FROM cameras ORDER BY sort_order, name
      `,
        )
        .all();
      // `toClientCamera` retire le secret et l'URL complète, mais conserve
      // l'identifiant et les drapeaux nécessaires à la fiche de configuration.
      const result = cameras.map((c) => ({
        ...toClientCamera(c),
        supports_playback: !!extractDahuaChannel(c),
      }));
      res.json(result);
    } catch (error) {
      logger.error('GET /api/video/cameras:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/cameras/:id — fiche de configuration (admin uniquement)
  app.get('/api/video/cameras/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      const camera = db
        .prepare(
          `
        SELECT id, name, brand, model, ip, rtsp_url, rtsp_port, http_port,
               username, password_encrypted, ptz_supported, location, affaire_id,
               zone, enabled, stream_profile, snapshot_path, channel, status,
               sort_order, notes, plan_floor, plan_x, plan_y, plan_angle,
               last_seen, created_at, updated_at
        FROM cameras WHERE id = ?
      `,
        )
        .get(id);
      if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });
      res.json(toClientCamera(camera));
    } catch (error) {
      logger.error('GET /api/video/cameras/:id:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/cameras — Créer une caméra
  app.post(
    '/api/video/cameras',
    authenticateToken,
    requireAdmin,
    validate(cameraCreateSchema),
    (req, res) => {
      try {
        const {
          name,
          brand,
          model,
          ip,
          rtsp_url,
          rtsp_port,
          http_port,
          username,
          password,
          ptz_supported,
          location,
          affaire_id,
          zone,
          enabled,
          stream_profile,
          snapshot_path,
          notes,
          channel,
          plan_floor,
          plan_x,
          plan_y,
          plan_angle,
        } = req.body;

        if (!name || !ip)
          return res.status(400).json({ success: false, error: 'name et ip sont requis' });

        // Validation IP basique
        if (!/^[\d.]+$/.test(ip) && !/^[a-zA-Z0-9.-]+$/.test(ip)) {
          return res.status(400).json({ success: false, error: 'Adresse IP invalide' });
        }

        const passwordEncrypted = password ? encryptPassword(password) : null;
        // Interrupteurs envoyes a la creation ; sans valeur, tout reste actif.
        const flags = surveillancePatch(req.body);

        const result = db
          .prepare(
            `
        INSERT INTO cameras (name, brand, model, ip, rtsp_url, rtsp_port, http_port,
          username, password_encrypted, ptz_supported, location, affaire_id, zone,
          enabled, stream_profile, snapshot_path, notes, channel,
          plan_floor, plan_x, plan_y, plan_angle,
          record_enabled, person_detect_enabled, plate_detect_enabled, alert_notify_enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?)
      `,
          )
          .run(
            name,
            brand || 'generic',
            model || null,
            ip,
            rtsp_url || null,
            rtsp_port || 554,
            http_port || 80,
            username || 'admin',
            passwordEncrypted,
            ptz_supported ? 1 : 0,
            location || null,
            affaire_id || null,
            zone || null,
            enabled !== false ? 1 : 0,
            stream_profile || 'main',
            snapshot_path || null,
            notes || null,
            channel || 1,
            plan_floor || 'RDC',
            plan_x ?? null,
            plan_y ?? null,
            plan_angle ?? 0,
            flags.record_enabled ?? 1,
            flags.person_detect_enabled ?? 1,
            flags.plate_detect_enabled ?? 1,
            flags.alert_notify_enabled ?? 1,
          );

        const camera = db.prepare('SELECT * FROM cameras WHERE id = ?').get(result.lastInsertRowid);
        // Enregistrer dans le proxy si activée
        if (camera.enabled) {
          const pwd = password || '';
          const rtsp = buildRtspUrl(camera, pwd);
          registerStreamInProxy(camera.id, rtsp).catch(() => {});
        }

        logger.info(`📹 Caméra créée: ${name} (${ip})`);
        res.status(201).json(toClientCamera(camera));
      } catch (error) {
        logger.error('POST /api/video/cameras:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/video/cameras/password — Mot de passe commun à toutes les caméras
  // Le compte du NVR est le même pour toutes les caméras. Sans ce mot de passe,
  // le NVR refuse les accès HTTP (captures, PTZ, relecture) et le compte finit
  // par se verrouiller.
  app.post(
    '/api/video/cameras/password',
    authenticateToken,
    requireAdmin,
    validate(cameraPasswordSchema),
    (req, res) => {
      try {
        const { password } = req.body;
        const passwordEncrypted = encryptPassword(password);
        const result = db
          .prepare(`UPDATE cameras SET password_encrypted = ?, updated_at = datetime('now')`)
          .run(passwordEncrypted);

        // Les flux RTSP portent le mot de passe : on les réenregistre.
        const cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
        for (const camera of cameras) {
          try {
            const rtsp = buildRtspUrl(camera, password);
            registerStreamInProxy(camera.id, rtsp).catch(() => {});
          } catch (e) {
            logger.warn(`Mot de passe commun: flux ${camera.name} non mis à jour (${e.message})`);
          }
        }

        logger.info(`📹 Mot de passe commun appliqué à ${result.changes} caméra(s)`);
        res.json({ success: true, updated: result.changes });
      } catch (error) {
        logger.error('POST /api/video/cameras/password:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ════════════════════════════════════════
  // SURVEILLANCE — réglages par caméra
  // ════════════════════════════════════════
  // Un seul appel donne tout ce que l'écran de réglages affiche : les caméras
  // avec leurs quatre interrupteurs, puis les règles d'alerte en cours.

  // GET /api/video/surveillance
  app.get('/api/video/surveillance', authenticateToken, requireAdmin, (_req, res) => {
    try {
      const cameras = db
        .prepare('SELECT * FROM cameras ORDER BY sort_order, id')
        .all()
        .map((camera) => ({
          id: camera.id,
          name: camera.name,
          enabled: Boolean(camera.enabled),
          status: camera.status,
          ...surveillanceFlags(camera),
        }));
      res.json({
        success: true,
        cameras,
        watcher: { enabled: liveWatcherEnabled(), limit: liveWatchMax() },
        alerts: {
          plateRetentionDays: readPlateRetentionDays(db),
          nextPurgeAt: readNextPlatePurgeAt(),
          unknownRules: readUnknownRules(db),
          watchWindows: readAlertWindows(db, 'watch'),
          unknownWindows: readAlertWindows(db, 'unknown'),
        },
      });
    } catch (error) {
      logger.error('GET /api/video/surveillance:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/video/cameras/:id/surveillance — un ou plusieurs interrupteurs.
  // Applique tout de suite : l'archive et la surveillance suivent sans
  // redemarrer le serveur.
  app.put(
    '/api/video/cameras/:id/surveillance',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    async (req, res) => {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

      const patch = surveillancePatch(req.body);
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ success: false, error: 'Aucun réglage reconnu' });
      }
      try {
        const columns = Object.keys(patch);
        db.prepare(
          `UPDATE cameras SET ${columns.map((column) => `${column} = ?`).join(', ')},
           updated_at = datetime('now') WHERE id = ?`,
        ).run(...columns.map((column) => patch[column]), id);

        const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);

        // Enregistrement : le chemin MediaMTX suit le réglage tout de suite.
        if (patch.record_enabled !== undefined) {
          try {
            const pwd =
              decryptPassword(updated.password_encrypted) ||
              extractPasswordFromRtspUrl(updated) ||
              '';
            const subUrl = buildRtspUrl({ ...updated, stream_profile: 'sub' }, pwd);
            await ensureArchivePath(updated, subUrl);
          } catch (error) {
            logger.warn(`Surveillance ${updated.name}: archive non mise à jour (${error.message})`);
          }
        }

        // Détections : la liste analysée est recalculée, sans redémarrage.
        if (patch.person_detect_enabled !== undefined || patch.plate_detect_enabled !== undefined) {
          const ids = refreshCameraWatch(updated.id);
          logger.info(
            `Surveillance ${updated.name}: caméras analysées ${ids.map((camera) => camera.id).join(',') || 'aucune'}`,
          );
        }

        logger.info(`🎛️ Surveillance caméra ${updated.name} (id=${id}) mise à jour`);
        res.json({ success: true, camera: toClientCamera(updated) });
      } catch (error) {
        logger.error('PUT /api/video/cameras/:id/surveillance:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/video/cameras/:id — Modifier une caméra
  app.put(
    '/api/video/cameras/:id',
    authenticateToken,
    requireAdmin,
    validate(cameraUpdateSchema),
    (req, res) => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });

        const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
        if (!existing) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

        const {
          name,
          brand,
          model,
          ip,
          rtsp_url,
          rtsp_port,
          http_port,
          username,
          password,
          ptz_supported,
          location,
          affaire_id,
          zone,
          enabled,
          stream_profile,
          snapshot_path,
          notes,
          sort_order,
          channel,
          plan_floor,
          plan_x,
          plan_y,
          plan_angle,
        } = req.body;

        // Chiffrer le nouveau mot de passe seulement s'il est fourni.
        // Une chaîne vide signifie « conserver le secret existant ».
        let passwordEncrypted = existing.password_encrypted;
        if (password !== undefined && password !== null && password !== '') {
          passwordEncrypted = encryptPassword(password);
        }

        const resolved = resolveCameraUpdate(existing, { rtsp_url, username });
        const flags = surveillancePatch(req.body);

        db.prepare(
          `
        UPDATE cameras SET
          name = ?, brand = ?, model = ?, ip = ?, rtsp_url = ?, rtsp_port = ?,
          http_port = ?, username = ?, password_encrypted = ?, ptz_supported = ?,
          location = ?, affaire_id = ?, zone = ?, enabled = ?, stream_profile = ?,
          snapshot_path = ?, notes = ?, sort_order = ?, channel = ?,
          plan_floor = ?, plan_x = ?, plan_y = ?, plan_angle = ?,
          record_enabled = ?, person_detect_enabled = ?, plate_detect_enabled = ?,
          alert_notify_enabled = ?, updated_at = datetime('now')
        WHERE id = ?
      `,
        ).run(
          name ?? existing.name,
          brand ?? existing.brand,
          model ?? existing.model,
          ip ?? existing.ip,
          resolved.rtsp_url,
          rtsp_port ?? existing.rtsp_port,
          http_port ?? existing.http_port,
          resolved.username,
          passwordEncrypted,
          ptz_supported !== undefined ? (ptz_supported ? 1 : 0) : existing.ptz_supported,
          location ?? existing.location,
          affaire_id ?? existing.affaire_id,
          zone ?? existing.zone,
          enabled !== undefined ? (enabled ? 1 : 0) : existing.enabled,
          stream_profile ?? existing.stream_profile,
          snapshot_path ?? existing.snapshot_path,
          notes ?? existing.notes,
          sort_order ?? existing.sort_order,
          channel ?? existing.channel ?? 1,
          plan_floor ?? existing.plan_floor ?? 'RDC',
          plan_x ?? existing.plan_x ?? null,
          plan_y ?? existing.plan_y ?? null,
          plan_angle ?? existing.plan_angle ?? 0,
          flags.record_enabled ?? existing.record_enabled ?? 1,
          flags.person_detect_enabled ?? existing.person_detect_enabled ?? 1,
          flags.plate_detect_enabled ?? existing.plate_detect_enabled ?? 1,
          flags.alert_notify_enabled ?? existing.alert_notify_enabled ?? 1,
          id,
        );

        // Re-enregistrer dans le proxy
        const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
        if (updated.enabled) {
          const pwd =
            password ||
            decryptPassword(passwordEncrypted) ||
            extractPasswordFromRtspUrl(updated) ||
            '';
          const rtsp = buildRtspUrl(updated, pwd);
          registerStreamInProxy(id, rtsp).catch(() => {});
        }

        // Cette route écrit aussi les quatre interrupteurs : la surveillance
        // suit le changement, sans redémarrage du serveur.
        if (Object.keys(flags).length > 0) {
          refreshCameraWatch(id);
        }

        logger.info(`📹 Caméra modifiée: ${updated.name} (id=${id})`);
        res.json(toClientCamera(updated));
      } catch (error) {
        logger.error('PUT /api/video/cameras/:id:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/video/cameras/:id
  app.delete('/api/video/cameras/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });

      const camera = db.prepare('SELECT name FROM cameras WHERE id = ?').get(id);
      if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

      // Zones et détections dépendent de la caméra : sans ces lignes elles
      // resteraient en base, orphelines et jamais relues.
      db.transaction(() => {
        db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(id);
        db.prepare('DELETE FROM video_detections WHERE camera_id = ?').run(id);
        db.prepare('DELETE FROM cameras WHERE id = ?').run(id);
      })();

      // Nettoyer le proxy : sinon le path `cam-<id>` continue de vivre dans MediaMTX.
      const proxyCleanup = await removeStreamFromProxy(id);

      // Le chemin d'enregistrement `cam-<id>-sub` vit à part du flux direct :
      // `removeStreamFromProxy` ne le retire pas. Sans ce retrait, MediaMTX
      // recrée le dossier qu'on supprime juste après.
      const archivePath = await removeArchivePath(id);

      // Les fichiers restent sur le disque sinon : vignettes des détections et
      // segments archivés. On les retire après les paths, pour que MediaMTX ne
      // les récrée pas.
      const [thumbnails, archive] = await Promise.all([
        removeDetectionFiles(id),
        removeArchiveFiles(id),
      ]);

      logger.info(
        `📹 Caméra supprimée: ${camera.name} (id=${id}) — ${thumbnails.removed} vignette(s) retirée(s), archive ${archive.removed ? 'retirée' : 'conservée'}`,
      );
      res.json({
        success: true,
        proxyCleanup,
        files: {
          thumbnails: thumbnails.removed,
          archive: archive.removed,
          // Dossier commun à DEV et PROD : gardé, jamais effacé.
          archiveKept: archive.kept,
          archivePath: archivePath.removed,
        },
      });
    } catch (error) {
      logger.error('DELETE /api/video/cameras/:id:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ════════════════════════════════════════
  // WEBRTC SESSIONS (WHEP proxy)
  // ════════════════════════════════════════

  // POST /api/video/cameras/:id/whep — Négociation WHEP complète (offre client → réponse serveur)
  app.post(
    '/api/video/cameras/:id/whep',
    authenticateToken,
    requireAdmin,
    validate(whepSchema),
    (req, res) => {
      (async () => {
        try {
          const id = parseInt(req.params.id, 10);
          if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
          if (!checkStreamRate(req.user.id))
            return res.status(429).json({ success: false, error: 'Trop de requêtes vidéo' });

          const { sdp: clientOffer } = req.body;
          if (!clientOffer)
            return res.status(400).json({ success: false, error: 'SDP offer requis' });

          const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
          if (!camera)
            return res
              .status(404)
              .json({ success: false, error: 'Caméra introuvable ou désactivée' });

          const pwd = decryptPassword(camera.password_encrypted) || '';
          const rtspUrl = buildRtspUrl(camera, pwd);

          // Sonde TCP rapide : distinguer « caméra injoignable » d'un proxy arrêté
          // avant de lancer une négociation WHEP qui attendrait plusieurs secondes.
          const target = getRtspTarget(camera);
          const probe = await probeRtspEndpoint(target.host, target.port);
          if (!probe.reachable) {
            const message = `Source RTSP injoignable (${target.host}:${target.port}) — ${describeNetworkError(probe.errorCode)}`;
            logger.warn(`POST /api/video/cameras/${id}/whep: SOURCE_UNREACHABLE ${message}`);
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

          // S'assurer que le stream est enregistré dans MediaMTX
          await registerStreamInProxy(id, rtspUrl);

          // Négociation WHEP : envoyer l'offre client, recevoir la réponse
          const result = await whepExchange(id, clientOffer);

          trackStreamStart(req.user.id, id, resolveUserName(req.user.id, req.user.name));

          // Créer la session
          const token = generateSessionToken();
          storeSession(token, { cameraId: id, userId: req.user.id, location: result.location });

          db.prepare(
            `INSERT INTO video_sessions (camera_id, user_id, session_token, status)
          VALUES (?, ?, ?, 'active')`,
          ).run(id, req.user.id, token);

          // Mettre à jour le statut de la caméra
          db.prepare(
            `UPDATE cameras SET status = 'online', last_seen = datetime('now') WHERE id = ?`,
          ).run(id);

          logVideoAccess(
            req.user.id,
            req.user.name,
            id,
            camera.name,
            'start_stream',
            req.ip,
            null,
            {
              userAgent: req.get('user-agent') || null,
              resourceUri: maskRtspUri(rtspUrl),
              responseStatus: 200,
            },
          );

          res.json({ answerSdp: result.answerSdp, sessionToken: token });
        } catch (error) {
          if (error instanceof VideoProxyError) {
            logger.warn(
              `POST /api/video/cameras/${req.params.id}/whep: ${error.code} — ${error.message}`,
            );
            return res.status(error.status).json({
              success: false,
              code: error.code,
              error: error.message,
              detail: error.detail,
            });
          }
          logger.error('POST whep:', error);
          res.status(500).json({ success: false, error: 'Erreur serveur' });
        }
      })();
    },
  );

  // POST /api/video/sessions/:token/close — Fermer une session
  app.post('/api/video/sessions/:token/close', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { token } = req.params;
      const session = getSession(token);
      if (session) {
        // [AUDIT FIX V3] Libérer le stream WHEP dans MediaMTX
        if (session.location) whepDelete(session.location);
        removeSession(token);
        db.prepare(
          `UPDATE video_sessions SET status = 'closed', ended_at = datetime('now') WHERE session_token = ?`,
        ).run(token);
        logVideoAccess(req.user.id, req.user.name, session.cameraId, null, 'stop_stream', req.ip);
      }
      res.json({ success: true });
    } catch (error) {
      logger.error('POST session/close:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ════════════════════════════════════════
  // PTZ
  // ════════════════════════════════════════

  // POST /api/video/cameras/:id/ptz — Commande PTZ
  // [AUDIT FIX H4] PTZ = opération sensible → requireAdmin
  app.post(
    '/api/video/cameras/:id/ptz',
    authenticateToken,
    requireAdmin,
    validate(ptzSchema),
    (req, res) => {
      (async () => {
        try {
          const id = parseInt(req.params.id, 10);
          if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });

          const { command, speed } = req.body;
          const validCommands = ['left', 'right', 'up', 'down', 'zoomin', 'zoomout', 'stop'];
          if (!validCommands.includes(command))
            return res.status(400).json({ success: false, error: 'Commande PTZ invalide' });

          const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
          if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });
          if (!camera.ptz_supported)
            return res
              .status(400)
              .json({ success: false, error: 'Cette caméra ne supporte pas le PTZ' });

          const pwd = decryptPassword(camera.password_encrypted) || '';
          const ok = await sendPTZCommand(camera, pwd, command, speed || 1);

          logVideoAccess(req.user.id, req.user.name, id, camera.name, 'ptz', req.ip, command);

          res.json({ success: ok });
        } catch (error) {
          logger.error('POST ptz:', error);
          res.status(500).json({ success: false, error: 'Erreur serveur' });
        }
      })();
    },
  );

  // ════════════════════════════════════════
  // SNAPSHOT
  // ════════════════════════════════════════

  // GET /api/video/cameras/:id/snapshot — Capture instantanée
  app.get('/api/video/cameras/:id/snapshot', authenticateToken, requireAdmin, (req, res) => {
    (async () => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
        if (!checkStreamRate(req.user.id))
          return res.status(429).json({ success: false, error: 'Trop de requêtes' });

        const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
        if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

        // Meme chaine que les autres appels : un mot de passe peut vivre
        // seulement dans l URL RTSP enregistree.
        const pwd =
          decryptPassword(camera.password_encrypted) || extractPasswordFromRtspUrl(camera) || '';
        const snapshot = await fetchSnapshot(camera, pwd);

        if (!snapshot)
          return res
            .status(502)
            .json({ success: false, error: 'Impossible de capturer le snapshot' });

        logVideoAccess(req.user.id, req.user.name, id, camera.name, 'snapshot', req.ip);

        res.set('Content-Type', snapshot.contentType);
        res.set('Cache-Control', 'no-cache');
        res.send(snapshot.buffer);
      } catch (error) {
        logger.error('GET snapshot:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    })();
  });

  // GET /api/video/cameras/:id/frame — Image 1080p du flux principal
  // L'enregistrement ne fait que 352 x 288 : cette image sert de preuve
  // lisible, pour un constat ou pour lire une plaque.
  app.get('/api/video/cameras/:id/frame', authenticateToken, requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    if (!checkStreamRate(req.user.id)) {
      return res.status(429).json({ success: false, error: 'Trop de requêtes' });
    }
    const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
    if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

    const send = (buffer) => {
      res.set('Content-Type', 'image/jpeg');
      res.set('Cache-Control', 'no-store');
      res.send(buffer);
    };

    const cached = liveFrameCache.get(id);
    if (cached && Date.now() - cached.at < LIVE_FRAME_CACHE_MS) return send(cached.buffer);

    try {
      await ensureMainStreamPath(camera);
      const image = await captureLiveFrame(proxyRtspUrl(streamNameFor(id, 'cam')));
      liveFrameCache.set(id, { buffer: image, at: Date.now() });
      while (liveFrameCache.size > LIVE_FRAME_CACHE_MAX) {
        liveFrameCache.delete(liveFrameCache.keys().next().value);
      }
      logVideoAccess(req.user.id, req.user.name, id, camera.name, 'frame', req.ip);
      send(image);
    } catch (error) {
      logger.warn(`GET /api/video/cameras/${id}/frame: ${error.message}`);
      res.status(502).json({ success: false, error: 'Flux principal indisponible' });
    }
  });

  // ── Événements du direct (détection automatique) ──

  // GET /api/video/live-events — personnes vues sur le direct
  app.get('/api/video/live-events', authenticateToken, requireAdmin, (req, res) => {
    try {
      const date = String(req.query.date || '').trim();
      const cameraId = Number.parseInt(req.query.cameraId, 10);
      const cameraFilter = Number.isInteger(cameraId) ? cameraId : null;
      const rows = db
        .prepare(
          `SELECT e.id, e.camera_id, e.detected_at, e.score, e.bbox, e.still, e.clip,
                  c.name AS camera_name
           FROM video_live_events e
           LEFT JOIN cameras c ON c.id = e.camera_id
           WHERE (? = '' OR date(e.detected_at, 'localtime') = ?)
             AND (? IS NULL OR e.camera_id = ?)
           ORDER BY e.detected_at DESC
           LIMIT 200`,
        )
        .all(date, date, cameraFilter, cameraFilter);
      res.json({
        success: true,
        events: rows.map((row) => ({
          id: row.id,
          cameraId: row.camera_id,
          cameraName: row.camera_name,
          detectedAt: row.detected_at,
          score: row.score,
          bbox: row.bbox ? JSON.parse(row.bbox) : null,
          still: Boolean(row.still),
          clip: Boolean(row.clip),
        })),
      });
    } catch (error) {
      logger.error('GET /api/video/live-events:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/live-events/:id/still — image fixe 1080p de l'événement
  app.get('/api/video/live-events/:id/still', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    const row = db.prepare('SELECT still FROM video_live_events WHERE id = ?').get(id);
    if (!row || !row.still) {
      return res.status(404).json({ success: false, error: 'Image absente' });
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(join(LIVE_CLIP_DIR, row.still), (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: 'Fichier absent' });
      }
    });
  });

  // GET /api/video/live-events/:id/clip — extrait 1080p de l'événement
  app.get('/api/video/live-events/:id/clip', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    const row = db.prepare('SELECT clip FROM video_live_events WHERE id = ?').get(id);
    if (!row || !row.clip) {
      return res.status(404).json({ success: false, error: 'Extrait absent' });
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(join(LIVE_CLIP_DIR, row.clip), (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: 'Fichier absent' });
      }
    });
  });

  // GET /api/video/live-watch — caméras surveillées par l'IA, et choix possible
  app.get('/api/video/live-watch', authenticateToken, requireAdmin, (req, res) => {
    const limit = liveWatchMax();
    try {
      const cameras = db
        .prepare('SELECT id, name FROM cameras WHERE enabled = 1 ORDER BY sort_order, id')
        .all();
      const watching = watchedCameraIds();
      const stored = readWatchList(db, limit);
      res.json({
        success: true,
        enabled: liveWatcherEnabled(),
        limit: limit,
        cameraIds: watching,
        stored: stored,
        cameras: cameras.map((camera) => ({
          id: camera.id,
          name: camera.name,
          watched: watching.includes(camera.id),
        })),
      });
    } catch (error) {
      logger.error('GET /api/video/live-watch:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/video/live-watch — change les caméras surveillées, sans redémarrage
  app.put('/api/video/live-watch', authenticateToken, requireAdmin, (req, res) => {
    const limit = liveWatchMax();
    const body = req.body || {};
    const ids = cleanCameraIds(body.cameraIds ?? body.camera_ids);
    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Choisissez au moins une caméra' });
    }
    if (ids.length > limit) {
      return res.status(400).json({ success: false, error: `${limit} caméras au maximum` });
    }
    try {
      const known = db
        .prepare(
          `SELECT id FROM cameras WHERE enabled = 1 AND id IN (${ids.map(() => '?').join(',')})`,
        )
        .all(...ids)
        .map((row) => row.id);
      const unknown = ids.filter((id) => !known.includes(id));
      if (unknown.length > 0) {
        return res
          .status(400)
          .json({ success: false, error: `Caméra inactive ou inconnue: ${unknown.join(', ')}` });
      }
      saveWatchList(db, ids, limit);
      const applied = applyWatchList(ids);
      logger.info(
        `IA direct: réglage ${ids.join(',')} appliqué -> ${applied.map((camera) => camera.id).join(',') || 'aucune caméra'}`,
      );
      res.json({
        success: true,
        enabled: liveWatcherEnabled(),
        limit: limit,
        cameraIds: applied.map((camera) => camera.id),
      });
    } catch (error) {
      logger.error('PUT /api/video/live-watch:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ════════════════════════════════════════
  // LOGS & ADMIN
  // ════════════════════════════════════════

  // GET /api/video/logs — Logs d'accès vidéo
  // ── Plaques lues (étape 4 du plan) ──
  // Aucun modèle n'est installé : une lecture arrive par POST, à la main ou
  // plus tard par le modèle. La route range, fusionne et relit.

  // GET /api/video/plates — lectures de plaques, les plus récentes d'abord
  app.get('/api/video/plates', authenticateToken, requireAdmin, (req, res) => {
    try {
      const date = String(req.query.date || '').trim();
      const cameraId = Number.parseInt(req.query.cameraId, 10);
      const cameraFilter = Number.isInteger(cameraId) ? cameraId : null;
      const plate = normalizePlate(req.query.plate);
      const plateFilter = plate ? `%${plate}%` : null;
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 200);
      const rows = db
        .prepare(
          `SELECT p.id, p.camera_id, p.plate, p.score, p.image, p.vehicle_id,
                  p.detected_at, p.seen_at, p.hits, p.source, c.name AS camera_name,
                  m.plate AS mark_plate, m.label, m.user_id, m.alert, m.alert_at,
                  u.name AS user_name
           FROM video_plates p
           LEFT JOIN cameras c ON c.id = p.camera_id
           LEFT JOIN video_plate_marks m ON m.plate = p.plate
           LEFT JOIN users u ON u.id = m.user_id
           WHERE (? = '' OR date(p.detected_at, 'localtime') = ?)
             AND (? IS NULL OR p.camera_id = ?)
             AND (? IS NULL OR p.plate LIKE ?)
           ORDER BY p.detected_at DESC
           LIMIT ?`,
        )
        .all(date, date, cameraFilter, cameraFilter, plateFilter, plateFilter, limit);
      // Le parc est lu une fois : l'immatriculation est comparée sans tiret.
      const park = parkIndex(db);
      res.json({
        success: true,
        plates: rows.map((row) => ({
          id: row.id,
          cameraId: row.camera_id,
          cameraName: row.camera_name,
          plate: formatPlate(row.plate),
          plateRaw: row.plate,
          score: row.score,
          image: row.image,
          vehicleId: row.vehicle_id,
          detectedAt: row.detected_at,
          seenAt: row.seen_at,
          hits: row.hits,
          source: row.source,
          // Véhicule du parc reconnu, ou null.
          vehicle: park.get(row.plate) || null,
          // Fiche de la plaque : texte, utilisateur, alerte de suivi.
          mark: row.mark_plate
            ? {
                label: row.label || null,
                userId: row.user_id ?? null,
                userName: row.user_name || null,
                alert: Boolean(row.alert),
                alertAt: row.alert_at || null,
              }
            : null,
        })),
      });
    } catch (error) {
      logger.error('GET /api/video/plates:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/cameras/:id/scan-plates — lit les plaques de l'image 1080p
  // Le détecteur trouve les plaques, le lecteur lit les caractères, la forme
  // est contrôlée, puis chaque plaque passe par `recordPlate` (même règle de
  // fusion que POST /api/video/plates).
  app.post(
    '/api/video/cameras/:id/scan-plates',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    async (req, res) => {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      if (!checkStreamRate(req.user.id)) {
        return res.status(429).json({ success: false, error: 'Trop de requêtes' });
      }
      if (!modelsInstalled()) {
        return res
          .status(503)
          .json({ success: false, error: 'Modèles de plaques absents (npm run ai:plates)' });
      }
      const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
      if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

      try {
        await ensureMainStreamPath(camera);
        const image = await captureLiveFrame(proxyRtspUrl(streamNameFor(id, 'cam')));
        const reads = await readPlates(image);
        const saved = reads.map((read) => {
          const result = recordPlate(db, {
            cameraId: id,
            plate: read.text,
            score: read.score,
            source: 'live',
            notify: cameraNotifies(camera),
          });
          return {
            id: result.id,
            created: result.created,
            plate: result.plate,
            score: read.score,
            detectionScore: read.detectionScore,
            box: read.box,
          };
        });
        logger.info(`Plaques caméra ${id}: ${saved.length} plaque(s) lue(s) sur l'image 1080p`);
        res.json({ success: true, count: saved.length, plates: saved });
      } catch (error) {
        logger.warn(`POST /api/video/cameras/${id}/scan-plates: ${error.message}`);
        res.status(502).json({ success: false, error: 'Lecture des plaques impossible' });
      }
    },
  );

  // POST /api/video/plates — range une lecture, ou la fusionne si elle est proche
  app.post(
    '/api/video/plates',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    validate(plateCreateSchema),
    (req, res) => {
      const body = req.body || {};
      const cameraId = Number.parseInt(body.camera_id, 10);
      const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(cameraId);
      if (!camera) {
        return res.status(404).json({ success: false, error: 'Caméra introuvable' });
      }
      try {
        const result = recordPlate(db, {
          cameraId,
          plate: body.plate,
          score: body.score,
          image: body.image,
          vehicleId: body.vehicle_id,
          detectedAt: body.detected_at,
          source: body.source,
          notify: cameraNotifies(camera),
        });
        res
          .status(result.created ? 201 : 200)
          .json({ success: true, ...result, cameraId, cameraName: camera.name });
      } catch (error) {
        logger.warn(`POST /api/video/plates: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // Retrouve une lecture par son numéro : `null` si le numéro est faux.
  const plateReading = (rawId) => {
    const id = Number.parseInt(rawId, 10);
    if (!Number.isInteger(id) || id <= 0) return null;
    return db.prepare('SELECT id, plate, image FROM video_plates WHERE id = ?').get(id) || null;
  };

  // GET /api/video/plates/:id/image — image fixe de la lecture, en JPEG
  app.get('/api/video/plates/:id/image', authenticateToken, requireAdmin, (req, res) => {
    const reading = plateReading(req.params.id);
    if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
    const name = reading.image ? basename(String(reading.image)) : '';
    if (!name || name.startsWith('.')) {
      return res.status(404).json({ success: false, error: 'Image absente' });
    }
    res.sendFile(join(LIVE_CLIP_DIR, name), (error) => {
      if (!error || res.headersSent) return;
      logger.warn(`GET /api/video/plates/${reading.id}/image: ${error.message}`);
      res.status(404).json({ success: false, error: 'Image introuvable' });
    });
  });

  // POST /api/video/plates/:id/vehicle — enregistre le véhicule dans le parc
  // et l'attribue à un utilisateur (facultatif).
  app.post(
    '/api/video/plates/:id/vehicle',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const reading = plateReading(req.params.id);
      if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
      const body = req.body || {};
      try {
        const result = attachVehicle(db, reading.plate, {
          name: body.name,
          userId: body.userId ?? body.user_id,
          label: body.label,
          createdBy: req.user.id,
        });
        logger.info(`Plaque ${result.mark.plate}: véhicule ${result.vehicle.id} créé`);
        res.status(201).json({ success: true, ...result });
      } catch (error) {
        logger.warn(`POST /api/video/plates/${reading.id}/vehicle: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // POST /api/video/plates/:id/label — attribue une fiche à la plaque
  app.post(
    '/api/video/plates/:id/label',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const reading = plateReading(req.params.id);
      if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
      const body = req.body || {};
      const label = cleanLabel(body.label);
      if (!label) return res.status(400).json({ success: false, error: 'Fiche vide' });
      const mark = setPlateMark(db, reading.plate, {
        label,
        userId: body.userId ?? body.user_id,
      });
      logger.info(`Plaque ${mark.plate}: fiche « ${label} »`);
      res.json({ success: true, mark });
    },
  );

  // POST /api/video/plates/:id/alert — active ou arrête l'alerte de suivi
  app.post(
    '/api/video/plates/:id/alert',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const reading = plateReading(req.params.id);
      if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
      const active = req.body?.active !== false;
      const mark = setPlateMark(db, reading.plate, { alert: active });
      logger.info(`Plaque ${mark.plate}: suivi ${active ? 'activé' : 'arrêté'}`);
      res.json({ success: true, mark });
    },
  );

  /** Genre de plages demandé : `?kind=watch` ou `?kind=unknown`. */
  const windowKind = (req, res) => {
    const raw = String(req.query.kind ?? req.body?.kind ?? 'watch').trim();
    const kind = raw || 'watch';
    if (!ALERT_WINDOW_KINDS.includes(kind)) {
      res.status(400).json({ success: false, error: 'Genre de plages inconnu' });
      return null;
    }
    return kind;
  };

  // GET /api/video/plate-alert-windows — plages horaires des alertes
  app.get('/api/video/plate-alert-windows', authenticateToken, requireAdmin, (req, res) => {
    const kind = windowKind(req, res);
    if (!kind) return;
    res.json({
      success: true,
      kind,
      windows: readAlertWindows(db, kind),
      defaults: defaultAlertWindows(kind),
    });
  });

  // PUT /api/video/plate-alert-windows — change les plages, sans redémarrage
  app.put(
    '/api/video/plate-alert-windows',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const kind = windowKind(req, res);
      if (!kind) return;
      try {
        const windows = saveAlertWindows(db, req.body?.windows, kind);
        logger.info(
          `Alertes plaques (${kind}): plages ${windows.map((item) => `${item.start}-${item.end}`).join(', ') || 'toute la journée'}`,
        );
        res.json({ success: true, kind, windows });
      } catch (error) {
        logger.warn(`PUT /api/video/plate-alert-windows: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-retention — délai, prochaine purge et lignes à venir
  app.get('/api/video/plate-retention', authenticateToken, requireAdmin, (req, res) => {
    const days = readPlateRetentionDays(db);
    try {
      // Avec `?days=`, le décompte porte sur le délai essayé.
      const preview = previewPlatePurge(db, {
        days: req.query.days === undefined ? days : Number(req.query.days),
      });
      res.json({
        success: true,
        days,
        nextPurgeAt: readNextPlatePurgeAt(),
        pending: { readings: preview.readings, alerts: preview.alerts },
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // PUT /api/video/plate-retention — change le délai ; la purge attend `confirm`
  app.put(
    '/api/video/plate-retention',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      try {
        const jours = Number(req.body?.days);
        // Rien ne part sans un accord explicite : on compte d'abord.
        const { readings, alerts } = previewPlatePurge(db, { days: jours });
        const pending = { readings, alerts };
        if ((readings > 0 || alerts > 0) && req.body?.confirm !== true) {
          logger.info(
            `Plaques: purge en attente de confirmation (${pending.readings} lecture(s), ${pending.alerts} alerte(s))`,
          );
          return res.status(409).json({
            success: false,
            error: 'Confirmation requise avant la purge',
            pending,
          });
        }
        const days = savePlateRetentionDays(db, jours);
        const purged = purgePlateData(db, { days });
        res.json({ success: true, days, purged });
      } catch (error) {
        logger.warn(`PUT /api/video/plate-retention: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-unknown-rules — plafond et délai des inconnues
  app.get('/api/video/plate-unknown-rules', authenticateToken, requireAdmin, (_req, res) => {
    res.json({ success: true, rules: readUnknownRules(db) });
  });

  // PUT /api/video/plate-unknown-rules — change les deux réglages
  app.put(
    '/api/video/plate-unknown-rules',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      try {
        const rules = saveUnknownRules(db, req.body);
        logger.info(
          `Alertes plaques inconnues: plafond ${rules.maxPerHour}/h, délai ${rules.cooldownMinutes} min`,
        );
        res.json({ success: true, rules });
      } catch (error) {
        logger.warn(`PUT /api/video/plate-unknown-rules: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-alerts — plaques suivies vues récemment
  app.get('/api/video/plate-alerts', authenticateToken, requireAdmin, (req, res) => {
    try {
      const unreadOnly = String(req.query.unread ?? '1') !== '0';
      const alerts = listPlateAlerts(db, { limit: req.query.limit, unreadOnly });
      res.json({
        success: true,
        unread: countPlateAlerts(db),
        // Plaques inconnues bloquées par le plafond pendant cette heure.
        blocked: countBlockedPlateAlerts(db),
        alerts,
      });
    } catch (error) {
      logger.error('GET /api/video/plate-alerts:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/plate-alerts/:id/image — image fixe de l'alerte
  app.get('/api/video/plate-alerts/:id/image', authenticateToken, requireAdmin, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, error: 'ID invalide' });
    }
    const row = db.prepare('SELECT id, image FROM video_plate_alerts WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ success: false, error: 'Alerte introuvable' });
    const name = row.image ? basename(String(row.image)) : '';
    if (!name || name.startsWith('.')) {
      return res.status(404).json({ success: false, error: 'Image absente' });
    }
    res.sendFile(join(LIVE_CLIP_DIR, name), (error) => {
      if (!error || res.headersSent) return;
      res.status(404).json({ success: false, error: 'Image introuvable' });
    });
  });

  // POST /api/video/plate-alerts/ack-all — toutes les alertes sont vues
  app.post(
    '/api/video/plate-alerts/ack-all',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (_req, res) => {
      const changed = ackAllPlateAlerts(db);
      logger.info(`Alertes plaques: ${changed} marquée(s) comme vue(s)`);
      res.json({ success: true, changed, unread: countPlateAlerts(db) });
    },
  );

  // POST /api/video/plate-alerts/:id/ack — une alerte est vue
  app.post(
    '/api/video/plate-alerts/:id/ack',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      try {
        const changed = ackPlateAlert(db, req.params.id);
        res.json({ success: true, changed, unread: countPlateAlerts(db) });
      } catch (error) {
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-marks/:plate — fiche connue d'une plaque
  app.get('/api/video/plate-marks/:plate', authenticateToken, requireAdmin, (req, res) => {
    res.json({ success: true, mark: getPlateMark(db, req.params.plate) });
  });

  app.get('/api/video/logs', authenticateToken, requireAdmin, (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
      const offset = parseInt(req.query.offset, 10) || 0;
      const cameraId = req.query.camera_id ? parseInt(req.query.camera_id, 10) : null;

      let sql = 'SELECT * FROM video_access_logs';
      const params = [];
      if (cameraId) {
        sql += ' WHERE camera_id = ?';
        params.push(cameraId);
      }
      sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
      params.push(limit, offset);

      const logs = db.prepare(sql).all(...params);
      const total = db
        .prepare(
          cameraId
            ? 'SELECT COUNT(*) as count FROM video_access_logs WHERE camera_id = ?'
            : 'SELECT COUNT(*) as count FROM video_access_logs',
        )
        .get(...(cameraId ? [cameraId] : []));

      res.json({ logs, total: total.count, limit, offset });
    } catch (error) {
      logger.error('GET /api/video/logs:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/sessions — Sessions actives
  app.get('/api/video/sessions', authenticateToken, requireAdmin, (req, res) => {
    try {
      const sessions = db
        .prepare(
          `
        SELECT vs.*, c.name as camera_name
        FROM video_sessions vs
        LEFT JOIN cameras c ON c.id = vs.camera_id
        WHERE vs.status = 'active'
        ORDER BY vs.started_at DESC
      `,
        )
        .all();
      res.json(sessions);
    } catch (error) {
      logger.error('GET /api/video/sessions:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/proxy-status — Statut de MediaMTX (accessible à tous les utilisateurs authentifiés)
  // Point d'entrée universel du module Vidéo : on y lance aussi la purge des
  // paths orphelins (une seule fois par processus).
  app.get('/api/video/proxy-status', authenticateToken, requireAdmin, (_req, res) => {
    launchOrphanPathPurgeOnce();
    (async () => {
      try {
        const status = await getProxyStatus();
        res.json(status);
      } catch (error) {
        logger.error('GET /api/video/proxy-status:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    })();
  });

  // POST /api/video/maintenance/purge-orphan-paths — Retire de MediaMTX les
  // paths `cam-<id>` / `playback-<id>` dont la caméra n'existe plus en base.
  // Le même balayage part une fois par processus au chargement du module.
  app.post(
    '/api/video/maintenance/purge-orphan-paths',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (_req, res) => {
      (async () => {
        try {
          const ids = db
            .prepare('SELECT id FROM cameras')
            .all()
            .map((row) => row.id);
          const result = await purgeOrphanStreamPaths(ids);
          res.json({ success: true, ...result });
        } catch (error) {
          if (error instanceof VideoProxyError) {
            logger.warn(`POST purge-orphan-paths: ${error.code} — ${error.message}`);
            return res.status(error.status).json({
              success: false,
              code: error.code,
              error: error.message,
              detail: error.detail,
            });
          }
          logger.error('POST /api/video/maintenance/purge-orphan-paths:', error);
          res.status(500).json({ success: false, error: 'Erreur serveur' });
        }
      })();
    },
  );

  // POST /api/video/cameras/:id/test — Tester la connexion
  // Les valeurs du formulaire passent dans le corps : on teste ce que
  // l'utilisateur voit à l'écran, sans devoir enregistrer la caméra d'abord.
  app.post(
    '/api/video/cameras/:id/test',
    authenticateToken,
    requireAdmin,
    validate(cameraTestSchema),
    (req, res) => {
      (async () => {
        try {
          const id = parseInt(req.params.id, 10);
          if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });

          const camera = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
          if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

          // Surcharges : seulement les champs remplis dans le formulaire.
          const overrides = {};
          for (const key of [
            'ip',
            'brand',
            'model',
            'rtsp_url',
            'rtsp_port',
            'http_port',
            'channel',
            'username',
            'snapshot_path',
            'stream_profile',
          ]) {
            const value = req.body?.[key];
            if (value !== undefined && value !== '') overrides[key] = value;
          }
          const hasOverrides = Object.keys(overrides).length > 0;
          const target = hasOverrides ? { ...camera, ...overrides } : camera;

          // Mot de passe : celui du formulaire s'il est rempli, sinon celui en base.
          const pwd =
            typeof req.body?.password === 'string' && req.body.password
              ? req.body.password
              : decryptPassword(camera.password_encrypted) || '';

          // Beaucoup de NVR interdisent la capture HTTP au compte de la caméra
          // tout en servant le RTSP : le statut se base sur le flux, pas sur
          // la capture. Insister sur la capture verrouille le compte.
          const snapshot = await fetchSnapshot(target, pwd);
          let reachable = !!snapshot;
          if (!reachable) {
            const rtspTarget = getRtspTarget(target);
            const probe = await probeRtspEndpoint(rtspTarget.host, rtspTarget.port);
            reachable = probe.reachable;
          }
          const newStatus = reachable ? 'online' : 'error';

          // On n'écrit le statut que si l'on teste la fiche enregistrée : un test
          // depuis le formulaire ne doit pas changer l'état en base.
          if (!hasOverrides) {
            db.prepare(
              `UPDATE cameras SET status = ?, last_seen = datetime('now') WHERE id = ?`,
            ).run(newStatus, id);
          }

          res.json({ reachable, status: newStatus, usedFormValues: hasOverrides });
        } catch (error) {
          logger.error('POST test:', error);
          res.status(500).json({ success: false, error: 'Erreur serveur' });
        }
      })();
    },
  );

  // POST /api/video/cameras/test-all — Tester toutes les caméras
  app.post('/api/video/cameras/test-all', authenticateToken, requireAdmin, (_req, res) => {
    (async () => {
      try {
        const cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
        const results = [];
        for (const camera of cameras) {
          const pwd = decryptPassword(camera.password_encrypted) || '';
          const snapshot = await fetchSnapshot(camera, pwd);
          let reachable = !!snapshot;
          if (!reachable) {
            const rtspTarget = getRtspTarget(camera);
            const probe = await probeRtspEndpoint(rtspTarget.host, rtspTarget.port);
            reachable = probe.reachable;
          }
          const status = reachable ? 'online' : 'error';
          db.prepare(`UPDATE cameras SET status = ?, last_seen = datetime('now') WHERE id = ?`).run(
            status,
            camera.id,
          );
          results.push({ id: camera.id, name: camera.name, status });
        }
        res.json(results);
      } catch (error) {
        logger.error('POST test-all:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    })();
  });

  // ════════════════════════════════════════
  // ENREGISTREMENTS NVR (Playback)
  // ════════════════════════════════════════

  // GET /api/video/cameras/:id/recordings?date=YYYY-MM-DD — Rechercher les enregistrements
  app.get('/api/video/cameras/:id/recordings', authenticateToken, requireAdmin, (req, res) => {
    (async () => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
        if (!checkStreamRate(req.user.id))
          return res.status(429).json({ success: false, error: 'Trop de requêtes' });

        const { date } = req.query;
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return res
            .status(400)
            .json({ success: false, error: 'Paramètre date requis (YYYY-MM-DD)' });
        }

        const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
        if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

        const channel = extractDahuaChannel(camera);
        if (!channel)
          return res.status(400).json({
            success: false,
            error: 'Cette caméra ne supporte pas la relecture (pas de channel NVR)',
          });

        const pwd =
          decryptPassword(camera.password_encrypted) || extractPasswordFromRtspUrl(camera);
        const startTime = `${date} 00:00:00`;
        const endTime = `${date} 23:59:59`;

        const recordings = await searchNvrRecordings(camera, pwd, channel, startTime, endTime);

        logVideoAccess(
          req.user.id,
          req.user.name,
          id,
          camera.name,
          'recordings_search',
          req.ip,
          date,
        );

        res.json({ cameraId: id, date, recordings });
      } catch (error) {
        logger.error('GET recordings:', error);
        // [AUDIT FIX H1] Ne pas exposer error.message au client
        res.status(500).json({ success: false, error: 'Erreur recherche enregistrements' });
      }
    })();
  });

  // ── Flux vidéo ──
  // `playback` ouvre un flux (WHEP) : ce n'est pas une écriture métier, mais
  // le module est réservé aux administrateurs dans l'interface. Les routes de
  // flux, de capture et de statut portent donc `requireAdmin`, comme le reste
  // du module. La variante TV (`tv/...`) s'authentifie par jeton d'écran.

  // POST /api/video/cameras/:id/playback — Démarrer la relecture (WHEP)
  app.post(
    '/api/video/cameras/:id/playback',
    authenticateToken,
    validate(playbackSchema),
    (req, res) => {
      (async () => {
        try {
          const id = parseInt(req.params.id, 10);
          if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
          if (!checkStreamRate(req.user.id))
            return res.status(429).json({ success: false, error: 'Trop de requêtes vidéo' });

          const { sdp: clientOffer, startTime, endTime } = req.body;
          if (!clientOffer)
            return res.status(400).json({ success: false, error: 'SDP offer requis' });
          if (!startTime || !endTime)
            return res.status(400).json({ success: false, error: 'startTime et endTime requis' });

          // Validation format date
          if (
            !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(startTime) ||
            !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(endTime)
          ) {
            return res
              .status(400)
              .json({ success: false, error: 'Format date invalide (YYYY-MM-DD HH:MM:SS)' });
          }

          const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
          if (!camera)
            return res
              .status(404)
              .json({ success: false, error: 'Caméra introuvable ou désactivée' });

          const channel = extractDahuaChannel(camera);
          if (!channel)
            return res
              .status(400)
              .json({ success: false, error: 'Cette caméra ne supporte pas la relecture' });

          const pwd =
            decryptPassword(camera.password_encrypted) || extractPasswordFromRtspUrl(camera);
          const rtspUrl = buildPlaybackRtspUrl(camera, pwd, channel, startTime, endTime);

          // Enregistrer dans MediaMTX (DELETE ancien + POST nouveau)
          const registered = await registerPlaybackInProxy(id, rtspUrl);
          if (!registered)
            return res.status(502).json({ success: false, error: 'Proxy vidéo indisponible' });

          // Le WHEP déclenche sourceOnDemand → MediaMTX connecte le RTSP du NVR
          // MediaMTX bloque la requête WHEP jusqu'à sourceOnDemandStartTimeout (15s)
          // Donc pas besoin de délai artificiel — on essaie directement
          let result = await whepPlaybackExchange(id, clientOffer);
          if (!result) {
            // Retry une fois après 2s (le NVR peut être lent à démarrer)
            logger.info(`🎬 Playback WHEP 1ère tentative échouée pour cam ${id}, retry dans 2s...`);
            await new Promise((r) => setTimeout(r, 2000));
            result = await whepPlaybackExchange(id, clientOffer);
          }
          if (!result)
            return res.status(502).json({
              success: false,
              error: 'Flux de relecture indisponible — le NVR met trop de temps à répondre',
            });

          // Session
          trackStreamStart(req.user.id, id, resolveUserName(req.user.id, req.user.name));

          const token = generateSessionToken();
          storeSession(token, {
            cameraId: id,
            userId: req.user.id,
            location: result.location,
            playback: true,
          });

          db.prepare(
            `INSERT INTO video_sessions (camera_id, user_id, session_token, status)
          VALUES (?, ?, ?, 'active')`,
          ).run(id, req.user.id, token);

          logVideoAccess(
            req.user.id,
            req.user.name,
            id,
            camera.name,
            'playback',
            req.ip,
            `${startTime} → ${endTime}`,
          );

          res.json({ answerSdp: result.answerSdp, sessionToken: token });
        } catch (error) {
          logger.error('POST playback:', error);
          res.status(500).json({ success: false, error: 'Erreur relecture' });
        }
      })();
    },
  );

  // ════════════════════════════════════════
  // ROUTES TV (authentifiées par token TV)
  // Pour l'écran TV : affichage passif
  // ════════════════════════════════════════

  // GET /api/video/tv/cameras — Caméras activées (pas de mot de passe)
  app.get('/api/video/tv/cameras', verifyTvToken, (_req, res) => {
    try {
      const cameras = db
        .prepare(
          `SELECT id, name, brand, model, location, zone, ptz_supported,
                stream_profile, status, sort_order, last_seen
         FROM cameras WHERE enabled = 1 ORDER BY sort_order ASC, name ASC`,
        )
        .all();
      res.json(cameras);
    } catch (error) {
      logger.error('TV cameras:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/tv/cameras/:id/whep — WHEP authentifié par token TV
  app.post('/api/video/tv/cameras/:id/whep', verifyTvToken, validate(whepSchema), (req, res) => {
    // [AUDIT FIX V5] parseInt + rate limit TV
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    if (!checkStreamRate(`tv_${id}`))
      return res.status(429).json({ success: false, error: 'Trop de requêtes vidéo' });
    const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
    if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

    (async () => {
      try {
        const { sdp: clientOffer } = req.body;
        if (!clientOffer)
          return res.status(400).json({ success: false, error: 'SDP offer requis' });

        const password = decryptPassword(camera.password_encrypted) || '';
        const rtspUrl = buildRtspUrl(camera, password);
        const target = getRtspTarget(camera);
        const probe = await probeRtspEndpoint(target.host, target.port);
        if (!probe.reachable) {
          const message = `Source RTSP injoignable (${target.host}:${target.port}) — ${describeNetworkError(probe.errorCode)}`;
          logger.warn(
            `POST /api/video/tv/cameras/${camera.id}/whep: SOURCE_UNREACHABLE ${message}`,
          );
          return res.status(502).json({
            success: false,
            code: 'SOURCE_UNREACHABLE',
            error: message,
            detail: { host: target.host, port: target.port, errorCode: probe.errorCode },
          });
        }
        await registerStreamInProxy(camera.id, rtspUrl);
        const result = await whepExchange(camera.id, clientOffer);
        trackStreamStart('tv', camera.id, 'écran TV');
        logVideoAccess(0, 'TV-Client', camera.id, camera.name, 'start_stream', req.ip);
        res.json({ answerSdp: result.answerSdp });
      } catch (error) {
        if (error instanceof VideoProxyError) {
          logger.warn(`TV whep: ${error.code} — ${error.message}`);
          return res.status(error.status).json({
            success: false,
            code: error.code,
            error: error.message,
            detail: error.detail,
          });
        }
        logger.error('TV whep:', error);
        res.status(500).json({ success: false, error: 'Erreur WebRTC' });
      }
    })();
  });

  // ═══════════════════════════════════════════════════════════════
  //  PRESETS — Vues multi-caméras (2 à 8 caméras)
  // ═══════════════════════════════════════════════════════════════

  // GET /api/video/presets — Presets partagés + perso de l'utilisateur
  // [AUDIT FIX V2] Filtrer par is_shared OU user_id
  app.get('/api/video/presets', authenticateToken, requireAdmin, (req, res) => {
    try {
      const presets = db
        .prepare(
          `
        SELECT id, name, camera_ids, size, user_id, is_shared, created_at, updated_at
        FROM camera_presets
        WHERE is_shared = 1 OR user_id = ?
        ORDER BY name
      `,
        )
        .all(req.user.id);
      res.json(presets.map((p) => ({ ...p, camera_ids: JSON.parse(p.camera_ids || '[]') })));
    } catch (error) {
      logger.error('GET /api/video/presets:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/presets — Créer un preset
  app.post(
    '/api/video/presets',
    authenticateToken,
    requireAdmin,
    validate(presetCreateSchema),
    (req, res) => {
      try {
        const { name, camera_ids } = req.body;
        if (!name?.trim()) return res.status(400).json({ success: false, error: 'Nom requis' });
        if (!Array.isArray(camera_ids) || camera_ids.length < 2 || camera_ids.length > 8) {
          return res.status(400).json({ success: false, error: 'Sélectionnez 2 à 8 caméras' });
        }
        const size = Number(req.body.size) || Math.max(2, Math.min(8, camera_ids.length));
        if (size < 2 || size > 8) {
          return res
            .status(400)
            .json({ success: false, error: 'La taille doit être comprise entre 2 et 8' });
        }
        if (camera_ids.length > size) {
          return res
            .status(400)
            .json({ success: false, error: 'Le nombre de caméras dépasse la taille du preset' });
        }
        const result = db
          .prepare(
            `
        INSERT INTO camera_presets (name, camera_ids, size, user_id, is_shared)
        VALUES (?, ?, ?, ?, 1)
      `,
          )
          .run(name.trim(), JSON.stringify(camera_ids), size, req.user.id);
        const preset = db
          .prepare('SELECT * FROM camera_presets WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json({ ...preset, camera_ids: JSON.parse(preset.camera_ids) });
      } catch (error) {
        logger.error('POST /api/video/presets:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/video/presets/:id — Modifier un preset
  // Route réservée aux administrateurs (comme l'écran vidéo)
  app.put(
    '/api/video/presets/:id',
    authenticateToken,
    requireAdmin,
    validate(presetUpdateSchema),
    (req, res) => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
        const existing = db.prepare('SELECT * FROM camera_presets WHERE id = ?').get(id);
        if (!existing) return res.status(404).json({ success: false, error: 'Preset introuvable' });
        const { name, camera_ids } = req.body;
        if (
          camera_ids &&
          (!Array.isArray(camera_ids) || camera_ids.length < 2 || camera_ids.length > 8)
        ) {
          return res.status(400).json({ success: false, error: 'Sélectionnez 2 à 8 caméras' });
        }
        const nextCameraIds = camera_ids || JSON.parse(existing.camera_ids || '[]');
        const size =
          Number(req.body.size) ||
          Number(existing.size) ||
          Math.max(2, Math.min(8, nextCameraIds.length));
        if (size < 2 || size > 8) {
          return res
            .status(400)
            .json({ success: false, error: 'La taille doit être comprise entre 2 et 8' });
        }
        if (nextCameraIds.length > size) {
          return res
            .status(400)
            .json({ success: false, error: 'Le nombre de caméras dépasse la taille du preset' });
        }
        db.prepare(
          `
        UPDATE camera_presets SET name = ?, camera_ids = ?, size = ?, updated_at = datetime('now') WHERE id = ?
      `,
        ).run(
          name?.trim() || existing.name,
          camera_ids ? JSON.stringify(camera_ids) : existing.camera_ids,
          size,
          id,
        );
        const updated = db.prepare('SELECT * FROM camera_presets WHERE id = ?').get(id);
        res.json({ ...updated, camera_ids: JSON.parse(updated.camera_ids) });
      } catch (error) {
        logger.error('PUT /api/video/presets/:id:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/video/presets/:id — Supprimer un preset
  // Route réservée aux administrateurs (comme l'écran vidéo)
  app.delete('/api/video/presets/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      const existing = db.prepare('SELECT * FROM camera_presets WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ success: false, error: 'Preset introuvable' });
      db.prepare('DELETE FROM camera_presets WHERE id = ?').run(id);
      res.json({ success: true });
    } catch (error) {
      logger.error('DELETE /api/video/presets/:id:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
  // ════════════════════════════════════════
  // ÉTAT RÉEL DES CAMÉRAS
  // ════════════════════════════════════════
  // Le statut en base n'était écrit qu'au démarrage d'un flux ou sur « Tester ».
  // Une caméra débranchée restait donc « en ligne ». Une sonde RTSP périodique
  // remet le statut à jour, pour que les compteurs des Paramètres soient justes.
  const healthIntervalMs = Number(process.env.VIDEO_HEALTH_INTERVAL_MS ?? 60000);

  const refreshCameraStatuses = async () => {
    let cameras;
    try {
      cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
    } catch (error) {
      logger.warn(`Contrôle des caméras impossible : ${error.message}`);
      return;
    }

    const results = await Promise.all(
      cameras.map(async (camera) => {
        const target = getRtspTarget(camera);
        const probe = await probeRtspEndpoint(target.host, target.port);
        return { id: camera.id, name: camera.name, online: probe.reachable };
      }),
    );

    const update = db.prepare(
      `UPDATE cameras SET status = ?, last_seen = datetime('now') WHERE id = ?`,
    );
    for (const result of results) {
      if (!result.online) update.run('offline', result.id);
      else update.run('online', result.id);
    }
  };

  // ── Archive des segments sur le serveur ──
  // Le NVR ne garde que quelques jours. MediaMTX enregistre le sous-flux de
  // chaque caméra et supprime les segments au-delà de la durée de conservation.
  const syncArchivePaths = async () => {
    const cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
    let ok = 0;
    for (const camera of cameras) {
      try {
        const pwd =
          decryptPassword(camera.password_encrypted) || extractPasswordFromRtspUrl(camera) || '';
        const subUrl = buildRtspUrl({ ...camera, stream_profile: 'sub' }, pwd);
        if (await ensureArchivePath(camera, subUrl)) ok += 1;
      } catch (e) {
        logger.warn(`Archive ${camera.name}: ${e.message}`);
      }
    }
    logger.info(`📼 Archive : ${ok}/${cameras.length} caméra(s) enregistrée(s)`);
    return ok;
  };

  // État de l'archive : espace libre, durée de conservation, caméras suivies.
  app.get('/api/video/archive/status', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const cameras = db.prepare('SELECT id, name FROM cameras WHERE enabled = 1').all();
      res.json(await archiveStatus(cameras));
    } catch (error) {
      logger.error('GET /api/video/archive/status:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Active ou met à jour l'enregistrement pour toutes les caméras activées.
  app.post('/api/video/archive/sync', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const count = await syncArchivePaths();
      res.json({ success: true, cameras: count });
    } catch (error) {
      logger.error('POST /api/video/archive/sync:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Segments archivés d'une caméra pour une date.
  app.get('/api/video/cameras/:id/archive', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const date = String(req.query.date || '');
    if (isNaN(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    try {
      const result = await listArchiveSegments(id, date);
      res.json({ cameraId: id, date, ...result });
    } catch (error) {
      logger.error('GET /api/video/cameras/:id/archive:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Flux d'un segment archivé (fMP4 lisible par le navigateur).
  app.get('/api/video/cameras/:id/archive/segment', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const start = String(req.query.start || '');
    const duration = Number(req.query.duration) || 0;
    if (isNaN(id) || !start || !duration) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    try {
      const upstream = await openArchiveSegment(id, start, duration);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'no-store');
      Readable.fromWeb(upstream.body).pipe(res);
    } catch (error) {
      logger.warn(`Archive segment ${id}: ${error.message}`);
      res.status(502).json({ success: false, error: error.message });
    }
  });

  // ── Détections locales (IA) ──
  // Un modèle YOLOX tourne sur le serveur. Aucune image ne sort du réseau.
  // L'analyse se fait sur les segments archivés, puis le résultat est rangé
  // dans `video_detections`. Le suivi donne un numéro par personne.

  /**
   * Retrouve le fichier d'archive qui contient un instant donné.
   * Cherche dans le dossier préfixé, puis dans l'ancien `cam-<id>-sub`.
   */
  const findArchiveFile = async (cameraId, startIso) => {
    const target = new Date(startIso).getTime();
    if (Number.isNaN(target)) return null;
    const dirs = [
      archiveDirForName(archiveStreamName(cameraId)),
      archiveDirForName(legacyArchiveStreamName(cameraId)),
    ];
    let best = null;
    for (const dir of dirs) {
      let names;
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith('.mp4')) continue;
        const match = name.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
        if (!match) continue;
        const fileStart = new Date(
          Number(match[1]),
          Number(match[2]) - 1,
          Number(match[3]),
          Number(match[4]),
          Number(match[5]),
          Number(match[6]),
        ).getTime();
        if (fileStart <= target && (!best || fileStart > best.start)) {
          best = { start: fileStart, path: join(dir, name), name };
        }
      }
    }
    return best;
  };

  const detectionById = (req) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return null;
    return db.prepare('SELECT * FROM video_detections WHERE id = ?').get(id) || null;
  };

  // Purge des vignettes et des détections au-delà de la rétention.
  // Une vignette pèse quelques dizaines de Ko : sans purge, le dossier
  // grossit sans fin. Les lignes sans vignette partent aussi.
  const purgeOldDetections = async () => {
    const cutoff = new Date(
      Date.now() - DETECTION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    try {
      const files = await purgeDetectionFiles();
      const rows = db.prepare('DELETE FROM video_detections WHERE detected_at < ?').run(cutoff);
      // Une tâche terminée reste lisible une journée, puis part.
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      db.prepare('DELETE FROM video_ai_jobs WHERE finished_at IS NOT NULL AND finished_at < ?').run(
        dayAgo,
      );
      if (files.removed || rows.changes) {
        logger.info(
          `🧹 IA: purge de plus de ${DETECTION_RETENTION_DAYS} jours — ` +
            `${files.removed} vignette(s), ${rows.changes} détection(s)`,
        );
      }
    } catch (error) {
      logger.warn(`Purge des détections IA impossible: ${error.message}`);
    }
  };
  purgeOldDetections();
  // unref() : ne pas retenir le processus en fin de test.
  setInterval(purgeOldDetections, 6 * 60 * 60 * 1000).unref();

  // Analyses en fond. L'état vit dans `video_ai_jobs` : un redémarrage ne
  // perd pas la tâche et le web retrouve son état.
  const jobById = (id) => db.prepare('SELECT * FROM video_ai_jobs WHERE id = ?').get(id) || null;

  const jobView = (row) => ({
    id: row.id,
    cameraId: row.camera_id,
    start: row.start,
    status: row.status,
    frames: row.frames,
    persons: row.persons,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  });

  /** Zones de détection d'une caméra. */
  const zonesOfCamera = (cameraId) =>
    db
      .prepare(
        `SELECT id, camera_id, name, x, y, w, h, enabled
         FROM video_zones WHERE camera_id = ? ORDER BY id`,
      )
      .all(cameraId);

  /** Range les détections d'une analyse terminée. */
  const saveAnalysis = async (job, events) => {
    // Une détection est une personne, à un instant, dans un fichier. La clé
    // est la caméra, le nom du fichier, l'heure arrondie à la seconde et la
    // boîte : deux analyses du même fichier écrivent la même ligne, même si
    // leur départ diffère, et deux personnes ou deux instants restent deux
    // lignes. L'index unique de la table tranche.
    const segment = segmentName(job.file_path);
    const zones = zonesOfCamera(job.camera_id);
    // Lignes écrites avant la colonne `segment_file` : pas de clé, donc on
    // efface celles dont l'heure tombe dans la fenêtre analysée.
    const startMs = new Date(job.start).getTime();
    const stale = db
      .prepare(
        `SELECT id, detected_at FROM video_detections
         WHERE camera_id = ? AND segment_file IS NULL`,
      )
      .all(job.camera_id)
      .filter((row) => {
        const at = new Date(row.detected_at).getTime();
        return at >= startMs && at < startMs + job.duration * 1000;
      })
      .map((row) => row.id);
    if (stale.length) {
      db.prepare(
        `DELETE FROM video_detections WHERE id IN (${stale.map(() => '?').join(', ')})`,
      ).run(...stale);
    }
    const insert = db.prepare(`INSERT OR REPLACE INTO video_detections
      (camera_id, label, track_id, detected_at, segment_start, segment_file, segment_sec,
       score, bbox, thumbnail)
      VALUES (?, 'person', ?, ?, ?, ?, ?, ?, ?, ?)`);
    let saved = 0;
    for (const event of events) {
      // Une zone active limite ce qu'on garde ; sans zone, tout passe.
      if (!isInZones(zones, event.bbox)) continue;
      let thumbnail = null;
      try {
        thumbnail = await writeThumbnail(event, job.file_path);
      } catch (error) {
        logger.warn(`Vignette IA ${job.camera_id}: ${error.message}`);
      }
      insert.run(
        job.camera_id,
        event.trackId,
        detectionTime(event.detectedAt),
        job.start,
        segment,
        job.start_sec,
        event.score,
        detectionBox(event.bbox),
        thumbnail,
      );
      saved += 1;
    }
    return saved;
  };

  /** Travail de fond : l'état en base suit l'avancement. */
  const runAnalysis = async (job) => {
    const updateFrames = db.prepare('UPDATE video_ai_jobs SET frames = ? WHERE id = ?');
    try {
      const result = await analyze({
        cameraId: job.camera_id,
        filePath: job.file_path,
        segmentStart: job.start,
        startSec: job.start_sec,
        fps: 1,
        maxFrames: job.duration,
        onProgress: (frames) => {
          // Écriture régulière plutôt qu'à chaque image.
          if (frames % 10 === 0) updateFrames.run(frames, job.id);
        },
      });
      const persons = await saveAnalysis(job, result.events);
      db.prepare(
        `UPDATE video_ai_jobs SET status = 'termine', frames = ?, persons = ?, finished_at = ?
         WHERE id = ?`,
      ).run(result.frames, persons, new Date().toISOString(), job.id);
      logger.info(`IA ${job.camera_id}: analyse terminée, ${persons} personne(s)`);
    } catch (error) {
      db.prepare(
        `UPDATE video_ai_jobs SET status = 'echec', error = ?, finished_at = ? WHERE id = ?`,
      ).run(error.message, new Date().toISOString(), job.id);
      logger.error(`Analyse IA ${job.camera_id}: ${error.message}`);
    }
  };

  // Une analyse interrompue par un redémarrage reprend au démarrage : son
  // travail est court et ses détections sont réécrites par la clé naturelle.
  // Une tâche qui échoue vraiment repasse en `echec` et n'est pas relancée.
  const resumeInterrupted = () => {
    const rows = db.prepare(`SELECT * FROM video_ai_jobs WHERE status = 'en_cours'`).all();
    for (const row of rows) {
      db.prepare(`UPDATE video_ai_jobs SET frames = 0, error = NULL WHERE id = ?`).run(row.id);
      logger.info(`♻️ IA ${row.camera_id}: reprise de l'analyse interrompue (${row.id})`);
      runAnalysis({ ...row, frames: 0 });
    }
  };
  resumeInterrupted();

  // Analyse d'une fenêtre d'enregistrement : personnes + suivi.
  app.post('/api/video/cameras/:id/analyze', authenticateToken, requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const start = String(req.body?.start || '');
    const duration = Math.min(Math.max(Number(req.body?.duration) || 120, 5), 1800);
    if (isNaN(id) || !start || Number.isNaN(new Date(start).getTime())) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    const running = db
      .prepare(`SELECT * FROM video_ai_jobs WHERE camera_id = ? AND status = 'en_cours'`)
      .get(id);
    if (running) {
      return res.status(409).json({
        success: false,
        error: 'Analyse déjà en cours pour cette caméra',
        job: jobView(running),
      });
    }
    try {
      const found = await findArchiveFile(id, start);
      if (!found) {
        return res
          .status(404)
          .json({ success: false, error: 'Aucun segment archivé pour cet instant' });
      }
      const job = {
        id: `${id}-${Date.now()}`,
        camera_id: id,
        start,
        duration,
        start_sec: Math.max(0, (new Date(start).getTime() - found.start) / 1000),
        file_path: found.path,
        started_at: new Date().toISOString(),
      };
      db.prepare(
        `INSERT INTO video_ai_jobs
        (id, camera_id, start, duration, start_sec, file_path, started_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        job.id,
        job.camera_id,
        job.start,
        job.duration,
        job.start_sec,
        job.file_path,
        job.started_at,
      );
      runAnalysis(job);
      res.status(202).json({ success: true, job: jobView(jobById(job.id)) });
    } catch (error) {
      logger.error('POST /api/video/cameras/:id/analyze:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // État d'une analyse : le web interroge cette route jusqu'à la fin.
  app.get('/api/video/cameras/:id/analyze/:jobId', authenticateToken, requireAdmin, (req, res) => {
    const job = jobById(req.params.jobId);
    if (!job || job.camera_id !== parseInt(req.params.id, 10)) {
      return res.status(404).json({ success: false, error: 'Analyse inconnue' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, job: jobView(job) });
  });

  // Détections enregistrées pour une caméra et une date (heure locale).
  app.get('/api/video/cameras/:id/detections', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const date = String(req.query.date || '');
    if (isNaN(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    try {
      const rows = db
        .prepare(
          `SELECT id, camera_id, label, track_id, detected_at, score, bbox, thumbnail
           FROM video_detections
           WHERE camera_id = ?
             AND substr(datetime(detected_at, 'localtime'), 1, 10) = ?
           ORDER BY detected_at`,
        )
        .all(id, date);
      // Pas de cache : une analyse ajoute des lignes a chaque passage.
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        cameraId: id,
        date,
        detections: rows.map((row) => ({ ...row, bbox: JSON.parse(row.bbox) })),
      });
    } catch (error) {
      logger.error('GET /api/video/cameras/:id/detections:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/cameras/:id/zones — zones de détection
  app.get('/api/video/cameras/:id/zones', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    try {
      if (!db.prepare('SELECT id FROM cameras WHERE id = ?').get(id)) {
        return res.status(404).json({ success: false, error: 'Caméra introuvable' });
      }
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, zones: zonesOfCamera(id) });
    } catch (error) {
      logger.error('GET /api/video/cameras/:id/zones:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/video/cameras/:id/zones — remplace la liste des zones
  app.put(
    '/api/video/cameras/:id/zones',
    authenticateToken,
    requireAdmin,
    validate(zonesUpdateSchema),
    (req, res) => {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      try {
        if (!db.prepare('SELECT id FROM cameras WHERE id = ?').get(id)) {
          return res.status(404).json({ success: false, error: 'Caméra introuvable' });
        }
        const zones = req.body.zones;
        db.transaction(() => {
          db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(id);
          const insert = db.prepare(
            `INSERT INTO video_zones (camera_id, name, x, y, w, h, enabled)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          );
          for (const zone of zones) {
            insert.run(
              id,
              zone.name || null,
              zone.x,
              zone.y,
              zone.w,
              zone.h,
              zone.enabled === false || zone.enabled === 0 ? 0 : 1,
            );
          }
        })();
        res.json({ success: true, zones: zonesOfCamera(id) });
      } catch (error) {
        logger.error('PUT /api/video/cameras/:id/zones:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // Vignette d'une détection.
  app.get('/api/video/detections/:id/thumbnail', authenticateToken, requireAdmin, (req, res) => {
    const row = detectionById(req);
    if (!row || !row.thumbnail) {
      return res.status(404).json({ success: false, error: 'Vignette absente' });
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(join(DETECTIONS_DIR, row.thumbnail));
  });

  // Zoom : recadrage autour de la personne, agrandi sans perte visible.
  app.get('/api/video/detections/:id/zoom', authenticateToken, requireAdmin, async (req, res) => {
    const row = detectionById(req);
    if (!row) return res.status(404).json({ success: false, error: 'Détection inconnue' });
    const scale = Math.min(Math.max(Number(req.query.scale) || 3, 1), 6);
    try {
      const found = await findArchiveFile(row.camera_id, row.segment_start || row.detected_at);
      if (!found) return res.status(404).json({ success: false, error: 'Segment absent' });
      const offset = (new Date(row.detected_at).getTime() - found.start) / 1000;
      const image = await cropImage(found.path, offset, JSON.parse(row.bbox), scale);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(image);
    } catch (error) {
      logger.error('GET /api/video/detections/:id/zoom:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Export d'une séquence autour de la détection (fichier MP4).
  app.get('/api/video/detections/:id/clip', authenticateToken, requireAdmin, async (req, res) => {
    const row = detectionById(req);
    if (!row) return res.status(404).json({ success: false, error: 'Détection inconnue' });
    const seconds = Math.min(Math.max(Number(req.query.seconds) || 10, 2), 120);
    try {
      const found = await findArchiveFile(row.camera_id, row.segment_start || row.detected_at);
      if (!found) return res.status(404).json({ success: false, error: 'Segment absent' });
      const offset = Math.max(0, (new Date(row.detected_at).getTime() - found.start) / 1000 - 2);
      const clip = await exportClip(found.path, offset, seconds);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="detection-${row.id}.mp4"`);
      res.setHeader('Content-Length', String(clip.length));
      res.send(clip);
    } catch (error) {
      logger.error('GET /api/video/detections/:id/clip:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Détection sur une image fournie : sert aux autres modules d'eM@g.
  app.post('/api/video/ai/detect', authenticateToken, requireAdmin, async (req, res) => {
    const image = String(req.body?.image || '');
    const match = image.match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ success: false, error: 'Image base64 attendue' });
    }
    try {
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 8 * 1024 * 1024) {
        return res.status(413).json({ success: false, error: 'Image trop lourde (8 Mo max)' });
      }
      const detections = await detectImage(buffer, match[1]);
      res.json({
        success: true,
        detections: detections.map((item) => ({
          label: 'person',
          score: Number(item.score.toFixed(3)),
          bbox: item.bbox.map((value) => Math.round(value)),
        })),
      });
    } catch (error) {
      logger.error('POST /api/video/ai/detect:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  if (healthIntervalMs > 0 && process.env.NODE_ENV !== 'test') {
    const start = () => {
      refreshCameraStatuses().catch((error) =>
        logger.warn(`Contrôle des caméras : ${error.message}`),
      );
      const timer = setInterval(() => {
        refreshCameraStatuses().catch((error) =>
          logger.warn(`Contrôle des caméras : ${error.message}`),
        );
      }, healthIntervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    };
    const bootTimer = setTimeout(start, 5000);
    if (typeof bootTimer.unref === 'function') bootTimer.unref();
  }

  // Purge des lectures et alertes de plaques : au démarrage, puis chaque heure.
  if (process.env.NODE_ENV !== 'test') {
    const purgeEveryMs = 60 * 60_000;
    const runPurge = () => {
      try {
        // Une ligne avant chaque passe : la trace existe même sans effacement.
        const { readings, alerts } = previewPlatePurge(db);
        logger.info(
          `Plaques: purge automatique ${readPlateRetentionDays(db)} j — ${readings} lecture(s), ${alerts} alerte(s) à effacer`,
        );
        purgePlateData(db);
      } catch (error) {
        logger.warn(`Purge des plaques : ${error.message}`);
      }
    };
    // L'écran des plaques annonce l'heure de la prochaine passe.
    const schedulePurge = (delay) => {
      setNextPlatePurgeAt(new Date(Date.now() + delay));
      const timer = setTimeout(() => {
        runPurge();
        schedulePurge(purgeEveryMs);
      }, delay);
      if (typeof timer.unref === 'function') timer.unref();
    };
    schedulePurge(60_000);
  }

  // Activation de l'archive au démarrage, après le contrôle des caméras.
  if (process.env.NODE_ENV !== 'test') {
    const archiveTimer = setTimeout(() => {
      syncArchivePaths().catch((error) => logger.warn(`Archive : ${error.message}`));
    }, 8000);
    if (typeof archiveTimer.unref === 'function') archiveTimer.unref();
  }
}
