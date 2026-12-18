// ═══════════════════════════════════════════════════════════════
// Module Planning — Affectations multiples du personnel (planning_assignments)
// Extrait de planningRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import { invalidateOnSuccess, personnelPlanningCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { planningAssignmentSchema } from '../schemas/planning.js';

export function setupAssignmentRoutes(app, authenticateToken) {
  // ═══════════════════════════════════════════════
  // MULTI-AFFECTATION PERSONNEL (planning_assignments)
  // ═══════════════════════════════════════════════

  // GET /api/planning/planning-assignments?entity_type=affaire&entity_ids=AF123,AF456
  // ou ?entity_type=display_event&entity_ids=abc,def
  // ou sans filtre → tous
  app.get('/api/planning/planning-assignments', authenticateToken, (req, res) => {
    try {
      let query = `
        SELECT pa.*, p.first_name, p.last_name
        FROM planning_assignments pa
        LEFT JOIN persons p ON p.id = pa.person_id
        WHERE 1=1
      `;
      const params = [];
      if (req.query.entity_type) {
        query += ' AND pa.entity_type = ?';
        params.push(req.query.entity_type);
      }
      if (req.query.entity_ids) {
        const ids = req.query.entity_ids.split(',');
        query += ` AND pa.entity_id IN (${ids.map(() => '?').join(',')})`;
        params.push(...ids);
      }
      query += ' ORDER BY pa.created_at ASC';
      const rows = db.prepare(query).all(...params);
      res.json(rows);
    } catch (error) {
      logger.error('GET /api/planning/planning-assignments error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/planning/planning-assignments
  // Body: { entity_type, entity_id, person_id }
  app.post(
    '/api/planning/planning-assignments',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    validate(planningAssignmentSchema),
    (req, res) => {
      try {
        const { entity_type, entity_id, person_id } = req.body;
        const id = crypto.randomUUID().replace(/-/g, '');
        db.prepare(
          `
        INSERT OR IGNORE INTO planning_assignments (id, entity_type, entity_id, person_id)
        VALUES (?, ?, ?, ?)
      `,
        ).run(id, entity_type, entity_id, person_id);
        // Retourner toutes les affectations pour cette entité
        const assignments = db
          .prepare(
            `
        SELECT pa.*, p.first_name, p.last_name
        FROM planning_assignments pa
        LEFT JOIN persons p ON p.id = pa.person_id
        WHERE pa.entity_type = ? AND pa.entity_id = ?
        ORDER BY pa.created_at ASC
      `,
          )
          .all(entity_type, entity_id);
        res.json(assignments);
      } catch (error) {
        logger.error('POST /api/planning/planning-assignments error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/planning/planning-assignments/:id
  app.delete(
    '/api/planning/planning-assignments/:id',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const row = db
          .prepare('SELECT * FROM planning_assignments WHERE id = ?')
          .get(req.params.id);
        if (!row) return res.status(404).json({ success: false, error: 'Affectation non trouvée' });
        db.transaction(() => {
          db.prepare('DELETE FROM planning_assignments WHERE id = ?').run(req.params.id);
          if (row.entity_type === 'task') {
            db.prepare(
              'UPDATE task_assignments SET person_id = NULL WHERE id = ? AND person_id = ?',
            ).run(row.entity_id, row.person_id);
          }
        })();
        // Retourner les affectations restantes pour cette entité
        const assignments = db
          .prepare(
            `
        SELECT pa.*, p.first_name, p.last_name
        FROM planning_assignments pa
        LEFT JOIN persons p ON p.id = pa.person_id
        WHERE pa.entity_type = ? AND pa.entity_id = ?
        ORDER BY pa.created_at ASC
      `,
          )
          .all(row.entity_type, row.entity_id);
        res.json(assignments);
      } catch (error) {
        logger.error('DELETE /api/planning/planning-assignments error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/planning/planning-assignments/entity/:type/:id — supprimer toutes les affectations d'une entité
  app.delete(
    '/api/planning/planning-assignments/entity/:type/:id',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        db.prepare('DELETE FROM planning_assignments WHERE entity_type = ? AND entity_id = ?').run(
          req.params.type,
          req.params.id,
        );
        res.json([]);
      } catch (error) {
        logger.error('DELETE /api/planning/planning-assignments/entity error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
