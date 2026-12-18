// ═══════════════════════════════════════════════════════════════
// Module Personnel — Routes disponibilités (/api/availabilities).
// Extraites de personnelRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { invalidateOnSuccess, personnelPlanningCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';

// ============ AVAILABILITIES (DISPONIBILITÉS / CONGÉS) ============

// Types de congés avec labels
const LEAVE_TYPES = {
  unavailable: 'Indisponible',
  absence: 'Absence',
  conge_paye: 'Congé payé',
  rtt: 'RTT',
  maladie: 'Maladie',
  sans_solde: 'Sans solde',
  formation: 'Formation',
  entreprise: 'Entreprise',
  workshop: 'Workshop',
  examen: 'Examen',
  rdv: 'RDV',
  repos: 'Jour de repos',
  autre: 'Autre',
};

// Types qui nécessitent une approbation (congés)
const APPROVAL_REQUIRED_TYPES = ['conge_paye', 'rtt', 'maladie', 'sans_solde'];

// Types auto-approuvés même pour les utilisateurs non-admin
const AUTO_APPROVED_TYPES = ['absence', 'formation', 'entreprise', 'workshop', 'examen', 'rdv'];

export function setupAvailabilitiesRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/availabilities — Toutes les dispos (filtre optionnel par person_id, plage, status)
  app.get('/api/availabilities', authenticateToken, (req, res) => {
    try {
      const { person_id, start_date, end_date, status } = req.query;
      let sql = `SELECT a.*, p.first_name, p.last_name,
                   u1.name AS created_by_name,
                   u2.name AS approved_by_name
                 FROM availabilities a
                 JOIN persons p ON p.id = a.person_id
                 LEFT JOIN users u1 ON u1.id = a.created_by
                 LEFT JOIN users u2 ON u2.id = a.approved_by`;
      const params = [];
      const conditions = [];

      if (person_id) {
        conditions.push('a.person_id = ?');
        params.push(person_id);
      }
      if (start_date && end_date) {
        conditions.push('a.start_date <= ? AND a.end_date >= ?');
        params.push(end_date, start_date);
      }
      if (status) {
        conditions.push('a.status = ?');
        params.push(status);
      }

      if (conditions.length > 0) {
        sql += ' WHERE ' + conditions.join(' AND ');
      }
      sql += ' ORDER BY a.start_date';

      const availabilities = db.prepare(sql).all(...params);
      res.json(availabilities);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // NOTE: Les routes /api/leave-requests/* et /api/leave-types et /api/leave-balances
  // sont désormais gérées par leaveRoutes.js (/api/leaves/*).

  // POST /api/availabilities — Créer une dispo/indispo/demande de congé
  app.post(
    '/api/availabilities',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const a = req.body;
        if (!a.person_id || !a.start_date || !a.end_date) {
          return res
            .status(400)
            .json({ success: false, error: 'person_id, start_date et end_date sont requis' });
        }

        const person = db.prepare('SELECT id FROM persons WHERE id = ?').get(a.person_id);
        if (!person) return res.status(404).json({ success: false, error: 'Personne non trouvée' });

        // Détection de conflits — vérifier les périodes existantes qui se chevauchent
        const conflicting = db
          .prepare(
            `
        SELECT id, type, start_date, end_date, status FROM availabilities
        WHERE person_id = ? AND status != 'rejected'
          AND start_date <= ? AND end_date >= ?
      `,
          )
          .all(a.person_id, a.end_date, a.start_date);

        if (conflicting.length > 0) {
          const conflictDescs = conflicting
            .map((c) => `${LEAVE_TYPES[c.type] || c.type} (${c.start_date} → ${c.end_date})`)
            .join(', ');
          // Avertissement mais pas bloquant — on informe dans la réponse
          // Pour les congés payés, on bloque si conflit avec un autre congé approuvé
          const blockers = conflicting.filter(
            (c) => c.status === 'approved' && APPROVAL_REQUIRED_TYPES.includes(c.type),
          );
          if (blockers.length > 0 && APPROVAL_REQUIRED_TYPES.includes(a.type || 'unavailable')) {
            return res.status(409).json({
              error: `Conflit avec une période existante : ${conflictDescs}`,
              conflicts: conflicting,
            });
          }
        }

        // Déterminer le statut selon le type et la source
        // Types auto-approuvés : absence, formation, entreprise, workshop, examen, rdv → toujours approved
        // Types nécessitant approbation : conge_paye, rtt, maladie, sans_solde → pending si source='request'
        const typeVal = a.type || 'unavailable';
        const isAutoApproved = AUTO_APPROVED_TYPES.includes(typeVal);
        const isAdminSource = a.source === 'admin';
        const status = isAutoApproved || isAdminSource ? 'approved' : 'pending';
        const approvedBy = status === 'approved' ? req.user.id : null;
        const approvedAt = status === 'approved' ? new Date().toISOString() : null;

        const result = db
          .prepare(
            `
        INSERT INTO availabilities (person_id, start_date, end_date, start_period, end_period,
          type, reason, source, is_recurring, recurrence_rule, status, approved_by, approved_at, created_by,
          start_time, end_time, rdv_category, google_event_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            a.person_id,
            a.start_date,
            a.end_date,
            a.start_period || 'AM',
            a.end_period || 'PM',
            a.type || 'unavailable',
            a.reason || null,
            a.source || 'admin',
            a.is_recurring ? 1 : 0,
            a.recurrence_rule ? JSON.stringify(a.recurrence_rule) : null,
            status,
            approvedBy,
            approvedAt,
            req.user.id,
            a.start_time || null,
            a.end_time || null,
            a.rdv_category || null,
            a.google_event_id || null,
          );

        const created = db
          .prepare('SELECT * FROM availabilities WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json(created);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // PUT /api/availabilities/:id — Modifier une dispo
  app.put(
    '/api/availabilities/:id',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const a = req.body;
        const existing = db.prepare('SELECT * FROM availabilities WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Disponibilité non trouvée' });

        db.prepare(
          `
        UPDATE availabilities SET
          start_date = ?, end_date = ?, start_period = ?, end_period = ?,
          type = ?, reason = ?, source = ?,
          is_recurring = ?, recurrence_rule = ?,
          start_time = ?, end_time = ?, rdv_category = ?, google_event_id = ?
        WHERE id = ?
      `,
        ).run(
          a.start_date || existing.start_date,
          a.end_date || existing.end_date,
          a.start_period || existing.start_period,
          a.end_period || existing.end_period,
          a.type || existing.type,
          a.reason ?? existing.reason,
          a.source || existing.source,
          a.is_recurring !== undefined ? (a.is_recurring ? 1 : 0) : existing.is_recurring,
          a.recurrence_rule ? JSON.stringify(a.recurrence_rule) : existing.recurrence_rule,
          a.start_time !== undefined ? a.start_time : existing.start_time || null,
          a.end_time !== undefined ? a.end_time : existing.end_time || null,
          a.rdv_category !== undefined ? a.rdv_category : existing.rdv_category || null,
          a.google_event_id !== undefined ? a.google_event_id : existing.google_event_id || null,
          req.params.id,
        );

        const updated = db.prepare('SELECT * FROM availabilities WHERE id = ?').get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // POST /api/availabilities/:id/approve — Approuver une demande de congé (admin)
  app.post(
    '/api/availabilities/:id/approve',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const existing = db.prepare('SELECT * FROM availabilities WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Demande non trouvée' });
        if (existing.status !== 'pending') {
          return res.status(400).json({
            success: false,
            error: 'Seules les demandes en attente peuvent être approuvées',
          });
        }

        db.prepare(
          `
        UPDATE availabilities SET status = 'approved', approved_by = ?, approved_at = datetime('now')
        WHERE id = ?
      `,
        ).run(req.user.id, req.params.id);

        // Mettre à jour le solde de congés si c'est un type suivi
        const trackedTypes = ['conge_paye', 'rtt'];
        if (trackedTypes.includes(existing.type)) {
          const start = new Date(existing.start_date);
          const end = new Date(existing.end_date);
          const daysTaken = Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1);
          const year = start.getFullYear();

          // Upsert le solde
          const balance = db
            .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
            .get(existing.person_id, year, existing.type);
          if (balance) {
            db.prepare('UPDATE leave_balances SET days_taken = days_taken + ? WHERE id = ?').run(
              daysTaken,
              balance.id,
            );
          } else {
            db.prepare(
              'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, ?)',
            ).run(
              existing.person_id,
              year,
              existing.type,
              existing.type === 'conge_paye' ? 25 : 10,
              daysTaken,
            );
          }
        }

        const updated = db
          .prepare(
            `
        SELECT a.*, p.first_name, p.last_name, u.name AS approved_by_name
        FROM availabilities a
        JOIN persons p ON p.id = a.person_id
        LEFT JOIN users u ON u.id = a.approved_by
        WHERE a.id = ?
      `,
          )
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // POST /api/availabilities/:id/reject — Refuser une demande (admin)
  app.post(
    '/api/availabilities/:id/reject',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const { reason } = req.body;
        const existing = db.prepare('SELECT * FROM availabilities WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Demande non trouvée' });
        if (existing.status !== 'pending') {
          return res.status(400).json({
            success: false,
            error: 'Seules les demandes en attente peuvent être refusées',
          });
        }

        db.prepare(
          `
        UPDATE availabilities SET status = 'rejected', approved_by = ?, approved_at = datetime('now'), rejection_reason = ?
        WHERE id = ?
      `,
        ).run(req.user.id, reason || null, req.params.id);

        const updated = db
          .prepare(
            `
        SELECT a.*, p.first_name, p.last_name, u.name AS approved_by_name
        FROM availabilities a
        JOIN persons p ON p.id = a.person_id
        LEFT JOIN users u ON u.id = a.approved_by
        WHERE a.id = ?
      `,
          )
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // DELETE /api/availabilities/:id — Supprimer une dispo
  app.delete(
    '/api/availabilities/:id',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(personnelPlanningCache),
    (req, res) => {
      try {
        const existing = db.prepare('SELECT * FROM availabilities WHERE id = ?').get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Disponibilité non trouvée' });

        db.prepare('DELETE FROM availabilities WHERE id = ?').run(req.params.id);
        // Supprimer aussi les votes associés
        db.prepare('DELETE FROM leave_votes WHERE availability_id = ?').run(req.params.id);
        res.json({ success: true });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ═══ Note : ancien système de votes supprimé, remplacé par leaveRoutes.js ═══
}
