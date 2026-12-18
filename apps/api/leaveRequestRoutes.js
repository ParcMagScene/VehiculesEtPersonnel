// ═══════════════════════════════════════════════════════════════
// Module Congés — Création et consultation des demandes
// Extrait de leaveRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import db, { addToHistory } from './database.js';
import { alertLeaveDecision } from './emailService.js';
import {
  calculatePriorityScore,
  calcWorkingDays,
  DAYS_PER_YEAR,
  EXCEPTIONAL_LEAVE_DURATIONS,
  LEAVE_TYPES,
} from './leaveRouteHelpers.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { leaveCreateSchema } from './schemas/leaves.js';

export function setupLeaveRequestRoutes(app, authenticateToken, requireAdmin) {
  // ──────────────────────────────────────
  // CRÉATION DE DEMANDE
  // ──────────────────────────────────────

  // POST /api/leaves — Créer une demande de congé
  app.post(
    '/api/leaves',
    authenticateToken,
    requireNotReadOnly,
    validate(leaveCreateSchema),
    (req, res) => {
      try {
        const {
          personId,
          leaveType,
          exceptionalType,
          startDate,
          endDate,
          startPeriod,
          endPeriod,
          employeeComment,
          signatureEmployee,
        } = req.body;

        // Validations de base
        if (!personId || !startDate || !endDate) {
          return res
            .status(400)
            .json({ success: false, error: 'person_id, start_date et end_date sont requis' });
        }
        if (!leaveType || !LEAVE_TYPES[leaveType]) {
          return res.status(400).json({ success: false, error: 'Type de congé invalide' });
        }

        // Vérifier que la personne existe
        const person = db.prepare('SELECT * FROM persons WHERE id = ?').get(personId);
        if (!person) return res.status(404).json({ success: false, error: 'Personne non trouvée' });

        // Vérifier les dates
        if (new Date(endDate) < new Date(startDate)) {
          return res.status(400).json({
            success: false,
            error: 'La date de fin doit être postérieure à la date de début',
          });
        }

        // Calculer les jours ouvrables
        let workingDays;
        if (
          leaveType === 'exceptionnel' &&
          exceptionalType &&
          EXCEPTIONAL_LEAVE_DURATIONS[exceptionalType]
        ) {
          workingDays = EXCEPTIONAL_LEAVE_DURATIONS[exceptionalType].days;
        } else {
          workingDays = calcWorkingDays(startDate, endDate, startPeriod || 'AM', endPeriod || 'PM');
        }

        if (workingDays <= 0) {
          return res.status(400).json({
            success: false,
            error: 'La période sélectionnée ne contient aucun jour ouvrable',
          });
        }

        // Vérifier le justificatif pour congé maladie et certains congés exceptionnels
        const typeConfig = LEAVE_TYPES[leaveType];
        if (typeConfig.requiresJustification && leaveType === 'maladie') {
          // Le justificatif sera uploadé en pièce jointe séparément
        }

        // Vérifier le solde pour les congés déductibles.
        if (LEAVE_TYPES[leaveType]?.deductsBalance) {
          const year = new Date(startDate).getFullYear();
          const balance = db
            .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
            .get(personId, year, leaveType);

          if (balance) {
            const remaining = balance.days_entitled - balance.days_taken;
            if (workingDays > remaining) {
              return res.status(400).json({
                error: `Solde insuffisant. Restant : ${remaining} jours, demandé : ${workingDays} jours`,
                balance: { entitled: balance.days_entitled, taken: balance.days_taken, remaining },
              });
            }
          }
        }

        // Vérifier les chevauchements avec d'autres demandes acceptées
        const overlapping = db
          .prepare(
            `
        SELECT * FROM leave_requests 
        WHERE person_id = ? AND status IN ('pending', 'accepted')
        AND start_date <= ? AND end_date >= ?
      `,
          )
          .all(personId, endDate, startDate);

        if (overlapping.length > 0) {
          return res.status(409).json({
            error: 'Une demande de congé existe déjà pour cette période',
            existing: overlapping,
          });
        }

        // Calculer le score de priorité
        const priorityScore = calculatePriorityScore(personId);

        // Trouver le user_id associé à cette personne
        const userId = person.user_id || null;

        const result = db.transaction(() => {
          const inserted = db
            .prepare(
              `
          INSERT INTO leave_requests (
            person_id, user_id, request_date, leave_type, exceptional_type,
            start_date, end_date, start_period, end_period, working_days,
            employee_comment, status, admin_comment, decision_date,
            signature_employee, signature_employee_date, priority_score
          ) VALUES (?, ?, date('now'), ?, ?, ?, ?, ?, ?, ?, ?, 'accepted',
            'Validée automatiquement', datetime('now'), ?, ?, ?)
        `,
            )
            .run(
              personId,
              userId,
              leaveType,
              exceptionalType || null,
              startDate,
              endDate,
              startPeriod || 'AM',
              endPeriod || 'PM',
              workingDays,
              employeeComment || null,
              signatureEmployee || null,
              signatureEmployee ? new Date().toISOString() : null,
              priorityScore,
            );
          const leaveId = inserted.lastInsertRowid;

          db.prepare(
            `
          INSERT INTO leave_request_history (leave_request_id, action, new_value, performed_by)
          VALUES (?, 'created', ?, ?)
        `,
          ).run(
            leaveId,
            JSON.stringify({ leaveType, startDate, endDate, workingDays }),
            req.user.id,
          );
          db.prepare(
            `
          INSERT INTO leave_request_history (leave_request_id, action, old_value, new_value, performed_by)
          VALUES (?, 'status_changed', ?, ?, ?)
        `,
          ).run(
            leaveId,
            JSON.stringify({ status: 'pending' }),
            JSON.stringify({ status: 'accepted', automatic: true }),
            req.user.id,
          );

          db.prepare(
            `
          INSERT INTO availabilities (person_id, start_date, end_date, start_period, end_period,
            type, reason, source, status, approved_at, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'leave_request', 'approved', datetime('now'), ?)
        `,
          ).run(
            personId,
            startDate,
            endDate,
            startPeriod || 'AM',
            endPeriod || 'PM',
            leaveType,
            employeeComment || `Demande de ${LEAVE_TYPES[leaveType]?.label || leaveType}`,
            req.user.id,
          );

          if (LEAVE_TYPES[leaveType]?.deductsBalance) {
            const year = new Date(startDate).getFullYear();
            const existingBalance = db
              .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
              .get(personId, year, leaveType);
            if (existingBalance) {
              db.prepare('UPDATE leave_balances SET days_taken = days_taken + ? WHERE id = ?').run(
                workingDays,
                existingBalance.id,
              );
            } else {
              db.prepare(
                'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, ?)',
              ).run(personId, year, leaveType, DAYS_PER_YEAR, workingDays);
            }
          }

          return inserted;
        })();

        const created = db
          .prepare('SELECT * FROM leave_requests WHERE id = ?')
          .get(result.lastInsertRowid);

        addToHistory(
          'leave_request',
          result.lastInsertRowid,
          'created',
          { leaveType, startDate, endDate, workingDays },
          req.user.id,
          req.user.name,
        );

        // Notifier le salarié de la validation automatique.
        alertLeaveDecision(db, created, 'Validation automatique').catch((emailErr) => {
          logger.warn('Alerte email validation automatique congé:', emailErr.message);
        });

        res.status(201).json(created);
      } catch (error) {
        logger.error('Erreur POST /api/leaves:', error);
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ──────────────────────────────────────
  // CONSULTATION
  // ──────────────────────────────────────

  // GET /api/leaves/mine — Mes demandes de congés (basé sur user_id ou person_id)
  app.get('/api/leaves/mine', authenticateToken, (req, res) => {
    try {
      // Trouver la personne liée à l'utilisateur
      const person = db.prepare('SELECT id FROM persons WHERE user_id = ?').get(req.user.id);
      if (!person) {
        return res.json([]); // Pas de profil personnel lié
      }

      const requests = db
        .prepare(
          `
        SELECT lr.*, p.first_name, p.last_name, p.email as person_email,
               u.name as decision_by_name
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        LEFT JOIN users u ON u.id = lr.decision_by
        WHERE lr.person_id = ?
        ORDER BY lr.created_at DESC
      `,
        )
        .all(person.id);

      res.json(requests);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/leaves — Toutes les demandes (admin uniquement)
  app.get('/api/leaves', authenticateToken, requireAdmin, (req, res) => {
    try {
      const { status, personId, leaveType, startDate, endDate } = req.query;

      let sql = `
        SELECT lr.*, p.first_name, p.last_name, p.email as person_email, p.photo as person_photo,
               p.type as person_type, p.contract_type, p.created_at as person_created_at,
               u.name as decision_by_name
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        LEFT JOIN users u ON u.id = lr.decision_by
      `;
      const conditions = [];
      const params = [];

      if (status) {
        conditions.push('lr.status = ?');
        params.push(status);
      }
      if (personId) {
        conditions.push('lr.person_id = ?');
        params.push(personId);
      }
      if (leaveType) {
        conditions.push('lr.leave_type = ?');
        params.push(leaveType);
      }
      if (startDate) {
        conditions.push('lr.end_date >= ?');
        params.push(startDate);
      }
      if (endDate) {
        conditions.push('lr.start_date <= ?');
        params.push(endDate);
      }

      if (conditions.length > 0) sql += ' WHERE ' + conditions.join(' AND ');
      sql += ' ORDER BY lr.created_at DESC';

      const requests = db.prepare(sql).all(...params);
      res.json(requests);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/leaves/pending — Demandes en attente (admin)
  app.get('/api/leaves/pending', authenticateToken, requireAdmin, (req, res) => {
    try {
      const requests = db
        .prepare(
          `
        SELECT lr.*, p.first_name, p.last_name, p.email as person_email, p.photo as person_photo,
               p.type as person_type, p.contract_type, p.created_at as person_created_at
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        WHERE lr.status = 'pending'
        ORDER BY lr.priority_score DESC, lr.created_at ASC
      `,
        )
        .all();
      res.json(requests);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/leaves/pending/count — Nombre de demandes en attente (admin)
  app.get('/api/leaves/pending/count', authenticateToken, requireAdmin, (req, res) => {
    try {
      const result = db
        .prepare('SELECT COUNT(*) as count FROM leave_requests WHERE status = ?')
        .get('pending');
      res.json({ count: result.count });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // GET /api/leaves/:id — Détail d'une demande
  app.get('/api/leaves/:id', authenticateToken, (req, res) => {
    try {
      const request = db
        .prepare(
          `
        SELECT lr.*, p.first_name, p.last_name, p.email as person_email, p.photo as person_photo,
               p.type as person_type, p.contract_type, p.created_at as person_created_at,
               u.name as decision_by_name, p.user_id as owner_user_id
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        LEFT JOIN users u ON u.id = lr.decision_by
        WHERE lr.id = ?
      `,
        )
        .get(req.params.id);

      if (!request) return res.status(404).json({ success: false, error: 'Demande non trouvée' });

      // Vérifier propriété : propriétaire ou admin
      const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
      if (currentUser?.is_admin !== 1 && request.owner_user_id !== req.user.id) {
        return res
          .status(403)
          .json({ success: false, error: 'Accès non autorisé à cette demande' });
      }
      delete request.owner_user_id;

      // Charger l'historique
      request.history = db
        .prepare(
          `
        SELECT lrh.*, u.name as performer_name
        FROM leave_request_history lrh
        LEFT JOIN users u ON u.id = lrh.performed_by
        WHERE lrh.leave_request_id = ?
        ORDER BY lrh.performed_at
      `,
        )
        .all(req.params.id);

      // Marquer la réception si admin et pas encore fait
      if (currentUser?.is_admin && !request.reception_date && request.status === 'pending') {
        db.prepare('UPDATE leave_requests SET reception_date = datetime("now") WHERE id = ?').run(
          req.params.id,
        );
        request.reception_date = new Date().toISOString();
      }

      res.json(request);
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
