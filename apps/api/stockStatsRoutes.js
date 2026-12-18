// ═══════════════════════════════════════════════════════════════
// Module Stock — Statistiques de stock
// Extrait de stockRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';

export function setupStockStatsRoutes(app, authenticateToken) {
  app.get('/api/stock/stats', authenticateToken, (req, res) => {
    try {
      const { stock_type } = req.query;
      const typeFilter = stock_type ? ' AND stock_type = ?' : '';
      const typeParams = stock_type ? [stock_type] : [];

      const totalItems = db
        .prepare(`SELECT COUNT(*) as count FROM stock_items WHERE is_active = 1${typeFilter}`)
        .get(...typeParams).count;
      const totalValue = db
        .prepare(
          `SELECT COALESCE(SUM(quantity * unit_price), 0) as value FROM stock_items WHERE is_active = 1${typeFilter}`,
        )
        .get(...typeParams).value;
      const lowStockCount = db
        .prepare(
          `SELECT COUNT(*) as count FROM stock_items WHERE is_active = 1 AND quantity <= min_quantity AND min_quantity > 0${typeFilter}`,
        )
        .get(...typeParams).count;
      const outOfStockCount = db
        .prepare(
          `SELECT COUNT(*) as count FROM stock_items WHERE is_active = 1 AND quantity = 0${typeFilter}`,
        )
        .get(...typeParams).count;
      const categoryCount = db
        .prepare('SELECT COUNT(*) as count FROM stock_categories')
        .get().count;

      const recentMovements = db
        .prepare(
          `
        SELECT sm.type, COUNT(*) as count, SUM(sm.quantity) as total_qty
        FROM stock_movements sm
        ${stock_type ? 'JOIN stock_items si2 ON sm.stock_item_id = si2.id' : ''}
        WHERE sm.created_at >= date('now', '-30 days')
        ${stock_type ? 'AND si2.stock_type = ?' : ''}
        GROUP BY sm.type
      `,
        )
        .all(...typeParams);

      const topMovedItems = db
        .prepare(
          `
        SELECT si.id, si.name, si.reference, COUNT(sm.id) as movement_count
        FROM stock_movements sm
        JOIN stock_items si ON sm.stock_item_id = si.id
        WHERE sm.created_at >= date('now', '-30 days')
        ${stock_type ? 'AND si.stock_type = ?' : ''}
        GROUP BY si.id
        ORDER BY movement_count DESC
        LIMIT 5
      `,
        )
        .all(...typeParams);

      const lowStockItems = db
        .prepare(
          `
        SELECT si.id, si.name, si.reference, si.quantity, si.min_quantity, si.unit,
          sc.name as category_name, sc.color as category_color
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        WHERE si.is_active = 1 AND si.quantity <= si.min_quantity AND si.min_quantity > 0
        ${stock_type ? 'AND si.stock_type = ?' : ''}
        ORDER BY (si.quantity * 1.0 / si.min_quantity) ASC
        LIMIT 10
      `,
        )
        .all(...typeParams);

      res.json({
        totalItems,
        totalValue,
        lowStockCount,
        outOfStockCount,
        categoryCount,
        recentMovements,
        topMovedItems,
        lowStockItems,
      });
    } catch (error) {
      logger.error('Erreur stats stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
