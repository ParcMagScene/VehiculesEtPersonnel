// ═══════════════════════════════════════════════════════════════
// Module Inventaire — Anomalies de prix
// Extrait de inventoryRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import { computeIQR } from './inventoryPriceHelpers.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { anomalyUpdateSchema } from './schemas/inventory.js';

export function setupInventoryAnomalyRoutes(app, authenticate) {
  // ────────────────────────────────────────
  // ANOMALIES
  // ────────────────────────────────────────

  // GET /api/inventory/anomalies — Liste des anomalies
  app.get('/api/inventory/anomalies', authenticate, (req, res) => {
    try {
      const { status, severity, type } = req.query;
      let sql = `SELECT a.*, si.name as item_name, si.reference as item_reference
                 FROM inventory_anomalies a
                 LEFT JOIN stock_items si ON a.stock_item_id = si.id
                 WHERE 1=1`;
      const params = [];
      if (status) {
        sql += ' AND a.status = ?';
        params.push(status);
      }
      if (severity) {
        sql += ' AND a.severity = ?';
        params.push(severity);
      }
      if (type) {
        sql += ' AND a.type = ?';
        params.push(type);
      }
      sql += ' ORDER BY a.created_at DESC';

      res.json(db.prepare(sql).all(...params));
    } catch (err) {
      logger.error('GET /api/inventory/anomalies:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/inventory/anomalies/:id — Résoudre/ignorer anomalie
  app.put(
    '/api/inventory/anomalies/:id',
    authenticate,
    requireNotReadOnly,
    validate(anomalyUpdateSchema),
    (req, res) => {
      try {
        const { status } = req.body;

        const updates =
          status === 'resolved'
            ? { resolved_by: req.user?.id, resolved_at: new Date().toISOString() }
            : {};

        db.prepare(
          `UPDATE inventory_anomalies SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?`,
        ).run(status, updates.resolved_by || null, updates.resolved_at || null, req.params.id);

        res.json(db.prepare('SELECT * FROM inventory_anomalies WHERE id = ?').get(req.params.id));
      } catch (err) {
        logger.error('PUT /api/inventory/anomalies/:id:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/inventory/anomalies/detect — Lancer la détection automatique
  app.post('/api/inventory/anomalies/detect', authenticate, requireNotReadOnly, (req, res) => {
    try {
      const detected = [];
      const insertAnomaly = db.prepare(`
        INSERT INTO inventory_anomalies (stock_item_id, type, severity, description, expected_value, actual_value, deviation_pct)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      // 1. Détection anomalies de prix (IQR outliers)
      const items = db
        .prepare(
          `
        SELECT si.id, si.name, si.unit_price FROM stock_items si
        WHERE si.is_active = 1 AND si.unit_price > 0
      `,
        )
        .all();

      for (const item of items) {
        const prices = db
          .prepare('SELECT price_ht FROM inventory_price_history WHERE stock_item_id = ?')
          .all(item.id);
        if (prices.length < 3) continue;

        const values = prices.map((p) => p.price_ht);
        const iqr = computeIQR(values);
        if (!iqr) continue;

        if (item.unit_price < iqr.lowerFence || item.unit_price > iqr.upperFence) {
          const deviation =
            iqr.median > 0 ? ((item.unit_price - iqr.median) / iqr.median) * 100 : 0;
          // Éviter les doublons
          const existing = db
            .prepare(
              `
            SELECT id FROM inventory_anomalies 
            WHERE stock_item_id = ? AND type = 'price_outlier' AND status = 'open'
          `,
            )
            .get(item.id);

          if (!existing) {
            insertAnomaly.run(
              item.id,
              'price_outlier',
              Math.abs(deviation) > 100 ? 'critical' : Math.abs(deviation) > 50 ? 'high' : 'medium',
              `Prix actuel ${item.unit_price}€ hors IQR [${iqr.lowerFence.toFixed(2)}, ${iqr.upperFence.toFixed(2)}]`,
              iqr.median,
              item.unit_price,
              Math.round(deviation * 100) / 100,
            );
            detected.push({ type: 'price_outlier', item: item.name });
          }
        }
      }

      // 2. Détection écarts de stock (quantity < 0 ou incohérence)
      const negatives = db
        .prepare(
          `
        SELECT id, name, quantity FROM stock_items WHERE quantity < 0 AND is_active = 1
      `,
        )
        .all();

      for (const item of negatives) {
        const existing = db
          .prepare(
            `
          SELECT id FROM inventory_anomalies 
          WHERE stock_item_id = ? AND type = 'stock_drift' AND status = 'open'
        `,
          )
          .get(item.id);
        if (!existing) {
          insertAnomaly.run(
            item.id,
            'stock_drift',
            'high',
            `Stock négatif: ${item.quantity}`,
            0,
            item.quantity,
            null,
          );
          detected.push({ type: 'stock_drift', item: item.name });
        }
      }

      res.json({ detected_count: detected.length, anomalies: detected });
    } catch (err) {
      logger.error('POST /api/inventory/anomalies/detect:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
