// ═══════════════════════════════════════════════════════════════
// Module Planning — Articles BP et matching matériel
// Extrait de planning/blImportRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { bpItemMatchArticleSchema, bpItemMatchSchema } from '../schemas/planning.js';

export function setupBLImportBpRoutes(app, authenticateToken) {
  // ─── GET /api/planning/bp-items?affaire_id=AFxxxxx ───
  // Retourne les articles BP avec leur statut de matching matériel
  app.get('/api/planning/bp-items', authenticateToken, (req, res) => {
    try {
      const { affaire_id, bl_import_id } = req.query;
      let query = `
      SELECT bp.*, 
             eq.name AS catalog_name, eq.reference AS catalog_reference,
             COALESCE(b.name, eq.brand) AS catalog_family, eq.location AS catalog_zone,
             eq.location_depot AS catalog_depot,
             sa.designation AS supplier_article_name, sa.supplier_ref AS supplier_article_ref,
             si.name AS stock_item_name, si.reference AS stock_item_ref
      FROM bp_items bp
      LEFT JOIN equipment eq ON bp.equipment_id = eq.id
      LEFT JOIN brands b ON eq.brand_id = b.id
      LEFT JOIN supplier_articles sa ON bp.supplier_article_id = sa.id
      LEFT JOIN stock_items si ON bp.stock_item_id = si.id
      JOIN bl_imports bi ON bp.bl_import_id = bi.id
    `;
      const params = [];

      if (affaire_id) {
        query += ' WHERE bi.affaire_id = ?';
        params.push(affaire_id);
      } else if (bl_import_id) {
        query += ' WHERE bp.bl_import_id = ?';
        params.push(bl_import_id);
      }

      query += ' ORDER BY bp.section, bp.id';
      const items = db.prepare(query).all(...params);

      const matched = items.filter(
        (i) => i.match_status === 'matched' || i.match_status === 'manual',
      ).length;
      const materielItems = items.filter((i) => i.item_type !== 'article');
      const articleItems = items.filter((i) => i.item_type === 'article');
      res.json({
        items,
        total: items.length,
        matched,
        unmatched: items.length - matched,
        materiel_count: materielItems.length,
        article_count: articleItems.length,
        materiel_matched: materielItems.filter(
          (i) => i.match_status === 'matched' || i.match_status === 'manual',
        ).length,
        article_matched: articleItems.filter((i) => i.supplier_article_id || i.stock_item_id)
          .length,
      });
    } catch (error) {
      logger.error('GET /api/planning/bp-items error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── PUT /api/planning/bp-items/:id/match ───
  // Lier manuellement un article BP à un matériel
  app.put(
    '/api/planning/bp-items/:id/match',
    authenticateToken,
    requireNotReadOnly,
    validate(bpItemMatchSchema),
    (req, res) => {
      try {
        const { equipment_id } = req.body;
        const item = db.prepare('SELECT * FROM bp_items WHERE id = ?').get(req.params.id);
        if (!item) return res.status(404).json({ success: false, error: 'Article BP non trouvé' });

        if (equipment_id) {
          const eqItem = db.prepare('SELECT id FROM equipment WHERE id = ?').get(equipment_id);
          if (!eqItem)
            return res.status(404).json({ success: false, error: 'Matériel introuvable' });
          db.prepare(
            'UPDATE bp_items SET equipment_id = ?, match_status = ?, match_confidence = 1.0 WHERE id = ?',
          ).run(equipment_id, 'manual', req.params.id);
        } else {
          // Délier
          db.prepare(
            'UPDATE bp_items SET equipment_id = NULL, match_status = ?, match_confidence = 0 WHERE id = ?',
          ).run('unmatched', req.params.id);
        }

        const updated = db
          .prepare(
            `
      SELECT bp.*, eq.name AS catalog_name, eq.reference AS catalog_reference
      FROM bp_items bp LEFT JOIN equipment eq ON bp.equipment_id = eq.id
      WHERE bp.id = ?
    `,
          )
          .get(req.params.id);

        res.json(updated);
      } catch (error) {
        logger.error('PUT /api/planning/bp-items/:id/match error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PUT /api/planning/bp-items/:id/match-article ───
  // Lier manuellement un article BP (type='article') à un supplier_article ou stock_item
  app.put(
    '/api/planning/bp-items/:id/match-article',
    authenticateToken,
    requireNotReadOnly,
    validate(bpItemMatchArticleSchema),
    (req, res) => {
      try {
        const { supplier_article_id, stock_item_id } = req.body;
        const item = db.prepare('SELECT * FROM bp_items WHERE id = ?').get(req.params.id);
        if (!item) return res.status(404).json({ success: false, error: 'Article BP non trouvé' });

        if (supplier_article_id) {
          const sa = db
            .prepare('SELECT id FROM supplier_articles WHERE id = ?')
            .get(supplier_article_id);
          if (!sa)
            return res
              .status(404)
              .json({ success: false, error: 'Article fournisseur introuvable' });
          db.prepare(
            'UPDATE bp_items SET supplier_article_id = ?, stock_item_id = NULL WHERE id = ?',
          ).run(supplier_article_id, req.params.id);
        } else if (stock_item_id) {
          const si = db.prepare('SELECT id FROM stock_items WHERE id = ?').get(stock_item_id);
          if (!si)
            return res.status(404).json({ success: false, error: 'Article stock introuvable' });
          db.prepare(
            'UPDATE bp_items SET stock_item_id = ?, supplier_article_id = NULL WHERE id = ?',
          ).run(stock_item_id, req.params.id);
        } else {
          // Délier
          db.prepare(
            'UPDATE bp_items SET supplier_article_id = NULL, stock_item_id = NULL WHERE id = ?',
          ).run(req.params.id);
        }

        const updated = db
          .prepare(
            `
      SELECT bp.*, sa.designation AS supplier_article_name, sa.supplier_ref AS supplier_article_ref,
             si.name AS stock_item_name, si.reference AS stock_item_ref
      FROM bp_items bp
      LEFT JOIN supplier_articles sa ON bp.supplier_article_id = sa.id
      LEFT JOIN stock_items si ON bp.stock_item_id = si.id
      WHERE bp.id = ?
    `,
          )
          .get(req.params.id);

        res.json(updated);
      } catch (error) {
        logger.error('PUT /api/planning/bp-items/:id/match-article error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
