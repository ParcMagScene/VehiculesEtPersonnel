// ═══════════════════════════════════════════════════════════════
// Module Vidéo — PTZ, snapshots et image du flux
// Extrait de videoRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { ptzSchema } from './schemas/video.js';
import { captureLiveFrame } from './videoAiService.js';
import {
  ensureMainStreamPath,
  fetchSnapshot,
  proxyRtspUrl,
  resolveCameraPassword,
  sendPTZCommand,
  streamNameFor,
} from './videoProxyService.js';
import {
  checkStreamRate,
  LIVE_FRAME_CACHE_MAX,
  LIVE_FRAME_CACHE_MS,
  liveFrameCache,
  logVideoAccess,
} from './videoRouteHelpers.js';

export function setupVideoCaptureRoutes(app, authenticateToken, requireAdmin) {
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

          const pwd = resolveCameraPassword(camera);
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
        const pwd = resolveCameraPassword(camera);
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
}
