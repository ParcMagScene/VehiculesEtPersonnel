// ═══════════════════════════════════════════════════════════════
// MODULE SURVEILLANCE VIDÉO — eM@g
// Routes REST : montage caméras, WebRTC, PTZ, snapshots, logs
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { verifyTvToken } from './middleware/tvAuth.js';
import { ensureCameraPlanColumns, ensurePlatesTable } from './migrations/video-v1.js';
import { validate } from './schemas/imports.js';
import { cameraTestSchema, playbackSchema, ptzSchema, whepSchema } from './schemas/video.js';
import { analyzeSegment, captureLiveFrame } from './videoAiService.js';
import { setupVideoArchiveRoutes } from './videoArchiveRoutes.js';
import { setupVideoCamerasRoutes } from './videoCamerasRoutes.js';
import { setupVideoDetectionRoutes } from './videoDetectionRoutes.js';
import { setupVideoLiveRoutes } from './videoLiveRoutes.js';
import { startLiveWatcher } from './videoLiveWatcher.js';
import { ensurePlateAlertBlocksTable } from './videoPlateAlertBlocks.js';
import { ensurePlateAlertsTable, ensurePlateMarksTable } from './videoPlateMarks.js';
import {
  previewPlatePurge,
  purgePlateData,
  readPlateRetentionDays,
  setNextPlatePurgeAt,
} from './videoPlateRetention.js';
import { setupVideoPlateRoutes } from './videoPlateRoutes.js';
import { setupVideoPresetRoutes } from './videoPresetsRoutes.js';
import {
  buildPlaybackRtspUrl,
  buildRtspUrl,
  decryptPassword,
  describeNetworkError,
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
  searchNvrRecordings,
  sendPTZCommand,
  storeSession,
  streamNameFor,
  VideoProxyError,
  whepDelete,
  whepExchange,
  whepPlaybackExchange,
} from './videoProxyService.js';
import {
  checkStreamRate,
  launchOrphanPathPurgeOnce,
  LIVE_FRAME_CACHE_MAX,
  LIVE_FRAME_CACHE_MS,
  liveFrameCache,
  logVideoAccess,
  maskRtspUri,
  resolveUserName,
  trackStreamStart,
} from './videoRouteHelpers.js';

export { maskRtspUri, resolveCameraUpdate, toClientCamera } from './videoRouteHelpers.js';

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
  // CAMERAS CRUD + SURVEILLANCE
  // ════════════════════════════════════════
  setupVideoCamerasRoutes(app, authenticateToken, requireAdmin);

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

  // ════════════════════════════════════════
  // ÉVÉNEMENTS DU DIRECT ET SURVEILLANCE IA
  // ════════════════════════════════════════
  setupVideoLiveRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // LOGS & ADMIN
  // ════════════════════════════════════════

  // ════════════════════════════════════════
  // PLAQUES LUES
  // ════════════════════════════════════════
  setupVideoPlateRoutes(app, authenticateToken, requireAdmin, { checkStreamRate });

  // GET /api/video/logs — Logs d'accès vidéo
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

  // ════════════════════════════════════════
  // PRESETS — Vues multi-caméras (2 à 8 caméras)
  // ════════════════════════════════════════
  setupVideoPresetRoutes(app, authenticateToken, requireAdmin);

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

  // ════════════════════════════════════════
  // ARCHIVE — Segments sur le serveur
  // ════════════════════════════════════════
  const { syncArchivePaths } = setupVideoArchiveRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // DÉTECTIONS LOCALES (IA)
  // ════════════════════════════════════════
  setupVideoDetectionRoutes(app, authenticateToken, requireAdmin, { analyze });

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
