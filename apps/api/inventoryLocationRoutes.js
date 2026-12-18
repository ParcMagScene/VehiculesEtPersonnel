// ═══════════════════════════════════════════════════════════════
// Module Inventaire — Emplacements multi-dépôts
// Extrait de inventoryRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { locationSchema, locationUpdateSchema } from './schemas/inventory.js';

export function setupInventoryLocationRoutes(app, authenticate) {
  // ────────────────────────────────────────
  // EMPLACEMENTS (LOCATIONS MULTI-DÉPÔTS)
  // ────────────────────────────────────────

  // GET /api/inventory/locations — Liste tous les emplacements
  app.get('/api/inventory/locations', authenticate, (req, res) => {
    try {
      const { depot, type, active } = req.query;
      let sql = 'SELECT * FROM inventory_locations WHERE 1=1';
      const params = [];
      if (depot) {
        sql += ' AND depot_number = ?';
        params.push(depot);
      }
      if (type) {
        sql += ' AND type = ?';
        params.push(type);
      }
      if (active !== undefined) {
        sql += ' AND is_active = ?';
        params.push(active === 'true' ? 1 : 0);
      }
      sql += ' ORDER BY depot_number, name';
      res.json(db.prepare(sql).all(...params));
    } catch (err) {
      logger.error('GET /api/inventory/locations:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/inventory/locations — Créer un emplacement
  app.post(
    '/api/inventory/locations',
    authenticate,
    requireNotReadOnly,
    validate(locationSchema),
    (req, res) => {
      try {
        const {
          name,
          code,
          depot_number,
          type,
          zone,
          floor,
          capacity,
          address,
          gps_lat,
          gps_lon,
          parent_id,
        } = req.body;

        const result = db
          .prepare(
            `
        INSERT INTO inventory_locations (name, code, depot_number, type, zone, floor, capacity, address, gps_lat, gps_lon, parent_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            name,
            code,
            depot_number || 1,
            type || 'storage',
            zone,
            floor,
            capacity,
            address,
            gps_lat,
            gps_lon,
            parent_id,
          );

        const loc = db
          .prepare('SELECT * FROM inventory_locations WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json(loc);
      } catch (err) {
        if (err.message.includes('UNIQUE'))
          return res.status(409).json({ success: false, error: 'Code emplacement déjà utilisé' });
        logger.error('POST /api/inventory/locations:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/inventory/locations/:id — Modifier un emplacement
  app.put(
    '/api/inventory/locations/:id',
    authenticate,
    requireNotReadOnly,
    validate(locationUpdateSchema),
    (req, res) => {
      try {
        const {
          name,
          code,
          depot_number,
          type,
          zone,
          floor,
          capacity,
          address,
          gps_lat,
          gps_lon,
          parent_id,
          is_active,
        } = req.body;
        const existing = db
          .prepare('SELECT * FROM inventory_locations WHERE id = ?')
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Emplacement non trouvé' });

        db.prepare(
          `
        UPDATE inventory_locations SET name=?, code=?, depot_number=?, type=?, zone=?, floor=?, capacity=?, 
        address=?, gps_lat=?, gps_lon=?, parent_id=?, is_active=?, updated_at=CURRENT_TIMESTAMP WHERE id=?
      `,
        ).run(
          name || existing.name,
          code || existing.code,
          depot_number ?? existing.depot_number,
          type || existing.type,
          zone ?? existing.zone,
          floor ?? existing.floor,
          capacity ?? existing.capacity,
          address ?? existing.address,
          gps_lat ?? existing.gps_lat,
          gps_lon ?? existing.gps_lon,
          parent_id ?? existing.parent_id,
          is_active ?? existing.is_active,
          req.params.id,
        );

        res.json(db.prepare('SELECT * FROM inventory_locations WHERE id = ?').get(req.params.id));
      } catch (err) {
        logger.error('PUT /api/inventory/locations/:id:', err.message);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/inventory/locations/:id
  app.delete('/api/inventory/locations/:id', authenticate, requireNotReadOnly, (req, res) => {
    try {
      const usage = db
        .prepare('SELECT COUNT(*) as c FROM stock_items WHERE depot_id = ?')
        .get(req.params.id);
      if (usage.c > 0)
        return res
          .status(409)
          .json({ success: false, error: `${usage.c} article(s) utilisent cet emplacement` });

      const result = db.prepare('DELETE FROM inventory_locations WHERE id = ?').run(req.params.id);
      if (!result.changes) return res.status(404).json({ success: false, error: 'Non trouvé' });
      res.json({ success: true });
    } catch (err) {
      logger.error('DELETE /api/inventory/locations/:id:', err.message);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
