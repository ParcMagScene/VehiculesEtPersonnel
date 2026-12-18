// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel — Routes catégories (GET/POST/PUT/DELETE
// /api/equipment-categories, GET /api/equipment-categories/tree).
// Extrait de equipmentRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, equipmentTreeCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { setCacheControl } from './middleware/cacheControl.js';

// ============ CATÉGORIES ============

export function setupEquipmentCategoriesRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/equipment-categories
  // [PERF Phase 4.P] Cache HTTP 1h (private) — catégories quasi-statiques,
  // invalidées côté serveur sur POST/PUT/DELETE via equipmentTreeCache.
  app.get('/api/equipment-categories', authenticateToken, setCacheControl(3600), (req, res) => {
    try {
      const categories = db
        .prepare('SELECT * FROM equipment_categories ORDER BY level, name')
        .all();
      res.json(categories);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/equipment-categories/tree — hiérarchie complète
  // [PERF Sprint 3] Construction O(n) via Map<parent_id, children[]> au lieu de
  // 2 .filter() imbriqués (O(n²) sur n catégories : ~150 actuellement, mais croissance).
  // [S2-3] Cache 5 min — invalidé sur POST/PUT/DELETE /api/equipment-categories
  app.get(
    '/api/equipment-categories/tree',
    authenticateToken,
    setCacheControl(3600),
    cacheMiddleware(equipmentTreeCache, () => 'tree'),
    (req, res) => {
      try {
        const all = db.prepare('SELECT * FROM equipment_categories ORDER BY name').all();

        // Index 1 passe : parent_id -> liste d'enfants
        const byParent = new Map();
        for (const c of all) {
          const k = c.parent_id == null ? '__root__' : c.parent_id;
          let bucket = byParent.get(k);
          if (!bucket) {
            bucket = [];
            byParent.set(k, bucket);
          }
          bucket.push(c);
        }

        const families = all.filter((c) => c.level === 'family');
        const tree = families.map((f) => ({
          ...f,
          children: (byParent.get(f.id) || [])
            .filter((sf) => sf.level === 'subfamily')
            .map((sf) => ({
              ...sf,
              children: (byParent.get(sf.id) || []).filter((cat) => cat.level === 'category'),
            })),
        }));
        res.json(tree);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // POST /api/equipment-categories (admin)
  app.post('/api/equipment-categories', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { name, icon, color, description, parent_id, level } = req.body;
      if (!name) return res.status(400).json({ success: false, error: 'Nom requis' });

      const result = db
        .prepare(
          'INSERT INTO equipment_categories (name, icon, color, description, parent_id, level) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          name,
          icon || '📦',
          color || '#6366f1',
          description || null,
          parent_id || null,
          level || 'category',
        );

      equipmentTreeCache.clear();
      res
        .status(201)
        .json({ id: result.lastInsertRowid, name, icon, color, description, parent_id, level });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // PUT /api/equipment-categories/:id (admin)
  app.put('/api/equipment-categories/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const exists = db
        .prepare('SELECT id FROM equipment_categories WHERE id = ?')
        .get(req.params.id);
      if (!exists) return res.status(404).json({ success: false, error: 'Catégorie non trouvée' });

      const { name, icon, color, description, parent_id, level } = req.body;
      db.prepare(
        'UPDATE equipment_categories SET name = ?, icon = ?, color = ?, description = ?, parent_id = ?, level = ? WHERE id = ?',
      ).run(name, icon, color, description, parent_id || null, level || 'category', req.params.id);
      equipmentTreeCache.clear();
      const saved = db
        .prepare('SELECT * FROM equipment_categories WHERE id = ?')
        .get(req.params.id);
      res.json({ success: true, ...(saved || {}) });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // DELETE /api/equipment-categories/:id (admin)
  app.delete('/api/equipment-categories/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      // Vérification existence (cf. AUDIT-MUTATIONS-BACKEND-2026-05-18 §4.1)
      const exists = db
        .prepare('SELECT id FROM equipment_categories WHERE id = ?')
        .get(req.params.id);
      if (!exists) return res.status(404).json({ success: false, error: 'Catégorie non trouvée' });

      // Vérifier qu'aucun équipement n'utilise cette catégorie
      const count = db
        .prepare('SELECT COUNT(*) as c FROM equipment WHERE category_id = ?')
        .get(req.params.id);
      if (count.c > 0) {
        return res
          .status(400)
          .json({ success: false, error: `${count.c} équipement(s) utilisent cette catégorie` });
      }
      db.prepare('DELETE FROM equipment_categories WHERE id = ?').run(req.params.id);
      equipmentTreeCache.clear();
      res.json({ success: true });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
