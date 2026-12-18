// ═══════════════════════════════════════════════════════════════
// Module Catalogue — Catalogue d'équipements
// Extrait de catalogRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import db, { addToHistory } from './database.js';
import logger from './logger.js';
import {
  catalogEquipmentSchema,
  catalogEquipmentUpdateSchema,
  catalogMatchReferencesSchema,
} from './schemas/catalog.js';
import { validate } from './schemas/imports.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const generateId = () => crypto.randomUUID();

export function setupCatalogRoutes(app, authenticateToken, requireWriteAccess) {
  // GET /api/catalog/equipment — Liste avec filtres
  app.get('/api/catalog/equipment', authenticateToken, (req, res) => {
    try {
      const {
        family,
        subfamily,
        category,
        search,
        location_zone,
        location_code,
        location_floor,
        limit,
        offset,
      } = req.query;
      let query = 'SELECT * FROM equipment_catalog WHERE 1=1';
      const params = [];

      if (family) {
        query += ' AND family = ?';
        params.push(family);
      }
      if (subfamily) {
        query += ' AND subfamily = ?';
        params.push(subfamily);
      }
      if (category) {
        query += ' AND category = ?';
        params.push(category);
      }
      if (location_zone) {
        query += ' AND location_zone = ?';
        params.push(location_zone);
      }
      if (location_code) {
        query += ' AND location_code = ?';
        params.push(location_code);
      }
      if (location_floor) {
        query += ' AND location_floor = ?';
        params.push(location_floor);
      }
      if (search) {
        query += ' AND (name LIKE ? OR reference LIKE ? OR family LIKE ? OR location_zone LIKE ?)';
        const s = `%${search}%`;
        params.push(s, s, s, s);
      }

      query += ' ORDER BY family, subfamily, name';

      if (limit) {
        query += ' LIMIT ?';
        params.push(parseInt(limit));
        if (offset) {
          query += ' OFFSET ?';
          params.push(parseInt(offset));
        }
      }

      const items = db.prepare(query).all(...params);

      // Compter le total pour la pagination
      let countQuery = 'SELECT COUNT(*) as total FROM equipment_catalog WHERE 1=1';
      const countParams = [];
      if (family) {
        countQuery += ' AND family = ?';
        countParams.push(family);
      }
      if (subfamily) {
        countQuery += ' AND subfamily = ?';
        countParams.push(subfamily);
      }
      if (category) {
        countQuery += ' AND category = ?';
        countParams.push(category);
      }
      if (location_zone) {
        countQuery += ' AND location_zone = ?';
        countParams.push(location_zone);
      }
      if (location_code) {
        countQuery += ' AND location_code = ?';
        countParams.push(location_code);
      }
      if (location_floor) {
        countQuery += ' AND location_floor = ?';
        countParams.push(location_floor);
      }
      if (search) {
        countQuery +=
          ' AND (name LIKE ? OR reference LIKE ? OR family LIKE ? OR location_zone LIKE ?)';
        const s = `%${search}%`;
        countParams.push(s, s, s, s);
      }
      const { total } = db.prepare(countQuery).get(...countParams);

      res.json({ items, total });
    } catch (error) {
      logger.error('GET /api/catalog/equipment error:', error);
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/catalog/equipment/match-references — Matching lot de références BP → catalogue
  app.post(
    '/api/catalog/equipment/match-references',
    authenticateToken,
    validate(catalogMatchReferencesSchema),
    (req, res) => {
      try {
        const { references } = req.body;
        // Recherche exacte + recherche partielle (sans tirets/espaces)
        const matches = {};
        const stmt = db.prepare(
          'SELECT id, reference, name, family, subfamily, category FROM equipment_catalog WHERE reference = ?',
        );
        const stmtLike = db.prepare(
          "SELECT id, reference, name, family, subfamily, category FROM equipment_catalog WHERE REPLACE(REPLACE(reference, '-', ''), ' ', '') = REPLACE(REPLACE(?, '-', ''), ' ', '') LIMIT 1",
        );

        for (const ref of references) {
          if (!ref) continue;
          const trimmed = ref.trim();
          let found = stmt.get(trimmed);
          if (!found) found = stmtLike.get(trimmed);
          if (found) {
            matches[ref] = {
              id: found.id,
              reference: found.reference,
              name: found.name,
              family: found.family,
              category: found.category,
            };
          }
        }
        res.json({ matches, total: references.length, matched: Object.keys(matches).length });
      } catch (error) {
        logger.error('POST /api/catalog/equipment/match-references error:', error);
        res.status(500).json({ success: false, error: 'Erreur matching références' });
      }
    },
  );

  // GET /api/catalog/equipment/zones — Données des zones de dépôt depuis depot-zones.json
  app.get('/api/catalog/equipment/zones', authenticateToken, (req, res) => {
    try {
      const zonesPath = join(__dirname, '..', '..', 'public', 'depot-zones.json');
      const data = JSON.parse(readFileSync(zonesPath, 'utf-8'));
      res.json(data);
    } catch (error) {
      logger.error('GET /api/catalog/equipment/zones error:', error);
      res.status(500).json({ success: false, error: 'Erreur chargement zones dépôt' });
    }
  });

  // GET /api/catalog/equipment/location-stats — Stats par zone
  app.get('/api/catalog/equipment/location-stats', authenticateToken, (req, res) => {
    try {
      const stats = db
        .prepare(
          `
        SELECT location_zone, location_floor, COUNT(*) as count
        FROM equipment_catalog
        WHERE location_zone IS NOT NULL
        GROUP BY location_zone, location_floor
        ORDER BY location_zone
      `,
        )
        .all();

      const unlocated = db
        .prepare('SELECT COUNT(*) as count FROM equipment_catalog WHERE location_zone IS NULL')
        .get();

      res.json({ stats, unlocated: unlocated.count });
    } catch (error) {
      logger.error('GET /api/catalog/equipment/location-stats error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/catalog/equipment/families — Familles distinctes
  app.get('/api/catalog/equipment/families', authenticateToken, (req, res) => {
    try {
      const families = db
        .prepare(
          'SELECT DISTINCT family FROM equipment_catalog WHERE family IS NOT NULL ORDER BY family',
        )
        .all();
      res.json(families.map((f) => f.family));
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/catalog/equipment/categories — Catégories distinctes
  app.get('/api/catalog/equipment/categories', authenticateToken, (req, res) => {
    try {
      const categories = db
        .prepare(
          'SELECT DISTINCT category FROM equipment_catalog WHERE category IS NOT NULL ORDER BY category',
        )
        .all();
      res.json(categories.map((c) => c.category));
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/catalog/equipment/:id
  app.get('/api/catalog/equipment/:id', authenticateToken, (req, res) => {
    try {
      const item = db.prepare('SELECT * FROM equipment_catalog WHERE id = ?').get(req.params.id);
      if (!item)
        return res.status(404).json({ success: false, error: 'Équipement catalogue non trouvé' });

      // Charger le flight-case par défaut si existant
      if (item.default_flightcase_id) {
        item.defaultFlightcase = db
          .prepare('SELECT * FROM flightcases WHERE id = ?')
          .get(item.default_flightcase_id);
      }

      res.json(item);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/catalog/equipment (admin)
  app.post(
    '/api/catalog/equipment',
    authenticateToken,
    requireWriteAccess,
    validate(catalogEquipmentSchema),
    (req, res) => {
      try {
        const {
          reference,
          name,
          family,
          subfamily,
          category,
          dimensions,
          weight,
          default_flightcase_id,
          metadata,
          location_depot,
          location_zone,
          location_code,
          location_floor,
        } = req.body;

        const id = generateId();
        const now = new Date().toISOString();

        db.prepare(
          `
        INSERT INTO equipment_catalog (id, reference, name, family, subfamily, category, dimensions, weight, default_flightcase_id, metadata, location_depot, location_zone, location_code, location_floor, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        ).run(
          id,
          reference || null,
          name,
          family || null,
          subfamily || null,
          category || null,
          dimensions ? JSON.stringify(dimensions) : null,
          weight || null,
          default_flightcase_id || null,
          metadata ? JSON.stringify(metadata) : null,
          location_depot || null,
          location_zone || null,
          location_code || null,
          location_floor || null,
          now,
          now,
        );

        addToHistory(
          'equipment_catalog',
          id,
          'create',
          { name, reference, family },
          req.user?.id,
          req.user?.name,
        );

        const created = db.prepare('SELECT * FROM equipment_catalog WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        if (error.message.includes('UNIQUE constraint')) {
          return res.status(409).json({ success: false, error: 'Référence déjà existante' });
        }
        logger.error('POST /api/catalog/equipment error:', error);
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/catalog/equipment/:id
  app.put(
    '/api/catalog/equipment/:id',
    authenticateToken,
    requireWriteAccess,
    validate(catalogEquipmentUpdateSchema),
    (req, res) => {
      try {
        const {
          reference,
          name,
          family,
          subfamily,
          category,
          dimensions,
          weight,
          default_flightcase_id,
          metadata,
          location_depot,
          location_zone,
          location_code,
          location_floor,
        } = req.body;
        const existing = db
          .prepare('SELECT * FROM equipment_catalog WHERE id = ?')
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Équipement catalogue non trouvé' });

        const now = new Date().toISOString();

        db.prepare(
          `
        UPDATE equipment_catalog SET
          reference = ?, name = ?, family = ?, subfamily = ?, category = ?,
          dimensions = ?, weight = ?, default_flightcase_id = ?, metadata = ?,
          location_depot = ?, location_zone = ?, location_code = ?, location_floor = ?,
          updated_at = ?
        WHERE id = ?
      `,
        ).run(
          reference ?? existing.reference,
          name ?? existing.name,
          family ?? existing.family,
          subfamily ?? existing.subfamily,
          category ?? existing.category,
          dimensions ? JSON.stringify(dimensions) : existing.dimensions,
          weight ?? existing.weight,
          default_flightcase_id ?? existing.default_flightcase_id,
          metadata ? JSON.stringify(metadata) : existing.metadata,
          location_depot !== undefined ? location_depot || null : existing.location_depot,
          location_zone !== undefined ? location_zone || null : existing.location_zone,
          location_code !== undefined ? location_code || null : existing.location_code,
          location_floor !== undefined ? location_floor || null : existing.location_floor,
          now,
          req.params.id,
        );

        addToHistory(
          'equipment_catalog',
          req.params.id,
          'update',
          req.body,
          req.user?.id,
          req.user?.name,
        );

        const updated = db
          .prepare('SELECT * FROM equipment_catalog WHERE id = ?')
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        if (error.message.includes('UNIQUE constraint')) {
          return res.status(409).json({ success: false, error: 'Référence déjà existante' });
        }
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/catalog/equipment/:id
  app.delete('/api/catalog/equipment/:id', authenticateToken, requireWriteAccess, (req, res) => {
    try {
      const existing = db
        .prepare('SELECT * FROM equipment_catalog WHERE id = ?')
        .get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Équipement catalogue non trouvé' });

      // Vérifier s'il est utilisé dans des réservations
      const usageCount = db
        .prepare('SELECT COUNT(*) as count FROM equipment_to_vehicle WHERE equipment_id = ?')
        .get(req.params.id);
      if (usageCount.count > 0) {
        return res.status(409).json({
          success: false,
          error: `Impossible de supprimer : utilisé dans ${usageCount.count} réservation(s)`,
        });
      }

      db.prepare('DELETE FROM equipment_catalog WHERE id = ?').run(req.params.id);
      addToHistory(
        'equipment_catalog',
        req.params.id,
        'delete',
        { name: existing.name },
        req.user?.id,
        req.user?.name,
      );

      res.json({ success: true, message: 'Équipement catalogue supprimé' });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}

// ============ FLIGHT-CASES ============
