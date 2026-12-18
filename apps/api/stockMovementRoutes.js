// ═══════════════════════════════════════════════════════════════
// Module Stock — Mouvements de stock
// Extrait de stockRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';

export function setupStockMovementsRoutes(app, authenticateToken, requireAdmin) {
  // Créer un mouvement (entrée, sortie, ajustement, retour)
  app.post('/api/stock/movements', authenticateToken, requireAdmin, (req, res) => {
    try {
      const {
        stock_item_id,
        type,
        quantity,
        reason,
        reference,
        linked_entity_type,
        linked_entity_id,
      } = req.body;
      if (!stock_item_id || !type || !quantity) {
        return res
          .status(400)
          .json({ success: false, error: 'Article, type et quantité sont requis' });
      }
      if (!['in', 'out', 'adjustment', 'return'].includes(type)) {
        return res
          .status(400)
          .json({ success: false, error: 'Type invalide (in, out, adjustment, return)' });
      }

      const createMovement = db.transaction(() => {
        const item = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(stock_item_id);
        if (!item) {
          const err = new Error('STOCK_ITEM_NOT_FOUND');
          err.code = 'STOCK_ITEM_NOT_FOUND';
          throw err;
        }

        const qty = Math.abs(Number(quantity));
        let newQuantity;

        if (type === 'in' || type === 'return') {
          newQuantity = item.quantity + qty;
        } else if (type === 'out') {
          if (qty > item.quantity) {
            const err = new Error('INSUFFICIENT_STOCK');
            err.code = 'INSUFFICIENT_STOCK';
            err.available = item.quantity;
            throw err;
          }
          newQuantity = item.quantity - qty;
        } else {
          // adjustment — quantity est la nouvelle valeur absolue
          newQuantity = qty;
        }

        const movResult = db
          .prepare(
            `
          INSERT INTO stock_movements (stock_item_id, type, quantity, previous_quantity, new_quantity, reason, reference, linked_entity_type, linked_entity_id, user_id, user_name)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
          )
          .run(
            stock_item_id,
            type,
            qty,
            item.quantity,
            newQuantity,
            reason || null,
            reference || null,
            linked_entity_type || null,
            linked_entity_id || null,
            req.user.id,
            req.user.name,
          );

        db.prepare(
          'UPDATE stock_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        ).run(newQuantity, stock_item_id);

        const movement = db
          .prepare('SELECT * FROM stock_movements WHERE id = ?')
          .get(movResult.lastInsertRowid);
        return { movement, item };
      });

      const { movement, item } = createMovement();
      res.status(201).json({ ...movement, item_name: item.name, item_reference: item.reference });
    } catch (error) {
      if (error?.code === 'STOCK_ITEM_NOT_FOUND') {
        return res.status(404).json({ success: false, error: 'Article non trouvé' });
      }
      if (error?.code === 'INSUFFICIENT_STOCK') {
        return res.status(400).json({
          success: false,
          error: `Stock insuffisant (disponible: ${error.available})`,
        });
      }
      logger.error('Erreur mouvement stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Historique des mouvements
  app.get('/api/stock/movements', authenticateToken, (req, res) => {
    try {
      const { stock_item_id, type, limit = 100, offset = 0, date_from, date_to } = req.query;
      let query = `
        SELECT sm.*, si.name as item_name, si.reference as item_reference, si.unit as item_unit
        FROM stock_movements sm
        JOIN stock_items si ON sm.stock_item_id = si.id
        WHERE 1=1
      `;
      const params = [];

      if (stock_item_id) {
        query += ' AND sm.stock_item_id = ?';
        params.push(stock_item_id);
      }
      if (type) {
        query += ' AND sm.type = ?';
        params.push(type);
      }
      if (date_from) {
        query += ' AND sm.created_at >= ?';
        params.push(date_from);
      }
      if (date_to) {
        query += ' AND sm.created_at <= ?';
        params.push(date_to + ' 23:59:59');
      }

      query += ' ORDER BY sm.created_at DESC LIMIT ? OFFSET ?';
      params.push(Number(limit), Number(offset));

      const movements = db.prepare(query).all(...params);
      const total = db
        .prepare(
          `
        SELECT COUNT(*) as count FROM stock_movements sm WHERE 1=1
        ${stock_item_id ? 'AND sm.stock_item_id = ?' : ''}
        ${type ? 'AND sm.type = ?' : ''}
      `,
        )
        .get(...params.slice(0, (stock_item_id ? 1 : 0) + (type ? 1 : 0)));

      res.json({ movements, total: total.count });
    } catch (error) {
      logger.error('Erreur historique mouvements stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
