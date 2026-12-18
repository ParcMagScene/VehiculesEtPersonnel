// ═══════════════════════════════════════════════════════════════
// Module Stock — Articles de stock
// Extrait de stockRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db, { addToHistory } from './database.js';
import logger from './logger.js';

export function setupStockItemsRoutes(app, authenticateToken, requireAdmin) {
  // Liste des articles avec filtres
  app.get('/api/stock/items', authenticateToken, (req, res) => {
    try {
      const { search, category_id, low_stock, active_only, supplier_id, stock_type } = req.query;
      let query = `
        SELECT si.*, 
          COALESCE(sc.name, pc.name) as category_name,
          COALESCE(sc.color, pc.color) as category_color,
          COALESCE(sc.icon, pc.icon) as category_icon,
          s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE 1=1
      `;
      const params = [];

      if (stock_type) {
        query += ' AND si.stock_type = ?';
        params.push(stock_type);
      }
      if (search) {
        query += ' AND (si.name LIKE ? OR si.reference LIKE ? OR si.description LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      if (category_id) {
        query += ' AND si.category_id = ?';
        params.push(category_id);
      }
      if (low_stock === 'true') {
        query += ' AND si.quantity <= si.min_quantity AND si.min_quantity > 0';
      }
      if (active_only !== 'false') {
        query += ' AND si.is_active = 1';
      }
      if (supplier_id) {
        query += ' AND si.supplier_id = ?';
        params.push(supplier_id);
      }

      query += ' ORDER BY si.name ASC';
      const items = db.prepare(query).all(...params);
      res.json(items);
    } catch (error) {
      logger.error('Erreur liste articles stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Détail d'un article
  app.get('/api/stock/items/:id', authenticateToken, (req, res) => {
    try {
      const item = db
        .prepare(
          `
        SELECT si.*, 
          COALESCE(sc.name, pc.name) as category_name, COALESCE(sc.color, pc.color) as category_color,
          s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE si.id = ?
      `,
        )
        .get(req.params.id);
      if (!item) return res.status(404).json({ success: false, error: 'Article non trouvé' });
      res.json(item);
    } catch (error) {
      logger.error('Erreur détail article stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Créer un article
  app.post('/api/stock/items', authenticateToken, requireAdmin, (req, res) => {
    try {
      const {
        reference,
        name,
        description,
        category_id,
        unit,
        unit_price,
        sell_price,
        quantity,
        min_quantity,
        location,
        supplier_id,
        notes,
        photo,
        stock_type,
        location_depot,
        location_zone,
        location_floor,
      } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'Le nom est requis' });

      // Auto-generate reference if not provided
      const prefix = stock_type === 'sav' ? 'SAV' : 'STK';
      let ref = reference;
      if (!ref) {
        const last = db
          .prepare(
            'SELECT reference FROM stock_items WHERE reference LIKE ? ORDER BY reference DESC LIMIT 1',
          )
          .get(`${prefix}-%`);
        const num = last ? parseInt(last.reference.replace(`${prefix}-`, ''), 10) + 1 : 1;
        ref = `${prefix}-${String(num).padStart(5, '0')}`;
      }

      const result = db
        .prepare(
          `
        INSERT INTO stock_items (reference, name, description, category_id, unit, unit_price, sell_price, quantity, min_quantity, location, supplier_id, notes, photo, stock_type, location_depot, location_zone, location_floor)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          ref,
          name,
          description || null,
          category_id || null,
          unit || 'u',
          unit_price || 0,
          sell_price || 0,
          quantity || 0,
          min_quantity || 0,
          location || null,
          supplier_id || null,
          notes || null,
          photo || null,
          stock_type || 'vente',
          location_depot || '',
          location_zone || '',
          location_floor || '',
        );

      // Log initial movement if quantity > 0
      if (quantity > 0) {
        db.prepare(
          `
          INSERT INTO stock_movements (stock_item_id, type, quantity, previous_quantity, new_quantity, reason, user_id, user_name)
          VALUES (?, 'in', ?, 0, ?, 'Stock initial', ?, ?)
        `,
        ).run(result.lastInsertRowid, quantity, quantity, req.user.id, req.user.name);
      }

      addToHistory(
        'stock_item',
        result.lastInsertRowid,
        'create',
        { name, reference: ref, quantity },
        req.user.id,
        req.user.name,
      );

      const item = db
        .prepare(
          `
        SELECT si.*, COALESCE(sc.name, pc.name) as category_name, COALESCE(sc.color, pc.color) as category_color, s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE si.id = ?
      `,
        )
        .get(result.lastInsertRowid);

      res.status(201).json(item);
    } catch (error) {
      if (error.message?.includes('UNIQUE constraint')) {
        return res.status(400).json({ success: false, error: 'Cette référence existe déjà' });
      }
      logger.error('Erreur création article stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Modifier un article
  app.put('/api/stock/items/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const {
        reference,
        name,
        description,
        category_id,
        unit,
        unit_price,
        sell_price,
        quantity,
        min_quantity,
        location,
        supplier_id,
        notes,
        photo,
        is_active,
        stock_type,
        location_depot,
        location_zone,
        location_floor,
      } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'Le nom est requis' });

      const existing = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Article non trouvé' });

      // If quantity changed, create a movement record
      const newQty = quantity !== undefined ? Number(quantity) : existing.quantity;
      if (newQty !== existing.quantity) {
        const diff = newQty - existing.quantity;
        db.prepare(
          `
          INSERT INTO stock_movements (stock_item_id, type, quantity, previous_quantity, new_quantity, reason, user_id, user_name)
          VALUES (?, ?, ?, ?, ?, 'Ajustement manuel', ?, ?)
        `,
        ).run(
          req.params.id,
          diff > 0 ? 'in' : 'adjustment',
          Math.abs(diff),
          existing.quantity,
          newQty,
          req.user.id,
          req.user.name,
        );
      }

      db.prepare(
        `
        UPDATE stock_items SET reference = ?, name = ?, description = ?, category_id = ?, unit = ?, 
          unit_price = ?, sell_price = ?, quantity = ?, min_quantity = ?, location = ?, 
          supplier_id = ?, notes = ?, photo = ?, is_active = ?, 
          stock_type = ?, location_depot = ?, location_zone = ?, location_floor = ?,
          updated_at = CURRENT_TIMESTAMP 
        WHERE id = ?
      `,
      ).run(
        reference || existing.reference,
        name,
        description || null,
        category_id || null,
        unit || 'u',
        unit_price || 0,
        sell_price || 0,
        newQty,
        min_quantity ?? existing.min_quantity,
        location || null,
        supplier_id || null,
        notes || null,
        photo || existing.photo,
        is_active !== undefined ? is_active : 1,
        stock_type || existing.stock_type || 'vente',
        location_depot !== undefined ? location_depot || '' : existing.location_depot || '',
        location_zone !== undefined ? location_zone || '' : existing.location_zone || '',
        location_floor !== undefined ? location_floor || '' : existing.location_floor || '',
        req.params.id,
      );

      addToHistory(
        'stock_item',
        req.params.id,
        'update',
        { name, quantity: newQty },
        req.user.id,
        req.user.name,
      );

      const item = db
        .prepare(
          `
        SELECT si.*, COALESCE(sc.name, pc.name) as category_name, COALESCE(sc.color, pc.color) as category_color, s.name as supplier_name
        FROM stock_items si
        LEFT JOIN stock_categories sc ON si.category_id = sc.id
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        LEFT JOIN suppliers s ON si.supplier_id = s.id
        WHERE si.id = ?
      `,
        )
        .get(req.params.id);
      res.json(item);
    } catch (error) {
      if (error.message?.includes('UNIQUE constraint')) {
        return res.status(400).json({ success: false, error: 'Cette référence existe déjà' });
      }
      logger.error('Erreur modification article stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Supprimer un article
  app.delete('/api/stock/items/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const item = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(req.params.id);
      if (!item) return res.status(404).json({ success: false, error: 'Article non trouvé' });

      addToHistory(
        'stock_item',
        req.params.id,
        'delete',
        { name: item.name, reference: item.reference },
        req.user.id,
        req.user.name,
      );
      db.prepare('DELETE FROM stock_items WHERE id = ?').run(req.params.id);
      res.json({ success: true });
    } catch (error) {
      logger.error('Erreur suppression article stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}

// ═══════════════════════════════════════════════════════════════
// Mouvements de Stock
// ═══════════════════════════════════════════════════════════════
