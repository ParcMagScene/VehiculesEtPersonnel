// ═══════════════════════════════════════════════════════════════
// Module Vidéo — Routes TV (caméras et WHEP par jeton TV)
// Extrait de videoRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { verifyTvToken } from './middleware/tvAuth.js';
import { validate } from './schemas/imports.js';
import { whepSchema } from './schemas/video.js';
import {
  buildRtspUrl,
  getRtspTarget,
  probeRtspEndpoint,
  registerStreamInProxy,
  resolveCameraPassword,
  VideoProxyError,
  whepExchange,
} from './videoProxyService.js';
import {
  checkStreamRate,
  logVideoAccess,
  sendWhepSourceUnreachable,
  trackStreamStart,
} from './videoRouteHelpers.js';

export function setupVideoTvRoutes(app) {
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

        const password = resolveCameraPassword(camera);
        const rtspUrl = buildRtspUrl(camera, password);
        const target = getRtspTarget(camera);
        const probe = await probeRtspEndpoint(target.host, target.port);
        if (!probe.reachable) {
          return sendWhepSourceUnreachable(
            res,
            `POST /api/video/tv/cameras/${camera.id}/whep`,
            target,
            probe,
          );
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
}
