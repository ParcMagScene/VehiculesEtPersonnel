// ═══════════════════════════════════════════════════════════════
// Module Inventaire — Historique des prix et moteur de prix
// Extrait de inventoryRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import { analyzePrices } from './inventoryPriceHelpers.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { priceBatchSchema, priceFusionSchema, priceSchema } from './schemas/inventory.js';

export function setupInventoryPriceRoutes(app, authenticate) {
  // ────────────────────────────────────────
  // HISTORIQUE PRIX
  // ────────────────────────────────────────

  // GET /api/inventory/prices/:itemId — Historique prix d'un article
  app.get('/api/inventory/prices/:itemId', authenticate, (req, res) => {
    try {
      const prices = db
        .prepare(
          `
        SELECT ph.*, s.name as supplier_name 
        FROM inventory_price_history ph
        LEFT JOIN suppliers s ON ph.supplier_id = s.id
        WHERE ph.stock_item_id = ?
        ORDER BY ph.created_at DESC
      `,
        )
        .all(req.params.itemId);
      res.json(prices);
    } catch (err) {
      logger.error('GET /api/inventory/prices:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/inventory/prices — Ajouter un prix
  app.post(
    '/api/inventory/prices',
    authenticate,
    requireNotReadOnly,
    validate(priceSchema),
    (req, res) => {
      try {
        const {
          stock_item_id,
          supplier_id,
          source,
          price_ht,
          currency,
          quantity_break,
          valid_from,
          valid_to,
          reference,
        } = req.body;

        const result = db
          .prepare(
            `
        INSERT INTO inventory_price_history (stock_item_id, supplier_id, source, price_ht, currency, quantity_break, valid_from, valid_to, reference)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            stock_item_id,
            supplier_id,
            source || 'manual',
            price_ht,
            currency || 'EUR',
            quantity_break || 1,
            valid_from,
            valid_to,
            reference,
          );

        res
          .status(201)
          .json(
            db
              .prepare('SELECT * FROM inventory_price_history WHERE id = ?')
              .get(result.lastInsertRowid),
          );
      } catch (err) {
        logger.error('POST /api/inventory/prices:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ────────────────────────────────────────
  // MOTEUR DE PRIX INTELLIGENT
  // ────────────────────────────────────────

  // GET /api/inventory/price-engine/:itemId — Analyse prix complète
  app.get('/api/inventory/price-engine/:itemId', authenticate, (req, res) => {
    try {
      const item = db
        .prepare('SELECT id, name, reference, unit_price FROM stock_items WHERE id = ?')
        .get(req.params.itemId);
      if (!item) return res.status(404).json({ success: false, error: 'Article non trouvé' });

      const priceEntries = db
        .prepare(
          `
        SELECT * FROM inventory_price_history 
        WHERE stock_item_id = ?
        ORDER BY created_at DESC
      `,
        )
        .all(req.params.itemId);

      const analysis = analyzePrices(priceEntries);

      res.json({
        item: {
          id: item.id,
          name: item.name,
          reference: item.reference,
          current_price: item.unit_price,
        },
        analysis,
      });
    } catch (err) {
      logger.error('GET /api/inventory/price-engine:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/inventory/price-engine/batch — Analyse prix en masse
  app.post(
    '/api/inventory/price-engine/batch',
    authenticate,
    requireNotReadOnly,
    validate(priceBatchSchema),
    (req, res) => {
      try {
        const { item_ids } = req.body;

        const sanitizedIds = item_ids.filter((id) => Number.isInteger(Number(id))).slice(0, 100);
        const placeholders = sanitizedIds.map(() => '?').join(',');

        const allPrices = db
          .prepare(
            `
        SELECT * FROM inventory_price_history 
        WHERE stock_item_id IN (${placeholders})
        ORDER BY stock_item_id, created_at DESC
      `,
          )
          .all(...sanitizedIds);

        // Grouper par item
        const grouped = {};
        for (const p of allPrices) {
          if (!grouped[p.stock_item_id]) grouped[p.stock_item_id] = [];
          grouped[p.stock_item_id].push(p);
        }

        const results = {};
        for (const id of sanitizedIds) {
          results[id] = analyzePrices(grouped[id] || []);
        }

        res.json(results);
      } catch (err) {
        logger.error('POST /api/inventory/price-engine/batch:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/inventory/price-engine/fusion — Fusion multi-sources
  app.post(
    '/api/inventory/price-engine/fusion',
    authenticate,
    requireNotReadOnly,
    validate(priceFusionSchema),
    (req, res) => {
      try {
        const { stock_item_id, prices } = req.body;

        const insert = db.prepare(`
        INSERT INTO inventory_price_history (stock_item_id, supplier_id, source, price_ht, reference)
        VALUES (?, ?, ?, ?, ?)
      `);

        const insertMany = db.transaction((entries) => {
          for (const e of entries) {
            insert.run(
              stock_item_id,
              e.supplier_id || null,
              e.source || 'import',
              e.price_ht,
              e.reference || null,
            );
          }
        });
        insertMany(prices);

        // Recalculer après insertion
        const allPrices = db
          .prepare(
            'SELECT * FROM inventory_price_history WHERE stock_item_id = ? ORDER BY created_at DESC',
          )
          .all(stock_item_id);
        const analysis = analyzePrices(allPrices);

        // Si confiance > 70, mettre à jour le prix de l'article
        if (analysis.confidence >= 70 && analysis.recommended_price > 0) {
          db.prepare(
            'UPDATE stock_items SET unit_price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          ).run(analysis.recommended_price, stock_item_id);
        }

        res.json({ inserted: prices.length, analysis });
      } catch (err) {
        logger.error('POST /api/inventory/price-engine/fusion:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );
}
