// ═══════════════════════════════════════════════════════════════
// broadcastAlertRoutes.js — Messages d'alerte diffusés aux users
//   - GET  /api/broadcast-alerts/active (auth : alertes actives pour moi)
//   - GET  /api/broadcast-alerts        (admin : historique récent)
//   - POST /api/broadcast-alerts        (admin : diffuser une alerte)
//   - DELETE /api/broadcast-alerts/:id  (admin : annuler une alerte)
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { notifyBroadcastAlert } from './pushService.js';

const MAX_MESSAGE_LENGTH = 500;
const MIN_DURATION_MINUTES = 1;
const MAX_DURATION_MINUTES = 1440;

function serializeAlert(row) {
  const alert = {
    id: row.id,
    message: row.message,
    durationMinutes: row.duration_minutes,
    targetAll: !!row.target_all,
    createdBy: row.created_by ?? null,
    createdByName: row.created_by_name || null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    cancelledAt: row.cancelled_at || null,
  };
  if (row.recipient_count !== undefined && row.recipient_count !== null) {
    alert.recipientCount = Number(row.recipient_count);
  }
  return alert;
}

function parseUserIds(value) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.map((entry) => Number(entry)).filter((id) => Number.isInteger(id) && id > 0)),
  ];
}

export function setupBroadcastAlertRoutes(app, authenticateToken, requireAdmin) {
  // Alertes actives visibles par l'utilisateur connecté
  app.get('/api/broadcast-alerts/active', authenticateToken, (req, res) => {
    try {
      const nowIso = new Date().toISOString();
      const rows = db
        .prepare(
          `SELECT a.*, u.name AS created_by_name
           FROM broadcast_alerts a
           LEFT JOIN users u ON u.id = a.created_by
           WHERE a.cancelled_at IS NULL
             AND a.expires_at > ?
             AND (
               a.target_all = 1
               OR EXISTS (
                 SELECT 1 FROM broadcast_alert_recipients r
                 WHERE r.alert_id = a.id AND r.user_id = ?
               )
             )
           ORDER BY a.created_at DESC, a.id DESC`,
        )
        .all(nowIso, req.user.id);
      res.json(rows.map(serializeAlert));
    } catch (error) {
      logger.error('Erreur alertes diffusées actives:', error);
      res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });

  // Historique récent (admin)
  app.get('/api/broadcast-alerts', authenticateToken, requireAdmin, (_req, res) => {
    try {
      const rows = db
        .prepare(
          `SELECT a.*, u.name AS created_by_name,
             (SELECT COUNT(*) FROM broadcast_alert_recipients r WHERE r.alert_id = a.id) AS recipient_count
           FROM broadcast_alerts a
           LEFT JOIN users u ON u.id = a.created_by
           ORDER BY a.created_at DESC, a.id DESC
           LIMIT 100`,
        )
        .all();
      res.json(rows.map(serializeAlert));
    } catch (error) {
      logger.error('Erreur historique alertes diffusées:', error);
      res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });

  // Diffuser une alerte (admin)
  app.post('/api/broadcast-alerts', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) {
        return res.status(400).json({ error: "Le message de l'alerte est requis." });
      }
      if (message.length > MAX_MESSAGE_LENGTH) {
        return res
          .status(400)
          .json({ error: `Le message ne doit pas dépasser ${MAX_MESSAGE_LENGTH} caractères.` });
      }

      const durationMinutes = Number(body.durationMinutes ?? body.duration_minutes);
      if (
        !Number.isInteger(durationMinutes) ||
        durationMinutes < MIN_DURATION_MINUTES ||
        durationMinutes > MAX_DURATION_MINUTES
      ) {
        return res.status(400).json({
          error: `Durée invalide (${MIN_DURATION_MINUTES} à ${MAX_DURATION_MINUTES} minutes).`,
        });
      }

      const targetAll =
        body.targetAll === true || body.target_all === true || body.target === 'all';
      let userIds = [];
      if (!targetAll) {
        userIds = parseUserIds(body.userIds ?? body.user_ids ?? body.recipients);
        if (userIds.length === 0) {
          return res.status(400).json({ error: 'Sélectionnez au moins un destinataire.' });
        }
        const placeholders = userIds.map(() => '?').join(',');
        const existing = db
          .prepare(`SELECT id FROM users WHERE id IN (${placeholders})`)
          .all(...userIds);
        const existingIds = new Set(existing.map((row) => row.id));
        userIds = userIds.filter((id) => existingIds.has(id));
        if (userIds.length === 0) {
          return res.status(400).json({ error: 'Aucun destinataire valide.' });
        }
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + durationMinutes * 60_000).toISOString();

      const insertAlert = db.prepare(
        `INSERT INTO broadcast_alerts
          (message, duration_minutes, target_all, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const insertRecipient = db.prepare(
        'INSERT OR IGNORE INTO broadcast_alert_recipients (alert_id, user_id) VALUES (?, ?)',
      );

      const createAlert = db.transaction(() => {
        const result = insertAlert.run(
          message,
          durationMinutes,
          targetAll ? 1 : 0,
          req.user.id ?? null,
          now.toISOString(),
          expiresAt,
        );
        if (!targetAll) {
          for (const userId of userIds) {
            insertRecipient.run(result.lastInsertRowid, userId);
          }
        }
        return result.lastInsertRowid;
      });

      const alertId = createAlert();
      const row = db
        .prepare(
          `SELECT a.*, u.name AS created_by_name,
             (SELECT COUNT(*) FROM broadcast_alert_recipients r WHERE r.alert_id = a.id) AS recipient_count
           FROM broadcast_alerts a
           LEFT JOIN users u ON u.id = a.created_by
           WHERE a.id = ?`,
        )
        .get(alertId);
      try {
        await notifyBroadcastAlert({
          alertId,
          message,
          targetAll,
          userIds,
        });
      } catch (pushError) {
        logger.warn('⚠️ Push alerte diffusée ignoré:', pushError?.message);
      }
      res.status(201).json(serializeAlert(row));
    } catch (error) {
      logger.error('Erreur création alerte diffusée:', error);
      res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });

  // Annuler une alerte (admin)
  app.delete('/api/broadcast-alerts/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Identifiant invalide.' });
      }
      const existing = db.prepare('SELECT id FROM broadcast_alerts WHERE id = ?').get(id);
      if (!existing) {
        return res.status(404).json({ error: 'Alerte introuvable.' });
      }
      db.prepare(
        'UPDATE broadcast_alerts SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL',
      ).run(new Date().toISOString(), id);
      res.json({ success: true });
    } catch (error) {
      logger.error('Erreur annulation alerte diffusée:', error);
      res.status(500).json({ error: 'Erreur serveur interne' });
    }
  });
}
