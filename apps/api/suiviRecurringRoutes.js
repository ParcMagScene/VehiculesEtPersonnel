// ═══════════════════════════════════════════════════════════════
// Module Suivi du personnel — Personnel, récurrences et entrées de suivi
// Extrait de suiviRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { cacheMiddleware, suiviPersonnelCache } from './cache.js';
import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import {
  entryPatchSchema,
  suiviRecurringTaskCreateSchema,
  suiviRecurringTaskUpdateSchema,
} from './schemas/suivi.js';
import { canManagePerson } from './suiviRoutes/_helpers.js';

export function setupSuiviRecurringRoutes(app, authenticateToken) {
  // ─── GET /api/suivi/personnel ─── Liste du personnel avec stats suivi
  // [S2-3] Cache 60s — invalidé par mutations tracking_sheets / persons
  app.get(
    '/api/suivi/personnel',
    authenticateToken,
    cacheMiddleware(suiviPersonnelCache, () => 'list'),
    (req, res) => {
      try {
        const persons = db
          .prepare(
            `SELECT p.id, p.first_name, p.last_name, p.type, p.status, p.user_id,
                  COUNT(ts.id) AS total_sheets,
                  SUM(CASE WHEN ts.status = 'validated' THEN 1 ELSE 0 END) AS validated_sheets
           FROM persons p
           LEFT JOIN tracking_sheets ts ON ts.person_id = p.id
           WHERE p.status = 'active' AND p.type IN ('permanent', 'contractuel', 'stagiaire', 'apprenti')
           GROUP BY p.id
           ORDER BY p.last_name, p.first_name`,
          )
          .all();
        res.json(persons);
      } catch (error) {
        logger.error('GET /api/suivi/personnel error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── GET /api/suivi/planning-tasks/:date ─── Tâches planifiées du jour (inclut terminées)
  app.get('/api/suivi/planning-tasks/:date', authenticateToken, (req, res) => {
    try {
      const { date } = req.params;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ success: false, error: 'Format date invalide' });
      }

      // Tâches du jour utilisées par le modal "Depuis planning".
      // On conserve aussi les tâches terminées effacées (clear-completed)
      // pour qu'elles restent re-sélectionnables dans une fiche de suivi.
      const tasks = db
        .prepare(
          `SELECT ta.id, ta.title, ta.section, ta.period, ta.time, ta.end_time,
                  ta.affaire_num, ta.notes, ta.status, ta.google_event_title,
                  ta.deleted_at,
                  EXISTS (
                    SELECT 1
                    FROM task_assignments prev
                    WHERE prev.deleted_at IS NOT NULL
                      AND prev.notes LIKE '%[reportée]%'
                      AND prev.date < ta.date
                      AND prev.section = ta.section
                      AND prev.title = ta.title
                      AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                      AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                      AND COALESCE(prev.source_id, '') = COALESCE(ta.source_id, '')
                      AND COALESCE(prev.time, '') = COALESCE(ta.time, '')
                  ) AS is_rolled,
                  (
                    SELECT MAX(prev.date)
                    FROM task_assignments prev
                    WHERE prev.deleted_at IS NOT NULL
                      AND prev.notes LIKE '%[reportée]%'
                      AND prev.date < ta.date
                      AND prev.section = ta.section
                      AND prev.title = ta.title
                      AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                      AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                      AND COALESCE(prev.source_id, '') = COALESCE(ta.source_id, '')
                      AND COALESCE(prev.time, '') = COALESCE(ta.time, '')
                  ) AS rolled_from_date,
                  a.nom AS affaire_nom, a.titre AS affaire_titre,
                  a.type AS affaire_type, a.client AS affaire_client
           FROM task_assignments ta
           LEFT JOIN affaires a ON ta.affaire_num = a.numero_affaire
           WHERE ta.date = ?
             AND (ta.deleted_at IS NULL OR ta.status = 'done')
           ORDER BY ta.period ASC, ta.time ASC, ta.section ASC`,
        )
        .all(date);

      res.json(tasks);
    } catch (error) {
      logger.error('GET /api/suivi/planning-tasks error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── GET /api/suivi/recurring/:personnelId ─── Liste des récurrences d'un personnel
  app.get('/api/suivi/recurring/:personnelId', authenticateToken, (req, res) => {
    try {
      const personnelId = Number(req.params.personnelId);
      const person = db.prepare('SELECT id, user_id FROM persons WHERE id = ?').get(personnelId);
      if (!person) {
        return res.status(404).json({ success: false, error: 'Personnel non trouvé' });
      }

      const currentUser = db
        .prepare('SELECT id, is_admin FROM users WHERE id = ?')
        .get(req.user.id);
      if (!canManagePerson(person, currentUser)) {
        return res.status(403).json({ success: false, error: 'Accès refusé' });
      }

      const rows = db
        .prepare(
          `SELECT *
           FROM tracking_recurring_tasks
           WHERE person_id = ?
           ORDER BY active DESC, created_at DESC`,
        )
        .all(personnelId);

      res.json(rows);
    } catch (error) {
      logger.error('GET /api/suivi/recurring/:personnelId error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── POST /api/suivi/recurring/:personnelId ─── Créer une récurrence Suivi
  app.post(
    '/api/suivi/recurring/:personnelId',
    authenticateToken,
    requireNotReadOnly,
    validate(suiviRecurringTaskCreateSchema),
    (req, res) => {
      try {
        const personnelId = Number(req.params.personnelId);
        const person = db.prepare('SELECT id, user_id FROM persons WHERE id = ?').get(personnelId);
        if (!person) {
          return res.status(404).json({ success: false, error: 'Personnel non trouvé' });
        }

        const currentUser = db
          .prepare('SELECT id, is_admin FROM users WHERE id = ?')
          .get(req.user.id);
        if (!canManagePerson(person, currentUser)) {
          return res.status(403).json({ success: false, error: 'Accès refusé' });
        }

        const {
          title,
          period,
          recurrence,
          day_of_week,
          day_of_month,
          default_time_spent,
          default_comment,
          active,
        } = req.body;

        const id = crypto.randomUUID().replace(/-/g, '');

        db.prepare(
          `INSERT INTO tracking_recurring_tasks (
             id, person_id, title, period, recurrence, day_of_week, day_of_month,
             default_time_spent, default_comment, active, created_by
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          personnelId,
          title,
          period,
          recurrence,
          recurrence === 'weekly' ? day_of_week : null,
          recurrence === 'monthly' ? day_of_month : null,
          default_time_spent || 0,
          default_comment || '',
          active ?? 1,
          req.user.id,
        );

        const created = db.prepare('SELECT * FROM tracking_recurring_tasks WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        logger.error('POST /api/suivi/recurring/:personnelId error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PUT /api/suivi/recurring/:id ─── Modifier une récurrence Suivi
  app.put(
    '/api/suivi/recurring/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(suiviRecurringTaskUpdateSchema),
    (req, res) => {
      try {
        const recurring = db
          .prepare('SELECT * FROM tracking_recurring_tasks WHERE id = ?')
          .get(req.params.id);
        if (!recurring) {
          return res.status(404).json({ success: false, error: 'Récurrence introuvable' });
        }

        const person = db
          .prepare('SELECT id, user_id FROM persons WHERE id = ?')
          .get(recurring.person_id);
        const currentUser = db
          .prepare('SELECT id, is_admin FROM users WHERE id = ?')
          .get(req.user.id);
        if (!canManagePerson(person, currentUser)) {
          return res.status(403).json({ success: false, error: 'Accès refusé' });
        }

        const data = req.body;
        const fields = [
          'title',
          'period',
          'recurrence',
          'day_of_week',
          'day_of_month',
          'default_time_spent',
          'default_comment',
          'active',
        ].filter((f) => data[f] !== undefined);

        if (fields.length === 0) {
          return res.status(400).json({ success: false, error: 'Aucun champ à mettre à jour' });
        }

        const setClause = fields.map((f) => `${f} = ?`).join(', ');
        const values = fields.map((f) => data[f]);
        db.prepare(`UPDATE tracking_recurring_tasks SET ${setClause} WHERE id = ?`).run(
          ...values,
          req.params.id,
        );

        const updated = db
          .prepare('SELECT * FROM tracking_recurring_tasks WHERE id = ?')
          .get(req.params.id);
        res.json(updated);
      } catch (error) {
        logger.error('PUT /api/suivi/recurring/:id error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── DELETE /api/suivi/recurring/:id ─── Supprimer une récurrence Suivi
  app.delete('/api/suivi/recurring/:id', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const recurring = db
        .prepare('SELECT id, person_id FROM tracking_recurring_tasks WHERE id = ?')
        .get(req.params.id);
      if (!recurring) {
        return res.status(404).json({ success: false, error: 'Récurrence introuvable' });
      }

      const person = db
        .prepare('SELECT id, user_id FROM persons WHERE id = ?')
        .get(recurring.person_id);
      const currentUser = db
        .prepare('SELECT id, is_admin FROM users WHERE id = ?')
        .get(req.user.id);
      if (!canManagePerson(person, currentUser)) {
        return res.status(403).json({ success: false, error: 'Accès refusé' });
      }

      db.prepare('DELETE FROM tracking_recurring_tasks WHERE id = ?').run(req.params.id);
      res.json({ success: true });
    } catch (error) {
      logger.error('DELETE /api/suivi/recurring/:id error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── PATCH /api/suivi/tache/:tacheId ─── Mise à jour d'une entrée
  app.patch(
    '/api/suivi/tache/:tacheId',
    authenticateToken,
    requireNotReadOnly,
    validate(entryPatchSchema),
    (req, res) => {
      try {
        const entry = db
          .prepare(
            'SELECT te.*, ts.person_id FROM tracking_entries te JOIN tracking_sheets ts ON ts.id = te.sheet_id WHERE te.id = ?',
          )
          .get(req.params.tacheId);
        if (!entry) {
          return res.status(404).json({ success: false, error: 'Entrée non trouvée' });
        }

        // Vérification des droits
        const person = db.prepare('SELECT user_id FROM persons WHERE id = ?').get(entry.person_id);
        const currentUser = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.id);
        if (currentUser?.is_admin !== 1 && person?.user_id !== req.user.id) {
          return res.status(403).json({ success: false, error: 'Accès refusé' });
        }

        const fields = [];
        const params = [];
        for (const [key, value] of Object.entries(req.body)) {
          if (['completed', 'time_spent', 'comment', 'task', 'period'].includes(key)) {
            fields.push(`${key} = ?`);
            params.push(value);
          }
        }

        if (fields.length > 0) {
          fields.push("modified_at = datetime('now')");
          db.prepare(`UPDATE tracking_entries SET ${fields.join(', ')} WHERE id = ?`).run(
            ...params,
            req.params.tacheId,
          );

          // Synchroniser le statut de la tâche planifiée liée
          if (req.body.completed !== undefined && entry.task_assignment_id) {
            const newStatus = req.body.completed === 1 ? 'done' : 'pending';
            db.prepare('UPDATE task_assignments SET status = ? WHERE id = ?').run(
              newStatus,
              entry.task_assignment_id,
            );
          }
        }

        const updated = db
          .prepare('SELECT * FROM tracking_entries WHERE id = ?')
          .get(req.params.tacheId);
        res.json(updated);
      } catch (error) {
        logger.error('PATCH /api/suivi/tache/:tacheId error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );
}
