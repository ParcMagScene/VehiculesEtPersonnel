// ═══════════════════════════════════════════════════════════════
// Module Suivi du personnel — Fiches quotidiennes, report et validation
// Extrait de suiviRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { invalidateOnSuccess, suiviPersonnelCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { sheetUpdateSchema } from './schemas/suivi.js';
import {
  canManagePerson,
  enrichSheetWithDayContext,
  getOrCreateSheet,
  getSheetWithEntries,
} from './suiviRoutes/_helpers.js';
import { generateSheetPdf } from './suiviRoutes/_pdf.js';

export function setupSuiviFicheRoutes(app, authenticateToken, requireAdmin) {
  // ─────────────────────────────────────────────────
  // Routes avec paramètres dynamiques (après les statiques)

  // ─── POST /api/suivi/entries/:entryId/postpone ─── Reporter une tâche récurrente
  app.post(
    '/api/suivi/entries/:entryId/postpone',
    authenticateToken,
    requireNotReadOnly,
    invalidateOnSuccess(suiviPersonnelCache),
    (req, res) => {
      try {
        const entryId = parseInt(req.params.entryId, 10);
        const { target_date, target_period } = req.body;

        if (!entryId || isNaN(entryId)) {
          return res.status(400).json({ success: false, error: 'ID entrée invalide' });
        }
        if (!target_date || !/^\d{4}-\d{2}-\d{2}$/.test(target_date)) {
          return res
            .status(400)
            .json({ success: false, error: 'Date cible invalide (YYYY-MM-DD)' });
        }
        if (!target_period || !['AM', 'PM'].includes(target_period)) {
          return res
            .status(400)
            .json({ success: false, error: 'Période cible invalide (AM ou PM)' });
        }

        const entry = db.prepare('SELECT * FROM tracking_entries WHERE id = ?').get(entryId);
        if (!entry) return res.status(404).json({ success: false, error: 'Entrée introuvable' });

        const sheet = db.prepare('SELECT * FROM tracking_sheets WHERE id = ?').get(entry.sheet_id);
        if (!sheet) return res.status(404).json({ success: false, error: 'Fiche introuvable' });

        const personnel = db.prepare('SELECT * FROM personnel WHERE id = ?').get(sheet.person_id);
        if (!canManagePerson(personnel, req.user)) {
          return res.status(403).json({ success: false, error: 'Accès refusé' });
        }

        // Récupérer ou créer la fiche cible
        const targetSheet = getOrCreateSheet(sheet.person_id, target_date, req.user.id);
        if (!targetSheet) {
          return res
            .status(500)
            .json({ success: false, error: 'Impossible de créer la fiche cible' });
        }

        // Insérer la nouvelle entrée sur la fiche cible
        const newComment = `Reporté depuis ${sheet.date} (${entry.period || target_period})${entry.comment ? ' — ' + entry.comment : ''}`;
        const insertResult = db
          .prepare(
            `INSERT INTO tracking_entries (sheet_id, period, title, time_spent, comment, completed, recurring_task_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 0, NULL, datetime('now'), datetime('now'))`,
          )
          .run(targetSheet.id, target_period, entry.title, entry.time_spent || 0, newComment);

        // Mettre à jour l'entrée originale pour indiquer le report
        const updatedComment = `→ Reporté au ${target_date} (${target_period})${entry.comment ? ' — ' + entry.comment : ''}`;
        db.prepare(
          `UPDATE tracking_entries SET comment = ?, completed = 0, updated_at = datetime('now') WHERE id = ?`,
        ).run(updatedComment, entryId);

        // Mettre à jour modified_at de la fiche source
        db.prepare(`UPDATE tracking_sheets SET modified_at = datetime('now') WHERE id = ?`).run(
          sheet.id,
        );

        res.json({
          success: true,
          new_entry_id: insertResult.lastInsertRowid,
          target_date,
          target_period,
          updated_comment: updatedComment,
        });
      } catch (err) {
        logger.error('Erreur route postpone entry:', err);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ─── GET /api/suivi/:personnelId/:date ─── Récupérer ou créer la fiche du jour
  app.get('/api/suivi/:personnelId/:date', authenticateToken, (req, res) => {
    try {
      const { personnelId, date } = req.params;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ success: false, error: 'Format date invalide (YYYY-MM-DD)' });
      }

      const person = db.prepare('SELECT id FROM persons WHERE id = ?').get(personnelId);
      if (!person) {
        return res.status(404).json({ success: false, error: 'Personnel non trouvé' });
      }

      const sheet = getOrCreateSheet(Number(personnelId), date, req.user.id);
      const full = getSheetWithEntries(sheet.id);
      res.json(enrichSheetWithDayContext(full));
    } catch (error) {
      logger.error('GET /api/suivi/:personnelId/:date error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── POST /api/suivi/:personnelId/:date ─── Mise à jour complète de la fiche
  app.post(
    '/api/suivi/:personnelId/:date',
    authenticateToken,
    requireNotReadOnly,
    validate(sheetUpdateSchema),
    (req, res) => {
      try {
        const { personnelId, date } = req.params;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return res.status(400).json({ success: false, error: 'Format date invalide' });
        }

        const sheet = getOrCreateSheet(Number(personnelId), date, req.user.id);

        // Vérification des droits : propriétaire ou admin
        const person = db.prepare('SELECT user_id FROM persons WHERE id = ?').get(personnelId);
        const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
        if (currentUser?.is_admin !== 1 && person?.user_id !== req.user.id) {
          return res
            .status(403)
            .json({ success: false, error: 'Vous ne pouvez modifier que vos propres fiches' });
        }

        const { status, notes, entries } = req.body;

        // Mettre à jour la fiche
        const updates = [];
        const params = [];
        if (status) {
          updates.push('status = ?');
          params.push(status);
        }
        if (notes !== undefined) {
          updates.push('notes = ?');
          params.push(notes);
        }
        updates.push('modified_by = ?', "modified_at = datetime('now')");
        params.push(req.user.id);

        if (updates.length > 0) {
          db.prepare(`UPDATE tracking_sheets SET ${updates.join(', ')} WHERE id = ?`).run(
            ...params,
            sheet.id,
          );
        }

        // Remplacer les entrées de manière atomique pour éviter toute perte en cas d'erreur
        const replaceEntries = db.transaction((items) => {
          db.prepare('DELETE FROM tracking_entries WHERE sheet_id = ?').run(sheet.id);

          if (!items || items.length === 0) return;

          const insert = db.prepare(
            `INSERT INTO tracking_entries (
              id, sheet_id, period, task, time_spent, comment, completed,
              task_assignment_id, recurring_task_id, sort_order
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          );

          for (let i = 0; i < items.length; i++) {
            const e = items[i];
            const entryId = e.id || crypto.randomUUID().replace(/-/g, '');
            // `completed` est NOT NULL en base: toute valeur non "fait" est stockée à 0.
            const completed = e.completed === 1 ? 1 : 0;

            insert.run(
              entryId,
              sheet.id,
              e.period,
              e.task || '',
              e.time_spent || 0,
              e.comment || '',
              completed,
              e.task_assignment_id || null,
              e.recurring_task_id || null,
              e.sort_order ?? i,
            );
          }

          // Synchroniser le statut des tâches planifiées liées
          for (const e of items) {
            if (e.task_assignment_id) {
              const newStatus = e.completed === 1 ? 'done' : 'pending';
              db.prepare('UPDATE task_assignments SET status = ? WHERE id = ?').run(
                newStatus,
                e.task_assignment_id,
              );
            }
          }
        });
        replaceEntries(entries || []);

        const full = getSheetWithEntries(sheet.id);
        res.json(enrichSheetWithDayContext(full));
      } catch (error) {
        logger.error('POST /api/suivi/:personnelId/:date error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── GET /api/suivi/:ficheId/pdf ─── Export PDF individuel
  app.get('/api/suivi/:ficheId/pdf', authenticateToken, async (req, res) => {
    try {
      const full = getSheetWithEntries(req.params.ficheId);
      if (!full) {
        return res.status(404).json({ success: false, error: 'Fiche non trouvée' });
      }
      await generateSheetPdf(enrichSheetWithDayContext(full), res);
    } catch (error) {
      logger.error('GET /api/suivi/:ficheId/pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  });

  // ─── PUT /api/suivi/:ficheId/validate ─── Valider une fiche (admin)
  app.put(
    '/api/suivi/:ficheId/validate',
    authenticateToken,
    requireAdmin,
    invalidateOnSuccess(suiviPersonnelCache),
    (req, res) => {
      try {
        const sheet = db
          .prepare('SELECT * FROM tracking_sheets WHERE id = ?')
          .get(req.params.ficheId);
        if (!sheet) {
          return res.status(404).json({ success: false, error: 'Fiche non trouvée' });
        }

        db.prepare(
          `UPDATE tracking_sheets SET status = 'validated', validated_by = ?, validated_at = datetime('now'), modified_by = ?, modified_at = datetime('now') WHERE id = ?`,
        ).run(req.user.id, req.user.id, sheet.id);

        const full = getSheetWithEntries(sheet.id);
        res.json(full);
      } catch (error) {
        logger.error('PUT /api/suivi/:ficheId/validate error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
