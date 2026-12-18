// ═══════════════════════════════════════════════════════════════
// Module Inventaire — Comptages, alertes, statistiques, ABC et exports
// Extrait de inventoryRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { inventoryCountSchema } from './schemas/inventory.js';

export function setupInventoryStatsRoutes(app, authenticate) {
  // ────────────────────────────────────────
  // COMPTAGE INVENTAIRE
  // ────────────────────────────────────────

  // POST /api/inventory/count — Enregistrer un comptage
  app.post(
    '/api/inventory/count',
    authenticate,
    requireNotReadOnly,
    validate(inventoryCountSchema),
    (req, res) => {
      try {
        const { items } = req.body;
        // items = [{ stock_item_id, counted_qty }, ...]

        const updateItem = db.prepare(`
        UPDATE stock_items SET last_counted_at = datetime('now'), last_counted_qty = ? WHERE id = ?
      `);
        const insertMovement = db.prepare(`
        INSERT INTO stock_movements (stock_item_id, type, quantity, previous_quantity, new_quantity, reason, user_id, user_name)
        VALUES (?, 'adjustment', ?, ?, ?, ?, ?, ?)
      `);
        const insertAnomaly = db.prepare(`
        INSERT INTO inventory_anomalies (stock_item_id, type, severity, description, expected_value, actual_value, deviation_pct)
        VALUES (?, 'stock_drift', ?, ?, ?, ?, ?)
      `);

        const doCount = db.transaction((entries) => {
          const results = [];
          for (const { stock_item_id, counted_qty } of entries) {
            const item = db
              .prepare('SELECT id, name, quantity FROM stock_items WHERE id = ?')
              .get(stock_item_id);
            if (!item) continue;

            const diff = counted_qty - item.quantity;
            updateItem.run(counted_qty, stock_item_id);

            if (diff !== 0) {
              // Ajuster le stock
              db.prepare(
                'UPDATE stock_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
              ).run(counted_qty, stock_item_id);

              insertMovement.run(
                stock_item_id,
                diff,
                item.quantity,
                counted_qty,
                `Comptage inventaire (écart: ${diff > 0 ? '+' : ''}${diff})`,
                req.user?.id,
                req.user?.name || 'Système',
              );

              // Si écart > 10%, créer une anomalie
              const pct = item.quantity > 0 ? Math.abs((diff / item.quantity) * 100) : 100;
              if (pct > 10) {
                insertAnomaly.run(
                  stock_item_id,
                  pct > 50 ? 'critical' : pct > 25 ? 'high' : 'medium',
                  `Écart inventaire: attendu ${item.quantity}, compté ${counted_qty} (${diff > 0 ? '+' : ''}${diff})`,
                  item.quantity,
                  counted_qty,
                  Math.round(pct * 100) / 100,
                );
              }

              results.push({
                id: stock_item_id,
                name: item.name,
                previous: item.quantity,
                counted: counted_qty,
                diff,
              });
            } else {
              results.push({
                id: stock_item_id,
                name: item.name,
                previous: item.quantity,
                counted: counted_qty,
                diff: 0,
              });
            }
          }
          return results;
        });

        const results = doCount(items);
        res.json({
          counted: results.length,
          adjustments: results.filter((r) => r.diff !== 0).length,
          details: results,
        });
      } catch (err) {
        logger.error('POST /api/inventory/count:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ────────────────────────────────────────
  // ALERTES STOCK BAS
  // ────────────────────────────────────────

  // GET /api/inventory/alerts — Articles sous seuil
  app.get('/api/inventory/alerts', authenticate, (req, res) => {
    try {
      const alerts = db
        .prepare(
          `
        SELECT si.*, 
               COALESCE(sc.name, pc.name) as category_name,
               COALESCE(sc.color, pc.color) as category_color,
               COALESCE(sc.icon, pc.icon) as category_icon,
               il.name as location_name, il.code as location_code,
               s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN inventory_locations il ON si.depot_id = il.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE si.is_active = 1 
          AND si.min_quantity > 0 
          AND si.quantity <= si.min_quantity
        ORDER BY (si.quantity / NULLIF(si.min_quantity, 0)) ASC
      `,
        )
        .all();

      res.json(alerts);
    } catch (err) {
      logger.error('GET /api/inventory/alerts:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ────────────────────────────────────────
  // STATISTIQUES AVANCÉES
  // ────────────────────────────────────────

  // GET /api/inventory/stats — Stats globales inventaire
  app.get('/api/inventory/stats', authenticate, (req, res) => {
    try {
      // Vérifier le cache (5 min)
      const cached = db
        .prepare(
          `
        SELECT data FROM inventory_stats_cache 
        WHERE cache_key = 'global_stats' AND expires_at > datetime('now')
      `,
        )
        .get();
      if (cached) return res.json(JSON.parse(cached.data));

      const totalItems = db
        .prepare('SELECT COUNT(*) as c FROM stock_items WHERE is_active = 1')
        .get().c;
      const totalValue = db
        .prepare(
          'SELECT COALESCE(SUM(unit_price * quantity), 0) as v FROM stock_items WHERE is_active = 1',
        )
        .get().v;
      const lowStock = db
        .prepare(
          'SELECT COUNT(*) as c FROM stock_items WHERE is_active = 1 AND min_quantity > 0 AND quantity <= min_quantity',
        )
        .get().c;
      const zeroStock = db
        .prepare('SELECT COUNT(*) as c FROM stock_items WHERE is_active = 1 AND quantity = 0')
        .get().c;
      const categories = db.prepare('SELECT COUNT(*) as c FROM stock_categories').get().c;
      const locations = db
        .prepare('SELECT COUNT(*) as c FROM inventory_locations WHERE is_active = 1')
        .get().c;
      const openAnomalies = db
        .prepare("SELECT COUNT(*) as c FROM inventory_anomalies WHERE status = 'open'")
        .get().c;
      const priceEntries = db.prepare('SELECT COUNT(*) as c FROM inventory_price_history').get().c;

      // Mouvements derniers 30 jours
      const movements30d = db
        .prepare(
          `
        SELECT type, COUNT(*) as c, COALESCE(SUM(ABS(quantity)), 0) as qty
        FROM stock_movements 
        WHERE created_at >= datetime('now', '-30 days')
        GROUP BY type
      `,
        )
        .all();

      // Top 10 articles par valeur
      const topByValue = db
        .prepare(
          `
        SELECT id, name, reference, unit_price, quantity, (unit_price * quantity) as total_value
        FROM stock_items WHERE is_active = 1
        ORDER BY total_value DESC LIMIT 10
      `,
        )
        .all();

      // Répartition ABC
      const abcDistribution = db
        .prepare(
          `
        SELECT abc_class, COUNT(*) as count, COALESCE(SUM(unit_price * quantity), 0) as value
        FROM stock_items WHERE is_active = 1
        GROUP BY abc_class
      `,
        )
        .all();

      // Répartition par dépôt
      const byDepot = db
        .prepare(
          `
        SELECT il.depot_number, il.name as depot_name, COUNT(si.id) as items, COALESCE(SUM(si.quantity), 0) as total_qty
        FROM stock_items si
        LEFT JOIN inventory_locations il ON si.depot_id = il.id
        WHERE si.is_active = 1
        GROUP BY il.depot_number
      `,
        )
        .all();

      const stats = {
        summary: {
          totalItems,
          totalValue: Math.round(totalValue * 100) / 100,
          lowStock,
          zeroStock,
          categories,
          locations,
          openAnomalies,
          priceEntries,
        },
        movements30d,
        topByValue,
        abcDistribution,
        byDepot,
        computed_at: new Date().toISOString(),
      };

      // Cacher 5 minutes
      db.prepare(
        `
        INSERT OR REPLACE INTO inventory_stats_cache (cache_key, data, computed_at, expires_at)
        VALUES ('global_stats', ?, datetime('now'), datetime('now', '+5 minutes'))
      `,
      ).run(JSON.stringify(stats));

      res.json(stats);
    } catch (err) {
      logger.error('GET /api/inventory/stats:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/inventory/stats/refresh — Forcer le recalcul
  app.post('/api/inventory/stats/refresh', authenticate, requireNotReadOnly, (req, res) => {
    try {
      db.prepare("DELETE FROM inventory_stats_cache WHERE cache_key = 'global_stats'").run();
      res.json({ success: true, message: 'Cache invalidé' });
    } catch (_err) {
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ────────────────────────────────────────
  // CLASSIFICATION ABC
  // ────────────────────────────────────────

  // POST /api/inventory/abc-classify — Recalculer classification ABC
  app.post('/api/inventory/abc-classify', authenticate, requireNotReadOnly, (req, res) => {
    try {
      const items = db
        .prepare(
          `
        SELECT id, unit_price, quantity, (unit_price * quantity) as value
        FROM stock_items WHERE is_active = 1
        ORDER BY value DESC
      `,
        )
        .all();

      const totalValue = items.reduce((s, i) => s + i.value, 0);
      if (totalValue === 0) return res.json({ classified: 0 });

      let cumulative = 0;
      const update = db.prepare('UPDATE stock_items SET abc_class = ? WHERE id = ?');

      const classify = db.transaction(() => {
        let a = 0,
          b = 0,
          c = 0;
        for (const item of items) {
          cumulative += item.value;
          const pct = cumulative / totalValue;
          const cls = pct <= 0.8 ? 'A' : pct <= 0.95 ? 'B' : 'C';
          update.run(cls, item.id);
          if (cls === 'A') a++;
          else if (cls === 'B') b++;
          else c++;
        }
        return { a, b, c, total: items.length };
      });

      const result = classify();
      // Invalider le cache
      db.prepare("DELETE FROM inventory_stats_cache WHERE cache_key = 'global_stats'").run();

      res.json({
        classified: result.total,
        distribution: { A: result.a, B: result.b, C: result.c },
      });
    } catch (err) {
      logger.error('POST /api/inventory/abc-classify:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ────────────────────────────────────────
  // EXPORTS
  // ────────────────────────────────────────

  // GET /api/inventory/export/csv — Export CSV inventaire complet
  app.get('/api/inventory/export/csv', authenticate, (req, res) => {
    try {
      const items = db
        .prepare(
          `
        SELECT si.*, 
               COALESCE(sc.name, pc.name) as category_name,
               il.name as location_name, il.code as location_code,
               s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN inventory_locations il ON si.depot_id = il.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE si.is_active = 1
        ORDER BY si.name
      `,
        )
        .all();

      const headers = [
        'Référence',
        'Nom',
        'Catégorie',
        'Emplacement',
        'Fournisseur',
        'Quantité',
        'Unité',
        'Prix HT',
        'Prix Vente',
        'Valeur Stock',
        'Seuil Min',
        'Classe ABC',
        'Marque',
        'Modèle',
        'Code-barres',
      ];
      const rows = items.map((i) => [
        i.reference || '',
        i.name || '',
        i.category_name || '',
        i.location_name || '',
        i.supplier_name || '',
        i.quantity ?? 0,
        i.unit || 'u',
        i.unit_price ?? 0,
        i.sell_price ?? 0,
        Math.round((i.unit_price || 0) * (i.quantity || 0) * 100) / 100,
        i.min_quantity ?? 0,
        i.abc_class || 'C',
        i.brand || '',
        i.model || '',
        i.barcode || '',
      ]);

      const escapeCSV = (v) => {
        const s = String(v);
        return s.includes(',') || s.includes('"') || s.includes('\n')
          ? `"${s.replace(/"/g, '""')}"`
          : s;
      };
      const csv = [headers.join(','), ...rows.map((r) => r.map(escapeCSV).join(','))].join('\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="inventaire_${new Date().toISOString().slice(0, 10)}.csv"`,
      );
      res.send('\uFEFF' + csv); // BOM pour Excel
    } catch (err) {
      logger.error('GET /api/inventory/export/csv:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/inventory/export/json — Export JSON
  app.get('/api/inventory/export/json', authenticate, (req, res) => {
    try {
      const items = db
        .prepare(
          `
        SELECT si.*, 
               COALESCE(sc.name, pc.name) as category_name,
               il.name as location_name,
               s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN inventory_locations il ON si.depot_id = il.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE si.is_active = 1
        ORDER BY si.name
      `,
        )
        .all();

      res.setHeader(
        'Content-Disposition',
        `attachment; filename="inventaire_${new Date().toISOString().slice(0, 10)}.json"`,
      );
      res.json({ exported_at: new Date().toISOString(), count: items.length, items });
    } catch (err) {
      logger.error('GET /api/inventory/export/json:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
