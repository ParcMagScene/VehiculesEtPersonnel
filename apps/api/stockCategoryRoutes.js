// ═══════════════════════════════════════════════════════════════
// Module Stock — Catégories de stock
// Extrait de stockRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { setCacheControl } from './middleware/cacheControl.js';

export function setupStockCategoriesRoutes(app, authenticateToken, requireAdmin) {
  // Liste des catégories
  // [PERF Phase 4.P] Cache HTTP 1h — référence stable.
  app.get('/api/stock/categories', authenticateToken, setCacheControl(3600), (req, res) => {
    try {
      const categories = db
        .prepare(
          `
        SELECT sc.*, 
          (SELECT COUNT(*) FROM stock_items WHERE category_id = sc.id) as item_count,
          pc.name as parent_name
        FROM stock_categories sc
        LEFT JOIN stock_categories pc ON sc.parent_id = pc.id
        ORDER BY sc.name ASC
      `,
        )
        .all();
      res.json(categories);
    } catch (error) {
      logger.error('Erreur liste catégories stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Créer une catégorie
  app.post('/api/stock/categories', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, description, parent_id, color, icon } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'Le nom est requis' });

      const result = db
        .prepare(
          'INSERT INTO stock_categories (name, description, parent_id, color, icon) VALUES (?, ?, ?, ?, ?)',
        )
        .run(name, description || null, parent_id || null, color || '#6366f1', icon || '📦');

      const category = db
        .prepare('SELECT * FROM stock_categories WHERE id = ?')
        .get(result.lastInsertRowid);
      res.status(201).json(category);
    } catch (error) {
      logger.error('Erreur création catégorie stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Modifier une catégorie
  app.put('/api/stock/categories/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, description, parent_id, color, icon } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'Le nom est requis' });

      db.prepare(
        'UPDATE stock_categories SET name = ?, description = ?, parent_id = ?, color = ?, icon = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).run(
        name,
        description || null,
        parent_id || null,
        color || '#6366f1',
        icon || '📦',
        req.params.id,
      );

      const category = db.prepare('SELECT * FROM stock_categories WHERE id = ?').get(req.params.id);
      if (!category)
        return res.status(404).json({ success: false, error: 'Catégorie non trouvée' });
      res.json(category);
    } catch (error) {
      logger.error('Erreur modification catégorie stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // Supprimer une catégorie
  app.delete('/api/stock/categories/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const exists = db.prepare('SELECT id FROM stock_categories WHERE id = ?').get(req.params.id);
      if (!exists) return res.status(404).json({ success: false, error: 'Catégorie non trouvée' });

      const itemCount = db
        .prepare('SELECT COUNT(*) as count FROM stock_items WHERE category_id = ?')
        .get(req.params.id);
      if (itemCount.count > 0) {
        return res.status(400).json({
          success: false,
          error: `Impossible de supprimer : ${itemCount.count} article(s) dans cette catégorie`,
        });
      }
      const childCount = db
        .prepare('SELECT COUNT(*) as count FROM stock_categories WHERE parent_id = ?')
        .get(req.params.id);
      if (childCount.count > 0) {
        return res.status(400).json({
          success: false,
          error: `Impossible de supprimer : ${childCount.count} sous-catégorie(s) liée(s)`,
        });
      }
      db.prepare('DELETE FROM stock_categories WHERE id = ?').run(req.params.id);
      res.json({ success: true });
    } catch (error) {
      logger.error('Erreur suppression catégorie stock:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}

// ═══════════════════════════════════════════════════════════════
// Articles Stock
// ═══════════════════════════════════════════════════════════════
