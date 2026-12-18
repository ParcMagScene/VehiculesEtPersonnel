// ═══════════════════════════════════════════════════════════════
// Module Parc Matériel — Routes assignations (liste, création,
// retour d'une assignation).
// Extraites de equipmentRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { equipmentListCache, invalidateOnSuccess } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { parsePagination, sendPaginated } from './utils/pagination.js';

// ============ ASSIGNMENTS ============

export function setupEquipmentAssignmentsRoutes(app, authenticateToken) {
  // GET /api/equipment-assignments
  app.get('/api/equipment-assignments', authenticateToken, (req, res) => {
    try {
      const { equipment_id, person_id, status } = req.query;
      let sql = `
        SELECT ea.*, e.name as equipment_name, e.reference, 
               p.first_name, p.last_name, u.name as assigned_by_name
        FROM equipment_assignments ea
        LEFT JOIN equipment e ON ea.equipment_id = e.id
        LEFT JOIN persons p ON ea.assigned_to = p.id
        LEFT JOIN users u ON ea.assigned_by = u.id
        WHERE 1=1
      `;
      const params = [];
      if (equipment_id) {
        sql += ' AND ea.equipment_id = ?';
        params.push(equipment_id);
      }
      if (person_id) {
        sql += ' AND ea.assigned_to = ?';
        params.push(person_id);
      }
      if (status) {
        sql += ' AND ea.status = ?';
        params.push(status);
      }
      sql += ' ORDER BY ea.start_date DESC';

      // [S2-2] Pagination retro-compat (?page= et/ou ?limit= sinon array legacy)
      const p = parsePagination(req);
      return sendPaginated(res, db.prepare(sql).all(...params), p);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // POST /api/equipment-assignments
  app.post(
    '/api/equipment-assignments',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const { equipment_id, assigned_to, start_date, end_date, affaire_id, notes } = req.body;
        if (!equipment_id || !start_date)
          return res
            .status(400)
            .json({ success: false, error: 'Équipement et date de début requis' });

        // [AUDIT FIX MED-W4] Empêcher la double affectation active
        const existing = db
          .prepare(
            "SELECT id, assigned_to, start_date FROM equipment_assignments WHERE equipment_id = ? AND status = 'active'",
          )
          .get(equipment_id);
        if (existing) {
          return res.status(409).json({
            error: 'Cet équipement est déjà affecté',
            existing: {
              id: existing.id,
              assigned_to: existing.assigned_to,
              start_date: existing.start_date,
            },
          });
        }

        const result = db
          .prepare(
            `
        INSERT INTO equipment_assignments (equipment_id, assigned_to, assigned_by, start_date, end_date, affaire_id, notes, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
      `,
          )
          .run(equipment_id, assigned_to, req.user.id, start_date, end_date, affaire_id, notes);

        // Mettre à jour le statut de l'équipement
        db.prepare(
          "UPDATE equipment SET status = 'in_use', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        ).run(equipment_id);

        res.status(201).json({ id: result.lastInsertRowid });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/equipment-assignments/:id/return
  app.put(
    '/api/equipment-assignments/:id/return',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(equipmentListCache),
    (req, res) => {
      try {
        const assignment = db
          .prepare('SELECT * FROM equipment_assignments WHERE id = ?')
          .get(req.params.id);
        if (!assignment)
          return res.status(404).json({ success: false, error: 'Assignation non trouvée' });

        const returnDate = new Date().toISOString().slice(0, 10);
        db.prepare(
          "UPDATE equipment_assignments SET status = 'returned', end_date = ? WHERE id = ?",
        ).run(returnDate, req.params.id);

        // Vérifier s'il y a d'autres assignments actifs
        const otherActive = db
          .prepare(
            "SELECT COUNT(*) as c FROM equipment_assignments WHERE equipment_id = ? AND status = 'active' AND id != ?",
          )
          .get(assignment.equipment_id, req.params.id);
        if (otherActive.c === 0) {
          db.prepare(
            "UPDATE equipment SET status = 'available', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          ).run(assignment.equipment_id);
        }

        const saved = db
          .prepare('SELECT * FROM equipment_assignments WHERE id = ?')
          .get(req.params.id);
        res.json({ success: true, ...(saved || {}) });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
