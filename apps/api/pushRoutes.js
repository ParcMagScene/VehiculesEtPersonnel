// ═══════════════════════════════════════════════════════════════
// pushRoutes.js — Abonnements Web Push
//   - GET  /api/push/public-key   (auth : clé VAPID publique)
//   - POST /api/push/subscribe    (auth : enregistrer un abonnement)
//   - POST /api/push/unsubscribe  (auth : supprimer un abonnement)
// ═══════════════════════════════════════════════════════════════

import logger from './logger.js';
import { getVapidPublicKey, removePushSubscription, savePushSubscription } from './pushService.js';

const MAX_ENDPOINT_LENGTH = 2048;
const MAX_KEY_LENGTH = 512;

function extractSubscription(body) {
  const source = body?.subscription;
  if (!source || typeof source !== 'object') return null;
  const endpoint = typeof source.endpoint === 'string' ? source.endpoint.trim() : '';
  const keys = source.keys && typeof source.keys === 'object' ? source.keys : {};
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) return null;
  if (!p256dh || p256dh.length > MAX_KEY_LENGTH || !auth || auth.length > MAX_KEY_LENGTH) {
    return null;
  }
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export function setupPushRoutes(app, authenticateToken) {
  app.get('/api/push/public-key', authenticateToken, (_req, res) => {
    try {
      res.json({ publicKey: getVapidPublicKey() });
    } catch (error) {
      logger.error('Erreur clé VAPID push:', error);
      res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });

  app.post('/api/push/subscribe', authenticateToken, (req, res) => {
    try {
      const subscription = extractSubscription(req.body);
      if (!subscription) {
        return res.status(400).json({ error: 'Abonnement push invalide.' });
      }
      savePushSubscription({
        userId: req.user.id,
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        auth: subscription.auth,
        userAgent: req.headers['user-agent'] || null,
      });
      return res.status(201).json({ success: true });
    } catch (error) {
      logger.error('Erreur abonnement push:', error);
      return res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });

  app.post('/api/push/unsubscribe', authenticateToken, (req, res) => {
    try {
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
      if (!endpoint) {
        return res.status(400).json({ error: 'Endpoint manquant.' });
      }
      removePushSubscription({ userId: req.user.id, endpoint });
      return res.json({ success: true });
    } catch (error) {
      logger.error('Erreur désabonnement push:', error);
      return res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });
}
