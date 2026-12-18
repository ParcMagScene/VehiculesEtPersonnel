// ═══════════════════════════════════════════════════════════════
// Module Congés — Décision, signature, annulation et justificatif
// Extrait de leaveRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import db, { addToHistory } from './database.js';
import { alertLeaveDecision } from './emailService.js';
import { calcWorkingDays, canModify, DAYS_PER_YEAR, LEAVE_TYPES } from './leaveRouteHelpers.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { justificationSchema, leaveDecisionSchema, leaveSignSchema } from './schemas/leaves.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function setupLeaveWorkflowRoutes(app, authenticateToken) {
  // ──────────────────────────────────────
  // DÉCISION (ADMIN, OU ACCEPTATION PAR LE SALARIÉ POUR SA DEMANDE)
  // ──────────────────────────────────────

  // PUT /api/leaves/:id/decision — Admin: décider; salarié: accepter sa propre demande
  app.put(
    '/api/leaves/:id/decision',
    authenticateToken,
    requireNotReadOnly,
    validate(leaveDecisionSchema),
    (req, res) => {
      try {
        const { status, adminComment, modifiedStartDate, modifiedEndDate, signatureAdmin } =
          req.body;

        const existing = db
          .prepare(
            `SELECT lr.*, p.user_id AS owner_user_id
             FROM leave_requests lr
             JOIN persons p ON p.id = lr.person_id
             WHERE lr.id = ?`,
          )
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Demande non trouvée' });

        const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
        const isAdmin = currentUser?.is_admin === 1;
        const isOwner =
          existing.owner_user_id != null && Number(existing.owner_user_id) === Number(req.user.id);
        const isSelfApproval = isOwner && status === 'accepted';

        if (!isAdmin && !isOwner) {
          return res.status(403).json({
            success: false,
            error: 'Vous ne pouvez traiter que vos propres demandes de congé',
          });
        }

        // Un salarié (y compris un administrateur) ne peut pas refuser ou modifier sa demande.
        if (isOwner && status !== 'accepted') {
          return res.status(403).json({
            success: false,
            error: 'Vous pouvez uniquement accepter votre propre demande de congé',
          });
        }

        if (existing.status !== 'pending') {
          return res.status(400).json({
            success: false,
            error: 'Seules les demandes en attente peuvent être traitées',
          });
        }

        // Motif obligatoire pour refus et modification
        if ((status === 'refused' || status === 'modified') && !adminComment) {
          return res.status(400).json({
            success: false,
            error: 'Le motif est obligatoire pour un refus ou une modification',
          });
        }

        // Pour une modification, vérifier les nouvelles dates
        let modifiedWorkingDays = null;
        if (status === 'modified') {
          if (!modifiedStartDate || !modifiedEndDate) {
            return res.status(400).json({
              success: false,
              error: 'Les nouvelles dates sont requises pour une modification',
            });
          }
          modifiedWorkingDays = calcWorkingDays(
            modifiedStartDate,
            modifiedEndDate,
            existing.start_period,
            existing.end_period,
          );
        }

        // Transaction atomique pour la décision
        const effectiveStartDate = status === 'modified' ? modifiedStartDate : existing.start_date;
        const effectiveEndDate = status === 'modified' ? modifiedEndDate : existing.end_date;
        const availStatus =
          status === 'accepted' || status === 'modified' ? 'approved' : 'rejected';

        db.transaction(() => {
          // Mettre à jour la demande
          db.prepare(
            `
          UPDATE leave_requests SET
            status = ?, admin_comment = ?, decision_date = datetime('now'), decision_by = ?,
            modified_start_date = ?, modified_end_date = ?, modified_working_days = ?,
            signature_admin = ?, signature_admin_date = ?,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `,
          ).run(
            status,
            isSelfApproval ? null : adminComment || null,
            req.user.id,
            modifiedStartDate || null,
            modifiedEndDate || null,
            modifiedWorkingDays,
            isSelfApproval ? null : signatureAdmin || null,
            !isSelfApproval && signatureAdmin ? new Date().toISOString() : null,
            req.params.id,
          );

          // Si accepté ou modifié, mettre à jour le solde de congés (si type déductible)
          if (
            (status === 'accepted' || status === 'modified') &&
            LEAVE_TYPES[existing.leave_type]?.deductsBalance
          ) {
            const effectiveDays =
              status === 'modified' ? modifiedWorkingDays : existing.working_days;
            const year = new Date(existing.start_date).getFullYear();

            const balance = db
              .prepare('SELECT * FROM leave_balances WHERE person_id = ? AND year = ? AND type = ?')
              .get(existing.person_id, year, existing.leave_type);

            if (balance) {
              db.prepare('UPDATE leave_balances SET days_taken = days_taken + ? WHERE id = ?').run(
                effectiveDays,
                balance.id,
              );
            } else {
              db.prepare(
                'INSERT INTO leave_balances (person_id, year, type, days_entitled, days_taken) VALUES (?, ?, ?, ?, ?)',
              ).run(existing.person_id, year, existing.leave_type, DAYS_PER_YEAR, effectiveDays);
            }
          }

          // Mettre à jour la disponibilité correspondante dans le planning
          db.prepare(
            `
          UPDATE availabilities SET 
            status = ?, approved_by = ?, approved_at = datetime('now'),
            rejection_reason = ?,
            start_date = ?, end_date = ?
          WHERE person_id = ? AND source = 'leave_request'
            AND start_date = ? AND end_date = ?
        `,
          ).run(
            availStatus,
            req.user.id,
            status === 'refused' ? adminComment : null,
            effectiveStartDate,
            effectiveEndDate,
            existing.person_id,
            existing.start_date,
            existing.end_date,
          );

          // Historiser la décision
          db.prepare(
            `
          INSERT INTO leave_request_history (leave_request_id, action, old_value, new_value, performed_by)
          VALUES (?, 'status_changed', ?, ?, ?)
        `,
          ).run(
            req.params.id,
            JSON.stringify({ status: 'pending' }),
            JSON.stringify({
              status,
              adminComment: isSelfApproval ? undefined : adminComment,
              modifiedStartDate,
              modifiedEndDate,
              selfApproval: isSelfApproval,
            }),
            req.user.id,
          );
        })();

        addToHistory(
          'leave_request',
          req.params.id,
          `decision_${status}`,
          {
            adminComment: isSelfApproval ? undefined : adminComment,
            modifiedStartDate,
            modifiedEndDate,
          },
          req.user.id,
          req.user.name,
        );

        const updated = db
          .prepare(
            `
        SELECT lr.*, p.first_name, p.last_name, u.name as decision_by_name
        FROM leave_requests lr
        JOIN persons p ON p.id = lr.person_id
        LEFT JOIN users u ON u.id = lr.decision_by
        WHERE lr.id = ?
      `,
          )
          .get(req.params.id);

        // Alerte email à l'employé (décision)
        try {
          alertLeaveDecision(db, { ...updated, status }, req.user.name);
        } catch (emailErr) {
          logger.warn('Alerte email décision congé:', emailErr.message);
        }

        res.json(updated);
      } catch (error) {
        logger.error('Erreur PUT /api/leaves/:id/decision:', error);
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ──────────────────────────────────────
  // SIGNATURE
  // ──────────────────────────────────────

  // PUT /api/leaves/:id/sign — Ajouter une signature (salarié ou admin)
  app.put(
    '/api/leaves/:id/sign',
    authenticateToken,
    requireNotReadOnly,
    validate(leaveSignSchema),
    (req, res) => {
      try {
        const { signature, role } = req.body; // role = 'employee' ou 'admin'

        const existing = db
          .prepare(
            'SELECT lr.*, p.user_id as owner_user_id FROM leave_requests lr JOIN persons p ON p.id = lr.person_id WHERE lr.id = ?',
          )
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Demande non trouvée' });

        // Vérifier propriété pour signature employee, ou admin pour signature admin
        const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
        if (role === 'employee' && existing.owner_user_id !== req.user.id) {
          return res
            .status(403)
            .json({ success: false, error: 'Vous ne pouvez signer que vos propres demandes' });
        }
        if (role === 'admin' && currentUser?.is_admin !== 1) {
          return res.status(403).json({ success: false, error: 'Accès admin requis' });
        }

        if (role !== 'employee' && role !== 'admin') {
          return res
            .status(400)
            .json({ success: false, error: 'Rôle invalide. Valeurs : employee, admin' });
        }

        db.transaction(() => {
          if (role === 'employee') {
            db.prepare(
              `
            UPDATE leave_requests SET signature_employee = ?, signature_employee_date = datetime('now'), updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `,
            ).run(signature, req.params.id);
          } else {
            db.prepare(
              `
            UPDATE leave_requests SET signature_admin = ?, signature_admin_date = datetime('now'), updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `,
            ).run(signature, req.params.id);
          }

          // Historiser
          db.prepare(
            `
          INSERT INTO leave_request_history (leave_request_id, action, new_value, performed_by)
          VALUES (?, 'signed', ?, ?)
        `,
          ).run(req.params.id, JSON.stringify({ role }), req.user.id);
        })();

        const updated = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ──────────────────────────────────────
  // ANNULATION
  // ──────────────────────────────────────

  // PUT /api/leaves/:id/cancel — Annuler une demande (salarié, si délai respecté)
  app.put('/api/leaves/:id/cancel', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const existing = db
        .prepare(
          'SELECT lr.*, p.user_id as owner_user_id FROM leave_requests lr JOIN persons p ON p.id = lr.person_id WHERE lr.id = ?',
        )
        .get(req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Demande non trouvée' });

      // Vérifier propriété : propriétaire ou admin
      const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
      if (currentUser?.is_admin !== 1 && existing.owner_user_id !== req.user.id) {
        return res
          .status(403)
          .json({ success: false, error: 'Vous ne pouvez annuler que vos propres demandes' });
      }

      // Seules les demandes pending ou accepted peuvent être annulées
      if (!['pending', 'accepted'].includes(existing.status)) {
        return res
          .status(400)
          .json({ success: false, error: 'Cette demande ne peut plus être annulée' });
      }

      // Si acceptée, vérifier le délai de modification (1 mois)
      if (existing.status === 'accepted' && !canModify(existing.start_date)) {
        return res.status(400).json({
          error:
            "Modification impossible : le départ est dans moins d'un mois. Contactez votre responsable.",
        });
      }

      db.transaction(() => {
        db.prepare(
          `
          UPDATE leave_requests SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `,
        ).run(req.params.id);

        // Si la demande était acceptée et avait réduit le solde, le rétablir
        if (existing.status === 'accepted' && LEAVE_TYPES[existing.leave_type]?.deductsBalance) {
          const year = new Date(existing.start_date).getFullYear();
          db.prepare(
            `
            UPDATE leave_balances SET days_taken = MAX(0, days_taken - ?) 
            WHERE person_id = ? AND year = ? AND type = ?
          `,
          ).run(existing.working_days, existing.person_id, year, existing.leave_type);
        }

        // Supprimer l'entrée de disponibilité correspondante
        db.prepare(
          `
          DELETE FROM availabilities 
          WHERE person_id = ? AND source = 'leave_request'
            AND start_date = ? AND end_date = ?
        `,
        ).run(existing.person_id, existing.start_date, existing.end_date);

        // Historiser
        db.prepare(
          `
          INSERT INTO leave_request_history (leave_request_id, action, old_value, performed_by)
          VALUES (?, 'cancelled', ?, ?)
        `,
        ).run(req.params.id, JSON.stringify({ status: existing.status }), req.user.id);
      })();

      res.json({ success: true, message: 'Demande annulée' });
    } catch (error) {
      logger.error(error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ──────────────────────────────────────
  // UPLOAD JUSTIFICATIF
  // ──────────────────────────────────────

  // POST /api/leaves/:id/justification — Upload du justificatif
  app.post(
    '/api/leaves/:id/justification',
    authenticateToken,
    requireNotReadOnly,
    validate(justificationSchema),
    (req, res) => {
      try {
        const existing = db
          .prepare(
            'SELECT lr.*, p.user_id as owner_user_id FROM leave_requests lr JOIN persons p ON p.id = lr.person_id WHERE lr.id = ?',
          )
          .get(req.params.id);
        if (!existing)
          return res.status(404).json({ success: false, error: 'Demande non trouvée' });

        // Vérifier propriété : propriétaire ou admin
        const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
        if (currentUser?.is_admin !== 1 && existing.owner_user_id !== req.user.id) {
          return res
            .status(403)
            .json({ success: false, error: 'Vous ne pouvez modifier que vos propres demandes' });
        }

        // Le fichier est envoyé en base64 dans le body
        const { filename, data } = req.body;
        if (!filename || !data) {
          return res
            .status(400)
            .json({ success: false, error: 'Fichier requis (filename + data en base64)' });
        }

        // [SECURITY] Valider l'extension du fichier
        const ALLOWED_JUSTIFICATION_EXTS = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
        const MAX_JUSTIFICATION_SIZE = 10 * 1024 * 1024; // 10 Mo
        const ext = path.extname(filename).toLowerCase();
        if (!ALLOWED_JUSTIFICATION_EXTS.includes(ext)) {
          return res.status(400).json({
            success: false,
            error: 'Type de fichier non autorisé (PDF, JPG, PNG, WebP uniquement)',
          });
        }

        // [SECURITY] Décoder et vérifier la taille
        const buffer = Buffer.from(data, 'base64');
        if (buffer.length > MAX_JUSTIFICATION_SIZE) {
          return res
            .status(400)
            .json({ success: false, error: 'Fichier trop volumineux (max 10 Mo)' });
        }

        // Créer le dossier de justificatifs
        const justificationsDir = path.join(
          __dirname,
          '..',
          '..',
          'public',
          'leave-justifications',
        );
        if (!fs.existsSync(justificationsDir)) {
          fs.mkdirSync(justificationsDir, { recursive: true });
        }

        // Sauvegarder le fichier
        const safeName = `${existing.id}_${Date.now()}_${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const filePath = path.join(justificationsDir, safeName);
        fs.writeFileSync(filePath, buffer);

        // Mettre à jour la demande
        db.prepare(
          `
        UPDATE leave_requests SET justification_path = ?, justification_filename = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
        ).run(`/leave-justifications/${safeName}`, filename, req.params.id);

        res.json({ success: true, path: `/leave-justifications/${safeName}` });
      } catch (error) {
        logger.error(error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
