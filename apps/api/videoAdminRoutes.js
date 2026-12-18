// ═══════════════════════════════════════════════════════════════
// Module Vidéo — Logs, proxy, tests caméras et enregistrements NVR
// Extrait de videoRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { cameraTestSchema } from './schemas/video.js';
import {
  extractDahuaChannel,
  fetchSnapshot,
  getProxyStatus,
  getRtspTarget,
  probeRtspEndpoint,
  purgeOrphanStreamPaths,
  resolveCameraPassword,
  searchNvrRecordings,
  VideoProxyError,
} from './videoProxyService.js';
import { checkStreamRate, launchOrphanPathPurgeOnce, logVideoAccess } from './videoRouteHelpers.js';

export function setupVideoAdminRoutes(app, authenticateToken, requireAdmin) {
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
              : resolveCameraPassword(camera);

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
          const pwd = resolveCameraPassword(camera);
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

        const pwd = resolveCameraPassword(camera);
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
}
