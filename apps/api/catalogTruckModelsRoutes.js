// ═══════════════════════════════════════════════════════════════
// Module Catalogue — Modèles de camions
// Extrait de catalogRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import db, { addToHistory } from './database.js';
import logger from './logger.js';
import { truckModelSchema, truckModelUpdateSchema } from './schemas/catalog.js';
import { validate } from './schemas/imports.js';

const generateId = () => crypto.randomUUID();

export function setupTruckModelsRoutes(app, authenticateToken, requireWriteAccess) {
  // GET /api/trucks/models
  app.get('/api/trucks/models', authenticateToken, (req, res) => {
    try {
      const { type, search } = req.query;
      let query = 'SELECT * FROM truck_models WHERE 1=1';
      const params = [];

      if (type) {
        query += ' AND type = ?';
        params.push(type);
      }
      if (search) {
        query += ' AND (name LIKE ? OR internal_code LIKE ?)';
        const s = `%${search}%`;
        params.push(s, s);
      }

      query += ' ORDER BY type, name';
      const items = db.prepare(query).all(...params);
      res.json(items);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/trucks/models/:id
  app.get('/api/trucks/models/:id', authenticateToken, (req, res) => {
    try {
      const item = db.prepare('SELECT * FROM truck_models WHERE id = ?').get(req.params.id);
      if (!item)
        return res.status(404).json({ success: false, error: 'Modèle de camion non trouvé' });
      res.json(item);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/trucks/models
  app.post(
    '/api/trucks/models',
    authenticateToken,
    requireWriteAccess,
    validate(truckModelSchema),
    (req, res) => {
      try {
        const { name, type, internal_code, dimensions, axle_config, metadata } = req.body;

        const id = generateId();
        const now = new Date().toISOString();

        db.prepare(
          `
        INSERT INTO truck_models (id, name, type, internal_code, dimensions, axle_config, metadata, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        ).run(
          id,
          name,
          type || null,
          internal_code || null,
          dimensions ? JSON.stringify(dimensions) : null,
          axle_config ? JSON.stringify(axle_config) : null,
          metadata ? JSON.stringify(metadata) : null,
          now,
          now,
        );

        addToHistory('truck_model', id, 'create', { name, type }, req.user?.id, req.user?.name);

        const created = db.prepare('SELECT * FROM truck_models WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/trucks/models/:id
  app.put(
    '/api/trucks/models/:id',
    authenticateToken,
    requireWriteAccess,
    validate(truckModelUpdateSchema),
    (req, res) => {
      try {
        const { name, type, internal_code, dimensions, axle_config, metadata } = req.body;
        const existing = db.prepare('SELECT * FROM truck_models WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Modèle de camion non trouvé' });

        const now = new Date().toISOString();

        db.prepare(
          `
        UPDATE truck_models SET
          name = ?, type = ?, internal_code = ?, dimensions = ?,
          axle_config = ?, metadata = ?, updated_at = ?
        WHERE id = ?
      `,
        ).run(
          name ?? existing.name,
          type ?? existing.type,
          internal_code ?? existing.internal_code,
          dimensions ? JSON.stringify(dimensions) : existing.dimensions,
          axle_config ? JSON.stringify(axle_config) : existing.axle_config,
          metadata ? JSON.stringify(metadata) : existing.metadata,
          now,
          req.params.id,
        );

        addToHistory(
          'truck_model',
          req.params.id,
          'update',
          req.body,
          req.user?.id,
          req.user?.name,
        );

        const updated = db.prepare('SELECT * FROM truck_models WHERE id = ?').get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/trucks/models/:id
  app.delete('/api/trucks/models/:id', authenticateToken, requireWriteAccess, (req, res) => {
    try {
      const existing = db.prepare('SELECT * FROM truck_models WHERE id = ?').get(req.params.id);
      if (!existing)
        return res.status(404).json({ success: false, error: 'Modèle de camion non trouvé' });

      db.prepare('DELETE FROM truck_models WHERE id = ?').run(req.params.id);
      addToHistory(
        'truck_model',
        req.params.id,
        'delete',
        { name: existing.name },
        req.user?.id,
        req.user?.name,
      );

      res.json({ success: true, message: 'Modèle de camion supprimé' });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}

// ============ ÉQUIPEMENTS ATTACHÉS AUX RÉSERVATIONS ============
