// ═══════════════════════════════════════════════════════════════
// Module Vidéo — Routes sessions WebRTC (WHEP) et relecture NVR.
// Flux direct, fermeture de session, sessions actives et lecture WHEP.
// Extraites de videoRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { playbackSchema, whepSchema } from './schemas/video.js';
import {
  buildPlaybackRtspUrl,
  buildRtspUrl,
  decryptPassword,
  describeNetworkError,
  extractDahuaChannel,
  extractPasswordFromRtspUrl,
  generateSessionToken,
  getRtspTarget,
  getSession,
  probeRtspEndpoint,
  registerPlaybackInProxy,
  registerStreamInProxy,
  removeSession,
  storeSession,
  VideoProxyError,
  whepDelete,
  whepExchange,
  whepPlaybackExchange,
} from './videoProxyService.js';
import {
  checkStreamRate,
  logVideoAccess,
  maskRtspUri,
  resolveUserName,
  trackStreamStart,
} from './videoRouteHelpers.js';

export function setupVideoWebrtcRoutes(app, authenticateToken, requireAdmin) {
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
  // SESSIONS ACTIVES
  // ════════════════════════════════════════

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
}
