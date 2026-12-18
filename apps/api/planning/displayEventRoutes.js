// ═══════════════════════════════════════════════════════════════
// Module Planning — Événements d'affichage dynamique
// Extrait de planningRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { displayEventCreateSchema, displayEventUpdateSchema } from '../schemas/planning.js';

// ═══════════════════════════════════════════════
// VALIDATION — Dates & Heures
// ═══════════════════════════════════════════════

const DATE_RE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function isValidDate(str) {
  return typeof str === 'string' && DATE_RE.test(str);
}

function isValidTime(str) {
  return typeof str === 'string' && TIME_RE.test(str);
}

function findOperationForAffaire(operationId, affaireNum) {
  if (operationId == null || !affaireNum) return null;
  return db
    .prepare(
      `SELECT operation.id, operation.bl_import_id
       FROM affaire_operations operation
       JOIN affaires affaire ON affaire.id = operation.affaire_id
       WHERE operation.id = ? AND affaire.numero_affaire = ?`,
    )
    .get(operationId, affaireNum);
}

export function setupDisplayEventRoutes(app, authenticateToken) {
  // ─── GET /api/planning/display-events ───
  // Liste avec filtres optionnels : date, dateFrom, dateTo, type, category, affaire_id
  // Enrichit chaque événement avec nom/client de l'affaire liée (LEFT JOIN)
  app.get('/api/planning/display-events', authenticateToken, (req, res) => {
    try {
      let query = `SELECT dde.*, a.nom AS affaire_nom, a.client AS affaire_client, a.type AS affaire_type,
        p.first_name AS assigned_person_first_name, p.last_name AS assigned_person_last_name
        FROM dynamic_display_events dde
        LEFT JOIN affaires a ON dde.affaire_id = a.numero_affaire
        LEFT JOIN persons p ON p.id = dde.assigned_person_id
        WHERE 1=1`;
      const params = [];

      if (req.query.date) {
        query += ' AND dde.date = ?';
        params.push(req.query.date);
      }
      if (req.query.dateFrom) {
        query += ' AND dde.date >= ?';
        params.push(req.query.dateFrom);
      }
      if (req.query.dateTo) {
        query += ' AND dde.date <= ?';
        params.push(req.query.dateTo);
      }
      if (req.query.type) {
        query += ' AND dde.type = ?';
        params.push(req.query.type);
      }
      if (req.query.category) {
        query += ' AND dde.category = ?';
        params.push(req.query.category);
      }
      if (req.query.affaire_id) {
        query += ' AND dde.affaire_id = ?';
        params.push(req.query.affaire_id);
      }

      query += ' ORDER BY dde.date DESC, dde.created_at DESC';

      const events = db.prepare(query).all(...params);
      res.json(events);
    } catch (error) {
      logger.error('GET /api/planning/display-events error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/planning/display-events/:id ───
  app.get('/api/planning/display-events/:id', authenticateToken, (req, res) => {
    try {
      const event = db
        .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
        .get(req.params.id);
      if (!event) return res.status(404).json({ success: false, error: 'Événement non trouvé' });
      res.json(event);
    } catch (error) {
      logger.error('GET /api/planning/display-events/:id error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── POST /api/planning/display-events ───
  app.post(
    '/api/planning/display-events',
    authenticateToken,
    requireNotReadOnly,
    validate(displayEventCreateSchema),
    (req, res) => {
      try {
        const {
          affaire_id,
          bl_import_id,
          operation_id,
          type,
          category,
          date,
          period,
          time,
          comment,
          client,
          location,
        } = req.body;

        if (!type || !category || !date) {
          return res
            .status(400)
            .json({ success: false, error: 'Champs obligatoires : type, category, date' });
        }
        if (!isValidDate(date)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format date invalide (attendu YYYY-MM-DD)' });
        }
        if (time && !isValidTime(time)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format heure invalide (attendu HH:mm)' });
        }

        const operation =
          operation_id != null ? findOperationForAffaire(operation_id, affaire_id) : null;
        if (operation_id != null && !operation) {
          return res.status(400).json({
            success: false,
            error: "L'opération sélectionnée n'appartient pas à cette affaire",
          });
        }
        if (
          operation &&
          bl_import_id != null &&
          String(bl_import_id) !== String(operation.bl_import_id)
        ) {
          return res.status(400).json({
            success: false,
            error: "Le bon de livraison ne correspond pas à l'opération sélectionnée",
          });
        }

        const id = crypto.randomUUID().replace(/-/g, '');

        const stmt = db.prepare(`
        INSERT INTO dynamic_display_events (id, affaire_id, bl_import_id, operation_id, type, category, date, period, time, comment, client, location, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `);

        stmt.run(
          id,
          affaire_id || null,
          operation ? operation.bl_import_id : bl_import_id || null,
          operation_id || null,
          type,
          category,
          date,
          period || null,
          time || null,
          comment || '',
          client || '',
          location || '',
          req.user.id,
        );

        const created = db.prepare('SELECT * FROM dynamic_display_events WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        logger.error('POST /api/planning/display-events error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PUT /api/planning/display-events/:id ───
  app.put(
    '/api/planning/display-events/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(displayEventUpdateSchema),
    (req, res) => {
      try {
        const existing = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Événement non trouvé' });

        const {
          affaire_id,
          bl_import_id,
          operation_id,
          type,
          category,
          date,
          period,
          time,
          comment,
          client,
          location,
          visible,
        } = req.body;

        if (date && !isValidDate(date)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format date invalide (attendu YYYY-MM-DD)' });
        }
        if (time && !isValidTime(time)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format heure invalide (attendu HH:mm)' });
        }

        const nextAffaireId = affaire_id !== undefined ? affaire_id : existing.affaire_id;
        const nextOperationId = operation_id !== undefined ? operation_id : existing.operation_id;
        const operation =
          nextOperationId != null ? findOperationForAffaire(nextOperationId, nextAffaireId) : null;
        if (nextOperationId != null && !operation) {
          return res.status(400).json({
            success: false,
            error: "L'opération sélectionnée n'appartient pas à cette affaire",
          });
        }
        if (
          operation &&
          bl_import_id != null &&
          String(bl_import_id) !== String(operation.bl_import_id)
        ) {
          return res.status(400).json({
            success: false,
            error: "Le bon de livraison ne correspond pas à l'opération sélectionnée",
          });
        }
        const nextBlImportId = operation
          ? operation.bl_import_id
          : (bl_import_id ?? existing.bl_import_id);

        const stmt = db.prepare(`
        UPDATE dynamic_display_events
        SET affaire_id = ?, bl_import_id = ?, operation_id = ?, type = ?, category = ?, date = ?, period = ?, time = ?, comment = ?, client = ?, location = ?, visible = ?, modified_by = ?, modified_at = datetime('now')
        WHERE id = ?
      `);

        stmt.run(
          nextAffaireId,
          nextBlImportId,
          nextOperationId,
          type || existing.type,
          category || existing.category,
          date || existing.date,
          period !== undefined ? period : existing.period,
          time !== undefined ? time : existing.time,
          comment !== undefined ? comment : existing.comment,
          client !== undefined ? client : existing.client,
          location !== undefined ? location : existing.location,
          visible !== undefined ? (visible ? 1 : 0) : (existing.visible ?? 1),
          req.user.id,
          req.params.id,
        );

        const updated = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error('PUT /api/planning/display-events/:id error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── DELETE /api/planning/display-events/:id ───
  app.delete(
    '/api/planning/display-events/:id',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const existing = db
          .prepare('SELECT * FROM dynamic_display_events WHERE id = ?')
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Événement non trouvé' });

        db.prepare('DELETE FROM dynamic_display_events WHERE id = ?').run(req.params.id);
        res.json({ success: true, message: 'Événement supprimé' });
      } catch (error) {
        logger.error('DELETE /api/planning/display-events/:id error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
