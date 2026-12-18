// ═══════════════════════════════════════════════════════════════
// Module Planning — Tâches récurrentes, nettoyage et report
// Extrait de planningRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';

import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import {
  dateBodySchema,
  fromDateBodySchema,
  recurringTaskCreateSchema,
  recurringTaskUpdateSchema,
} from '../schemas/planning.js';
import { copyTaskAssignments } from '../services/planning/taskAssignments.js';
import { normalizeTaskPeriodPatch } from '../services/planning/tasks.js';

// Générer les tâches récurrentes pour une date donnée
export function generateRecurringTasks(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const dayOfWeek = d.getDay(); // 0=dim, 1=lun...
  const dayOfMonth = d.getDate();

  const recurring = db.prepare('SELECT * FROM recurring_tasks WHERE active = 1').all();
  const insertStmt = db.prepare(`
    INSERT INTO task_assignments (id, date, period, time, section, title, notes, source_type, source_id, status, visible, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'recurring', ?, 'pending', 1, datetime('now'))
  `);

  let count = 0;
  for (const rt of recurring) {
    let shouldGenerate = false;
    if (rt.recurrence === 'daily') shouldGenerate = true;
    else if (rt.recurrence === 'weekly' && rt.day_of_week === dayOfWeek) shouldGenerate = true;
    else if (rt.recurrence === 'monthly' && rt.day_of_month === dayOfMonth) shouldGenerate = true;

    if (!shouldGenerate) continue;

    // Vérifier qu'on n'a pas déjà créé cette tâche (y compris si elle a été soft-deleted)
    const existing = db
      .prepare(
        "SELECT 1 FROM task_assignments WHERE source_type = 'recurring' AND source_id = ? AND date = ?",
      )
      .get(rt.id, dateStr);
    if (existing) continue;

    let normalized;
    try {
      normalized = normalizeTaskPeriodPatch(rt);
    } catch (error) {
      logger.warn(`[planning] récurrence ${rt.id} ignorée: ${error.message}`);
      continue;
    }

    const id = crypto.randomUUID().replace(/-/g, '');
    insertStmt.run(
      id,
      dateStr,
      normalized.period,
      normalized.time,
      rt.section,
      rt.title,
      rt.notes,
      rt.id,
    );
    count++;
  }
  return count;
}

// Reporter les tâches non terminées au lendemain
export function rolloverPendingTasks(fromDate) {
  const d = new Date(fromDate + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  const nextDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Tâches pending/in_progress du jour qui ne sont pas des RDV/événements
  // Exclure les soft-deleted ET les tâches récurrentes (elles seront re-générées)
  const pending = db
    .prepare(
      `
    SELECT * FROM task_assignments
    WHERE date = ? AND status IN ('pending', 'in_progress')
      AND section NOT IN ('rdv', 'evenements')
      AND source_type != 'recurring'
      AND deleted_at IS NULL
  `,
    )
    .all(fromDate);

  const insertStmt = db.prepare(`
    INSERT INTO task_assignments (id, display_event_id, person_id, date, period, time, end_time, section, title, notes, source_type, source_id, google_event_title, affaire_num, status, visible, location_address, location_lat, location_lng, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, datetime('now'))
  `);
  // Soft-delete l'originale après report pour éviter les copies infinies
  const markRolledStmt = db.prepare(
    "UPDATE task_assignments SET deleted_at = datetime('now'), notes = COALESCE(notes, '') || ' [reportée]' WHERE id = ?",
  );

  let count = 0;
  for (const t of pending) {
    // Vérifier pas de doublon ACTIF sur la date cible.
    // ⚠️ Le check (date, section, title) seul est INSUFFISANT : plusieurs
    // préparations distinctes (affaires différentes, personnes différentes)
    // peuvent partager exactement le même titre (ex. « 🔧 Préparation »).
    // Sans person_id/source_id/affaire_num dans le check, le 1er rollover
    // crée une ligne et les suivants la voient comme un doublon → tous les
    // autres se font silencieusement soft-delete sans report.
    // On exclut aussi les soft-deleted (sinon d'anciennes copies bloquent).
    const dup = db
      .prepare(
        `SELECT 1 FROM task_assignments
           WHERE date = ?
             AND section = ?
             AND title = ?
             AND COALESCE(person_id, -1) = COALESCE(?, -1)
             AND COALESCE(source_id, '') = COALESCE(?, '')
             AND COALESCE(affaire_num, '') = COALESCE(?, '')
             AND deleted_at IS NULL`,
      )
      .get(
        nextDate,
        t.section,
        t.title,
        t.person_id ?? null,
        t.source_id ?? null,
        t.affaire_num ?? null,
      );
    if (dup) {
      // Doublon trouvé : soft-delete l'originale quand même
      markRolledStmt.run(t.id);
      continue;
    }

    const id = crypto.randomUUID().replace(/-/g, '');
    insertStmt.run(
      id,
      t.display_event_id,
      t.person_id,
      nextDate,
      t.period,
      t.time,
      t.end_time,
      t.section,
      t.title,
      t.notes || '',
      t.source_type,
      t.source_id,
      t.google_event_title,
      t.affaire_num,
      t.visible ?? 1,
      t.location_address || null,
      t.location_lat ?? null,
      t.location_lng ?? null,
    );
    copyTaskAssignments(db, t.id, id, t.person_id ?? null);
    markRolledStmt.run(t.id);
    count++;
  }
  return count;
}

export function setupRecurringTaskRoutes(app, authenticateToken) {
  // ═══════════════════════════════════════════════════════════════
  // ──────── TÂCHES RÉCURRENTES ─────────────────────────────────
  // ═══════════════════════════════════════════════════════════════

  // GET /api/planning/recurring-tasks
  app.get('/api/planning/recurring-tasks', authenticateToken, (req, res) => {
    try {
      const rows = db.prepare('SELECT * FROM recurring_tasks ORDER BY created_at DESC').all();
      res.json({ recurringTasks: rows });
    } catch (error) {
      logger.error('GET /api/planning/recurring-tasks error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/planning/recurring-tasks
  app.post(
    '/api/planning/recurring-tasks',
    authenticateToken,
    requireNotReadOnly,
    validate(recurringTaskCreateSchema),
    (req, res) => {
      try {
        const { title, section, time, period, recurrence, day_of_week, day_of_month, notes } =
          req.body;
        const normalizedPeriod = normalizeTaskPeriodPatch({ period, time });
        const id = crypto.randomUUID().replace(/-/g, '');
        db.prepare(
          `
        INSERT INTO recurring_tasks (id, title, section, time, period, recurrence, day_of_week, day_of_month, notes, active, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, datetime('now'))
      `,
        ).run(
          id,
          title.trim(),
          section || 'manual',
          normalizedPeriod.time || null,
          normalizedPeriod.period || null,
          recurrence || 'daily',
          day_of_week ?? null,
          day_of_month ?? null,
          notes || '',
          req.user.id,
        );
        const created = db.prepare('SELECT * FROM recurring_tasks WHERE id = ?').get(id);
        res.status(201).json(created);
      } catch (error) {
        if (error?.code === 'PLANNING_V2_VALIDATION') {
          return res.status(400).json({ success: false, error: error.message });
        }
        logger.error('POST /api/planning/recurring-tasks error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/planning/recurring-tasks/:id
  app.put(
    '/api/planning/recurring-tasks/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(recurringTaskUpdateSchema),
    (req, res) => {
      try {
        const {
          title,
          section,
          time,
          period,
          recurrence,
          day_of_week,
          day_of_month,
          notes,
          active,
        } = req.body;
        const normalizedPeriod = normalizeTaskPeriodPatch({ period, time });
        db.prepare(
          `
        UPDATE recurring_tasks SET title = ?, section = ?, time = ?, period = ?, recurrence = ?, day_of_week = ?, day_of_month = ?, notes = ?, active = ?
        WHERE id = ?
      `,
        ).run(
          title,
          section || 'manual',
          normalizedPeriod.time || null,
          normalizedPeriod.period || null,
          recurrence || 'daily',
          day_of_week ?? null,
          day_of_month ?? null,
          notes || '',
          active ?? 1,
          req.params.id,
        );
        const updated = db.prepare('SELECT * FROM recurring_tasks WHERE id = ?').get(req.params.id);
        if (!updated)
          return res.status(404).json({ success: false, error: 'Tâche récurrente introuvable' });
        res.json(updated);
      } catch (error) {
        if (error?.code === 'PLANNING_V2_VALIDATION') {
          return res.status(400).json({ success: false, error: error.message });
        }
        logger.error('PUT /api/planning/recurring-tasks/:id error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/planning/recurring-tasks/:id
  app.delete(
    '/api/planning/recurring-tasks/:id',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const result = db.prepare('DELETE FROM recurring_tasks WHERE id = ?').run(req.params.id);
        if (result.changes === 0)
          return res.status(404).json({ success: false, error: 'Introuvable' });
        res.json({ success: true });
      } catch (error) {
        logger.error('DELETE /api/planning/recurring-tasks error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/planning/recurring-tasks/generate
  // Génère les tâches récurrentes pour une date donnée
  app.post(
    '/api/planning/recurring-tasks/generate',
    authenticateToken,
    requireNotReadOnly,
    validate(dateBodySchema),
    (req, res) => {
      try {
        const { date } = req.body;
        const count = generateRecurringTasks(date);
        res.json({ generated: count });
      } catch (error) {
        logger.error('POST /api/planning/recurring-tasks/generate error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/planning/tasks/clear-completed
  // Soft-delete toutes les tâches terminées d'une date donnée
  app.post(
    '/api/planning/tasks/clear-completed',
    authenticateToken,
    requireNotReadOnly,
    validate(dateBodySchema),
    (req, res) => {
      try {
        const { date } = req.body;
        const result = db
          .prepare(
            `
        UPDATE task_assignments
        SET deleted_at = datetime('now'), modified_by = ?, modified_at = datetime('now')
        WHERE date = ? AND status = 'done' AND deleted_at IS NULL
      `,
          )
          .run(req.user.id, date);
        // Aussi nettoyer display_completed_events associés
        db.prepare(
          `
        DELETE FROM display_completed_events
        WHERE event_id IN (
          SELECT id FROM task_assignments WHERE date = ? AND status = 'done'
        )
      `,
        ).run(date);
        res.json({ cleared: result.changes });
      } catch (error) {
        logger.error('POST /api/planning/tasks/clear-completed error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/planning/tasks/rollover
  // Reporter les tâches non terminées au lendemain
  app.post(
    '/api/planning/tasks/rollover',
    authenticateToken,
    requireNotReadOnly,
    validate(fromDateBodySchema),
    (req, res) => {
      try {
        const { fromDate } = req.body;
        const count = rolloverPendingTasks(fromDate);
        res.json({ rolled: count });
      } catch (error) {
        logger.error('POST /api/planning/tasks/rollover error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );
}
