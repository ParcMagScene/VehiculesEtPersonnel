// ═══════════════════════════════════════════════════════════════
// Module Catalogue — Flight-cases
// Extrait de catalogRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { flightcaseSchema, flightcaseUpdateSchema } from './schemas/catalog.js';
import { validate } from './schemas/imports.js';

const generateId = () => crypto.randomUUID();

export function setupFlightcasesRoutes(app, authenticateToken, requireWriteAccess) {
  // GET /api/flightcases
  app.get('/api/flightcases', authenticateToken, (req, res) => {
    try {
      const { category, search } = req.query;
      let query = 'SELECT * FROM flightcases WHERE 1=1';
      const params = [];

      if (category) {
        query += ' AND category = ?';
        params.push(category);
      }
      if (search) {
        query += ' AND (name LIKE ? OR internal_code LIKE ?)';
        const s = `%${search}%`;
        params.push(s, s);
      }

      query += ' ORDER BY category, name';
      const items = db.prepare(query).all(...params);
      res.json(items);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/flightcases/:id
  app.get('/api/flightcases/:id', authenticateToken, (req, res) => {
    try {
      const item = db.prepare('SELECT * FROM flightcases WHERE id = ?').get(req.params.id);
      if (!item) return res.status(404).json({ success: false, error: 'Flight-case non trouvé' });
      res.json(item);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/flightcases
  app.post(
    '/api/flightcases',
    authenticateToken,
    requireWriteAccess,
    validate(flightcaseSchema),
    (req, res) => {
      try {
        const { name, internal_code, dimensions, capacity, category, texture, metadata } = req.body;

        const id = generateId();
        const now = new Date().toISOString();

        db.prepare(
          `
        INSERT INTO flightcases (id, name, internal_code, dimensions, capacity, category, texture, metadata, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        ).run(
          id,
          name,
          internal_code || null,
          dimensions ? JSON.stringify(dimensions) : null,
          capacity || 1,
          category || null,
          texture || null,
          metadata ? JSON.stringify(metadata) : null,
          now,
          now,
        );

        addToHistory(
          'flightcase',
          id,
          'create',
          { name, internal_code },
          req.user?.id,
          req.user?.name,
        );

        const created = db.prepare('SELECT * FROM flightcases WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/flightcases/:id
  app.put(
    '/api/flightcases/:id',
    authenticateToken,
    requireWriteAccess,
    validate(flightcaseUpdateSchema),
    (req, res) => {
      try {
        const { name, internal_code, dimensions, capacity, category, texture, metadata } = req.body;
        const existing = db.prepare('SELECT * FROM flightcases WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Flight-case non trouvé' });

        const now = new Date().toISOString();

        db.prepare(
          `
        UPDATE flightcases SET
          name = ?, internal_code = ?, dimensions = ?, capacity = ?,
          category = ?, texture = ?, metadata = ?, updated_at = ?
        WHERE id = ?
      `,
        ).run(
          name ?? existing.name,
          internal_code ?? existing.internal_code,
          dimensions ? JSON.stringify(dimensions) : existing.dimensions,
          capacity ?? existing.capacity,
          category ?? existing.category,
          texture ?? existing.texture,
          metadata ? JSON.stringify(metadata) : existing.metadata,
          now,
          req.params.id,
        );

        addToHistory('flightcase', req.params.id, 'update', req.body, req.user?.id, req.user?.name);

        const updated = db.prepare('SELECT * FROM flightcases WHERE id = ?').get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/flightcases/:id
  app.delete('/api/flightcases/:id', authenticateToken, requireWriteAccess, (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM flightcases WHERE id = ?').get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Flight-case non trouvé' });

      // Vérifier si utilisé dans des réservations
      const usageCount = db
        .prepare('SELECT COUNT(*) as count FROM equipment_to_vehicle WHERE flightcase_id = ?')
        .get(req.params.id);
      if (usageCount.count > 0) {
        return res.status(409).json({
          success: false,
          error: `Impossible de supprimer : utilisé dans ${usageCount.count} réservation(s)`,
        });
      }

      // Détacher du catalogue
      db.prepare(
        'UPDATE equipment_catalog SET default_flightcase_id = NULL WHERE default_flightcase_id = ?',
      ).run(req.params.id);

      db.prepare('DELETE FROM flightcases WHERE id = ?').run(req.params.id);
      addToHistory(
        'flightcase',
        req.params.id,
        'delete',
        { name: existing.name },
        req.user?.id,
        req.user?.name,
      );

      res.json({ success: true, message: 'Flight-case supprimé' });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}

// ============ MODÈLES DE CAMIONS ============
