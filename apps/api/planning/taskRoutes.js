// ═══════════════════════════════════════════════════════════════
// Module Planning — Routes Tasks + Export PDF
// Extrait de planningRoutes.js — Sprint 2
// ═══════════════════════════════════════════════════════════════

import { personnelPlanningCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { taskBatchSchema, taskCreateSchema, taskUpdateSchema } from '../schemas/planning.js';
import { syncAffaireTasks } from '../services/planning/affaireTaskSync.js';
import { moveTaskAssignments, syncTaskAssignment } from '../services/planning/taskAssignments.js';
import { getTaskLocation, resolveDefaultTaskLocation } from '../services/planning/taskLocations.js';
import { checkTaskPhaseOrder } from '../services/planning/taskPhaseOrder.js';
import { TASK_RESERVATION_DATE_MATCH_SQL } from '../services/planning/taskReservationVehicles.js';
import { normalizeTaskPeriodPatch } from '../services/planning/tasks.js';
import { setupTaskPdfRoutes } from './taskPdfRoutes.js';

// Validation dates/heures (copie locale depuis planningRoutes.js)
const DATE_RE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function isValidDate(str) {
  return typeof str === 'string' && DATE_RE.test(str);
}
function isValidTime(str) {
  return typeof str === 'string' && TIME_RE.test(str);
}

const ASSOCIATION_DUPLICATE_ACTIONS = new Set(['ignore', 'merge']);

function findAssociationDuplicates(taskIds, affaireNum, operationId) {
  if (!Array.isArray(taskIds) || taskIds.length === 0) return [];
  const placeholders = taskIds.map(() => '?').join(',');
  const selected = db
    .prepare(
      `SELECT id, date, section, title, affaire_num
       FROM task_assignments
       WHERE deleted_at IS NULL AND id IN (${placeholders})
       ORDER BY date ASC, time ASC, id ASC`,
    )
    .all(...taskIds);
  if (selected.length === 0) return [];
  const findExisting = operationId
    ? db.prepare(
        `SELECT id, date, section, title, affaire_num, operation_id
         FROM task_assignments
         WHERE deleted_at IS NULL
           AND id <> ?
           AND date = ?
           AND section = ?
           AND UPPER(TRIM(COALESCE(affaire_num, ''))) = UPPER(TRIM(?))
           AND operation_id = ?
         ORDER BY time ASC, id ASC
         LIMIT 1`,
      )
    : db.prepare(
        `SELECT id, date, section, title, affaire_num, operation_id
         FROM task_assignments
         WHERE deleted_at IS NULL
           AND id <> ?
           AND date = ?
           AND section = ?
           AND UPPER(TRIM(COALESCE(affaire_num, ''))) = UPPER(TRIM(?))
         ORDER BY time ASC, id ASC
         LIMIT 1`,
      );
  const duplicates = [];
  for (const task of selected) {
    if (String(task.affaire_num || '').trim()) continue;
    const existing = operationId
      ? findExisting.get(task.id, task.date, task.section, affaireNum, operationId)
      : findExisting.get(task.id, task.date, task.section, affaireNum);
    if (!existing) continue;
    duplicates.push({
      task_id: task.id,
      task_title: task.title || '',
      date: task.date,
      section: task.section,
      existing_task: {
        id: existing.id,
        title: existing.title || '',
        date: existing.date,
        section: existing.section,
        affaire_num: existing.affaire_num || null,
        operation_id: existing.operation_id ?? null,
      },
    });
  }
  return duplicates;
}

export function setupTaskRoutes(app, authenticateToken) {
  // ═══════════════════════════════════════════════
  // PLANIFICATION — TÂCHES — CRUD
  // ═══════════════════════════════════════════════

  // Matérialise les tâches récurrentes actives pour chaque date de la plage
  // demandée (idempotent : ignore les tâches déjà générées). Nécessaire pour
  // que la vue semaine et toute vue future affichent les récurrentes sans
  // attendre le cron 00h00 du jour concerné.
  function materializeRecurringForRange(fromDate, toDate) {
    if (!fromDate || !toDate) return;
    const start = new Date(fromDate + 'T00:00:00');
    const end = new Date(toDate + 'T00:00:00');
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return;
    // Garde-fou : cap à 92 jours pour éviter tout abus (une saison max).
    if (end - start > 92 * 24 * 3600 * 1000) return;

    const recurring = db.prepare('SELECT * FROM recurring_tasks WHERE active = 1').all();
    if (recurring.length === 0) return;

    const insertStmt = db.prepare(`
      INSERT INTO task_assignments (id, date, period, time, section, title, notes, source_type, source_id, status, visible, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'recurring', ?, 'pending', 1, datetime('now'))
    `);
    const existsStmt = db.prepare(
      "SELECT 1 FROM task_assignments WHERE source_type = 'recurring' AND source_id = ? AND date = ?",
    );

    const cur = new Date(start);
    while (cur <= end) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, '0');
      const d = String(cur.getDate()).padStart(2, '0');
      const dateStr = `${y}-${m}-${d}`;
      const dayOfWeek = cur.getDay();
      const dayOfMonth = cur.getDate();

      for (const rt of recurring) {
        let shouldGenerate = false;
        if (rt.recurrence === 'daily') shouldGenerate = true;
        else if (rt.recurrence === 'weekly' && rt.day_of_week === dayOfWeek) shouldGenerate = true;
        else if (rt.recurrence === 'monthly' && rt.day_of_month === dayOfMonth)
          shouldGenerate = true;
        if (!shouldGenerate) continue;
        if (existsStmt.get(rt.id, dateStr)) continue;
        let normalized;
        try {
          normalized = normalizeTaskPeriodPatch(rt);
        } catch (e) {
          logger.warn(`[planning] récurrence ${rt.id} ignorée: ${e.message}`);
          continue;
        }
        insertStmt.run(
          crypto.randomUUID().replace(/-/g, ''),
          dateStr,
          normalized.period,
          normalized.time,
          rt.section,
          rt.title,
          rt.notes,
          rt.id,
        );
      }
      cur.setDate(cur.getDate() + 1);
    }
  }

  // ─── GET /api/planning/tasks ───
  // Filtres : date, dateFrom, dateTo, person_id, section, status
  app.get('/api/planning/tasks', authenticateToken, (req, res) => {
    try {
      // Matérialiser les récurrentes pour la plage demandée avant la lecture,
      // afin que la vue semaine (dateFrom/dateTo) ou une vue jour future les affiche.
      try {
        if (req.query.dateFrom && req.query.dateTo) {
          materializeRecurringForRange(req.query.dateFrom, req.query.dateTo);
        } else if (req.query.date) {
          materializeRecurringForRange(req.query.date, req.query.date);
        }
      } catch (e) {
        logger.warn('materializeRecurringForRange error:', e.message);
      }

      let query = `
      SELECT ta.*, 
             dde.affaire_id AS event_affaire_id,
             dde.type AS event_type,
             dde.category AS event_category,
             dde.client AS event_client,
             dde.location AS event_location,
             p.first_name AS person_first_name,
             p.last_name AS person_last_name,
             cu.name AS completed_by_name,
             r.vehicle_id AS reservation_vehicle_id,
             COALESCE(
               v.name,
               (
                 SELECT GROUP_CONCAT(DISTINCT v2.name)
                 FROM reservations r2
                 LEFT JOIN vehicles v2 ON r2.vehicle_id = v2.id
                 WHERE (
                   UPPER(TRIM(r2.affaire)) = UPPER(TRIM(ta.affaire_num))
                   OR INSTR(UPPER(COALESCE(r2.affaires, '[]')), '"' || UPPER(TRIM(ta.affaire_num)) || '"') > 0
                 )
                   AND ${TASK_RESERVATION_DATE_MATCH_SQL}
               )
             ) AS reservation_vehicle_name,
             COALESCE(
               v.registration,
               (
                 SELECT GROUP_CONCAT(DISTINCT v2.registration)
                 FROM reservations r2
                 LEFT JOIN vehicles v2 ON r2.vehicle_id = v2.id
                 WHERE (
                   UPPER(TRIM(r2.affaire)) = UPPER(TRIM(ta.affaire_num))
                   OR INSTR(UPPER(COALESCE(r2.affaires, '[]')), '"' || UPPER(TRIM(ta.affaire_num)) || '"') > 0
                 )
                   AND ${TASK_RESERVATION_DATE_MATCH_SQL}
               )
             ) AS reservation_vehicle_reg,
             r.start_date AS reservation_start,
             r.end_date AS reservation_end,
             r.driver_name AS reservation_driver,
             EXISTS (
               SELECT 1
               FROM task_assignments prev
               WHERE prev.deleted_at IS NOT NULL
                 AND (
                   lower(prev.notes) LIKE '%[reportée]%'
                   OR lower(prev.notes) LIKE '%[reportée %'
                   OR lower(prev.notes) LIKE '%[reportee]%'
                   OR lower(prev.notes) LIKE '%[reportee %'
                 )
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
                 AND (
                   lower(prev.notes) LIKE '%[reportée]%'
                   OR lower(prev.notes) LIKE '%[reportée %'
                   OR lower(prev.notes) LIKE '%[reportee]%'
                   OR lower(prev.notes) LIKE '%[reportee %'
                 )
                 AND prev.date < ta.date
                 AND prev.section = ta.section
                 AND prev.title = ta.title
                 AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                 AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                 AND COALESCE(prev.source_id, '') = COALESCE(ta.source_id, '')
                 AND COALESCE(prev.time, '') = COALESCE(ta.time, '')
             ) AS rolled_from_date,
             (
               SELECT a.nom FROM affaires a
               WHERE a.numero_affaire = ta.affaire_num
               LIMIT 1
             ) AS affaire_nom,
             (
               SELECT a.client FROM affaires a
               WHERE a.numero_affaire = ta.affaire_num
               LIMIT 1
             ) AS affaire_client
      FROM task_assignments ta
      LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
      LEFT JOIN persons p ON ta.person_id = p.id
      LEFT JOIN users cu ON cu.id = ta.completed_by
      LEFT JOIN reservations r ON ta.reservation_id = r.id
      LEFT JOIN vehicles v ON r.vehicle_id = v.id
      WHERE ta.deleted_at IS NULL
    `;
      const params = [];

      if (req.query.date) {
        query += ' AND ta.date = ?';
        params.push(req.query.date);
      }
      if (req.query.dateFrom) {
        query += ' AND ta.date >= ?';
        params.push(req.query.dateFrom);
      }
      if (req.query.dateTo) {
        query += ' AND ta.date <= ?';
        params.push(req.query.dateTo);
      }
      if (req.query.person_id) {
        query += ' AND ta.person_id = ?';
        params.push(req.query.person_id);
      }
      if (req.query.section) {
        query += ' AND ta.section = ?';
        params.push(req.query.section);
      }
      if (req.query.status) {
        query += ' AND ta.status = ?';
        params.push(req.query.status);
      }
      if (req.query.affaire_num) {
        query += ' AND ta.affaire_num = ?';
        params.push(req.query.affaire_num);
      }
      if (req.query.operation_id !== undefined) {
        const operationId = Number(req.query.operation_id);
        if (!Number.isSafeInteger(operationId) || operationId < 0) {
          return res
            .status(400)
            .json({ success: false, error: "Identifiant d'opération invalide" });
        }
        query += operationId === 0 ? ' AND ta.operation_id IS NULL' : ' AND ta.operation_id = ?';
        if (operationId > 0) params.push(operationId);
      }

      query += ' ORDER BY ta.date ASC, ta.period ASC, ta.time ASC';

      const tasks = db
        .prepare(query)
        .all(...params)
        .map((task) => {
          const locationAddress = getTaskLocation({ db, task });
          return locationAddress ? { ...task, location_address: locationAddress } : task;
        });
      res.json(tasks);
    } catch (error) {
      logger.error('GET /api/planning/tasks error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  setupTaskPdfRoutes(app, authenticateToken);

  // ─── GET /api/planning/tasks/:id ───
  app.get('/api/planning/tasks/:id', authenticateToken, (req, res) => {
    try {
      const task = db
        .prepare(
          `
      SELECT ta.*, 
             dde.affaire_id AS event_affaire_id,
             dde.type AS event_type,
             dde.category AS event_category,
             p.first_name AS person_first_name,
             p.last_name AS person_last_name,
             cu.name AS completed_by_name
      FROM task_assignments ta
      LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
      LEFT JOIN persons p ON ta.person_id = p.id
      LEFT JOIN users cu ON cu.id = ta.completed_by
      WHERE ta.id = ? AND ta.deleted_at IS NULL
    `,
        )
        .get(req.params.id);

      if (!task) return res.status(404).json({ success: false, error: 'Tâche non trouvée' });
      res.json(task);
    } catch (error) {
      logger.error('GET /api/planning/tasks/:id error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── POST /api/planning/tasks ───
  app.post(
    '/api/planning/tasks',
    authenticateToken,
    requireNotReadOnly,
    validate(taskCreateSchema),
    (req, res) => {
      try {
        const {
          display_event_id,
          person_id,
          date,
          period,
          time,
          end_time,
          section,
          title,
          notes,
          source_type,
          source_id,
          google_event_title,
          affaire_num,
          operation_id,
          status,
          reservation_id,
          location_address,
          location_lat,
          location_lng,
          all_day,
          client_name,
        } = req.body;

        const normalizedPeriod = normalizeTaskPeriodPatch({ period, time, end_time, all_day });

        if (!date) {
          return res.status(400).json({ success: false, error: 'Le champ date est obligatoire' });
        }
        if (!isValidDate(date)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format date invalide (attendu YYYY-MM-DD)' });
        }
        if (operation_id != null) {
          const operation = db
            .prepare(
              `SELECT o.id FROM affaire_operations o
             JOIN affaires a ON a.id = o.affaire_id
             WHERE o.id = ? AND a.numero_affaire = ?`,
            )
            .get(operation_id, affaire_num);
          if (!operation) {
            return res
              .status(400)
              .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
          }
        }
        if (normalizedPeriod.time && !isValidTime(normalizedPeriod.time)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format heure invalide (attendu HH:mm)' });
        }
        if (normalizedPeriod.end_time && !isValidTime(normalizedPeriod.end_time)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format end_time invalide (attendu HH:mm)' });
        }

        const effectiveLocationAddress =
          typeof location_address === 'string' && location_address.trim()
            ? location_address
            : resolveDefaultTaskLocation({
                db,
                affaireNum: affaire_num,
                operationId: operation_id,
              }) || null;
        const id = crypto.randomUUID().replace(/-/g, '');

        // RDV/événements masqués par défaut sur l'écran TV (visible=0)
        const effectiveSection = section || 'manual';
        const EVENT_SECTIONS = ['rdv', 'evenements'];
        const defaultVisible = EVENT_SECTIONS.includes(effectiveSection) ? 0 : 1;

        // Ordre des phases : une livraison ne part pas avant sa preparation.
        const phaseOrderError = checkTaskPhaseOrder(db, {
          affaireNum: affaire_num,
          section: effectiveSection,
          title,
          date,
          time: normalizedPeriod.time,
          period: normalizedPeriod.period,
          status,
        });
        if (phaseOrderError) {
          return res
            .status(400)
            .json({ success: false, error: phaseOrderError, code: 'PHASE_ORDER' });
        }

        const stmt = db.prepare(`
      INSERT INTO task_assignments (id, display_event_id, person_id, date, period, time, end_time, section, title, notes, source_type, source_id, google_event_title, affaire_num, operation_id, status, visible, reservation_id, location_address, location_lat, location_lng, all_day, client_name, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `);

        db.transaction(() => {
          stmt.run(
            id,
            display_event_id || null,
            person_id || null,
            date,
            normalizedPeriod.period || null,
            normalizedPeriod.time || null,
            normalizedPeriod.end_time || null,
            effectiveSection,
            title || null,
            notes || '',
            source_type || 'manual',
            source_id || null,
            google_event_title || null,
            affaire_num || null,
            operation_id || null,
            status || 'pending',
            defaultVisible,
            reservation_id || null,
            effectiveLocationAddress || null,
            location_lat != null ? location_lat : null,
            location_lng != null ? location_lng : null,
            normalizedPeriod.all_day ? 1 : 0,
            client_name || null,
            req.user.id,
          );
          syncTaskAssignment(db, id, null, person_id || null);
        })();
        personnelPlanningCache.clear();

        // Retourner avec les JOINs
        const created = db
          .prepare(
            `
      SELECT ta.*, 
             dde.affaire_id AS event_affaire_id,
             dde.type AS event_type,
             p.first_name AS person_first_name,
             p.last_name AS person_last_name
      FROM task_assignments ta
      LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
      LEFT JOIN persons p ON ta.person_id = p.id
      WHERE ta.id = ?
    `,
          )
          .get(id);

        res.status(201).json(created);
      } catch (error) {
        if (error?.code === 'PLANNING_V2_VALIDATION') {
          return res.status(400).json({ success: false, error: error.message });
        }
        logger.error('POST /api/planning/tasks error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── POST /api/planning/tasks/batch ───
  // Création en lot de tâches (pour workflow événement → tâches)
  app.post(
    '/api/planning/tasks/batch',
    authenticateToken,
    requireNotReadOnly,
    validate(taskBatchSchema),
    (req, res) => {
      try {
        const { tasks: taskList } = req.body;

        const EVENT_SECTIONS_BATCH = ['rdv', 'evenements'];
        const insertStmt = db.prepare(`
      INSERT INTO task_assignments (id, display_event_id, person_id, date, period, time, end_time, section, title, notes, source_type, source_id, google_event_title, affaire_num, operation_id, status, visible, location_address, location_lat, location_lng, all_day, client_name, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `);

        const createdIds = [];
        const skipped = [];
        for (const task of taskList) {
          if (task.operation_id == null) continue;
          const operation = db
            .prepare(
              `SELECT o.id FROM affaire_operations o
               JOIN affaires a ON a.id = o.affaire_id
               WHERE o.id = ? AND a.numero_affaire = ?`,
            )
            .get(task.operation_id, task.affaire_num);
          if (!operation) {
            return res
              .status(400)
              .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
          }
        }
        const insertMany = db.transaction((items) => {
          for (const t of items) {
            if (!t.date) continue;
            if (!isValidDate(t.date)) {
              skipped.push(t.date);
              continue;
            }
            const id = crypto.randomUUID().replace(/-/g, '');
            const sect = t.section || 'manual';
            const vis = EVENT_SECTIONS_BATCH.includes(sect) ? 0 : 1;
            const normalizedPeriod = normalizeTaskPeriodPatch(t);
            const phaseOrderError = checkTaskPhaseOrder(db, {
              affaireNum: t.affaire_num,
              section: sect,
              title: t.title,
              date: t.date,
              time: normalizedPeriod.time,
              period: normalizedPeriod.period,
              status: t.status,
            });
            if (phaseOrderError) {
              const phaseError = new Error(phaseOrderError);
              phaseError.code = 'PHASE_ORDER';
              throw phaseError;
            }
            const locationAddress =
              typeof t.location_address === 'string' && t.location_address.trim()
                ? t.location_address
                : resolveDefaultTaskLocation({
                    db,
                    affaireNum: t.affaire_num,
                    operationId: t.operation_id,
                  }) || null;
            insertStmt.run(
              id,
              t.display_event_id || null,
              t.person_id || null,
              t.date,
              normalizedPeriod.period || null,
              normalizedPeriod.time || null,
              normalizedPeriod.end_time || null,
              sect,
              t.title || null,
              t.notes || '',
              t.source_type || 'manual',
              t.source_id || null,
              t.google_event_title || null,
              t.affaire_num || null,
              t.operation_id || null,
              t.status || 'pending',
              vis,
              locationAddress || null,
              t.location_lat != null ? t.location_lat : null,
              t.location_lng != null ? t.location_lng : null,
              normalizedPeriod.all_day ? 1 : 0,
              t.client_name || null,
              req.user.id,
            );
            syncTaskAssignment(db, id, null, t.person_id || null);
            createdIds.push(id);
          }
        });

        insertMany(taskList);
        personnelPlanningCache.clear();

        // Retourner les tâches créées
        if (createdIds.length > 0) {
          const placeholders = createdIds.map(() => '?').join(',');
          const created = db
            .prepare(
              `
        SELECT ta.*, 
               p.first_name AS person_first_name,
               p.last_name AS person_last_name
        FROM task_assignments ta
        LEFT JOIN persons p ON ta.person_id = p.id
        WHERE ta.id IN (${placeholders})
        ORDER BY ta.date ASC, ta.time ASC
      `,
            )
            .all(...createdIds);
          res.status(201).json(created);
        } else {
          res.status(201).json([]);
        }
      } catch (error) {
        if (error?.code === 'PLANNING_V2_VALIDATION') {
          return res.status(400).json({ success: false, error: error.message });
        }
        if (error?.code === 'PHASE_ORDER') {
          return res
            .status(400)
            .json({ success: false, error: error.message, code: 'PHASE_ORDER' });
        }
        logger.error('POST /api/planning/tasks/batch error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── POST /api/planning/tasks/associate-affaire/duplicates ───
  // Détecte, avant l’association, les tâches qui ont déjà le même jour,
  // le même type et la même affaire ou opération qu’une tâche planifiée.
  app.post(
    '/api/planning/tasks/associate-affaire/duplicates',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const rawTaskIds = req.body?.taskIds;
        const affaireNumRaw = req.body?.affaire_num;
        const operationIdRaw = req.body?.operation_id;

        if (!Array.isArray(rawTaskIds) || rawTaskIds.length === 0) {
          return res.status(400).json({ success: false, error: 'taskIds requis' });
        }
        const taskIds = [
          ...new Set(rawTaskIds.map((id) => String(id || '').trim()).filter(Boolean)),
        ];
        if (taskIds.length === 0 || taskIds.length > 200) {
          return res.status(400).json({ success: false, error: 'taskIds invalides' });
        }
        const affaireNum = String(affaireNumRaw || '').trim();
        if (!affaireNum) {
          return res.status(400).json({ success: false, error: "Numéro d'affaire requis" });
        }
        const affaire = db
          .prepare(
            `SELECT id, numero_affaire FROM affaires
             WHERE UPPER(TRIM(numero_affaire)) = UPPER(TRIM(?))`,
          )
          .get(affaireNum);
        if (!affaire) {
          return res.status(404).json({ success: false, error: 'Affaire introuvable' });
        }
        let operationId = null;
        if (operationIdRaw !== undefined && operationIdRaw !== null && operationIdRaw !== '') {
          operationId = Number(operationIdRaw);
          if (!Number.isInteger(operationId) || operationId <= 0) {
            return res.status(400).json({ success: false, error: 'Opération invalide' });
          }
          const operation = db
            .prepare('SELECT id FROM affaire_operations WHERE id = ? AND affaire_id = ?')
            .get(operationId, affaire.id);
          if (!operation) {
            return res
              .status(400)
              .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
          }
        }
        const duplicates = findAssociationDuplicates(taskIds, affaire.numero_affaire, operationId);
        res.json({ success: true, duplicates });
      } catch (error) {
        logger.error('POST /api/planning/tasks/associate-affaire/duplicates error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── POST /api/planning/tasks/associate-affaire ───
  // Associe une affaire (et éventuellement une opération/BL) à une ou
  // plusieurs tâches sans affaire. Ne contrôle pas l'ordre des phases :
  // l'association ne doit pas être bloquée par le planning existant.
  app.post(
    '/api/planning/tasks/associate-affaire',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const rawTaskIds = req.body?.taskIds;
        const affaireNumRaw = req.body?.affaire_num;
        const operationIdRaw = req.body?.operation_id;
        const locationAddressRaw = req.body?.location_address;

        if (!Array.isArray(rawTaskIds) || rawTaskIds.length === 0) {
          return res.status(400).json({ success: false, error: 'taskIds requis' });
        }
        const taskIds = [
          ...new Set(rawTaskIds.map((id) => String(id || '').trim()).filter(Boolean)),
        ];
        if (taskIds.length === 0 || taskIds.length > 200) {
          return res.status(400).json({ success: false, error: 'taskIds invalides' });
        }
        const affaireNum = String(affaireNumRaw || '').trim();
        if (!affaireNum) {
          return res.status(400).json({ success: false, error: "Numéro d'affaire requis" });
        }
        const affaire = db
          .prepare(
            `SELECT id, numero_affaire, client FROM affaires
             WHERE UPPER(TRIM(numero_affaire)) = UPPER(TRIM(?))`,
          )
          .get(affaireNum);
        if (!affaire) {
          return res.status(404).json({ success: false, error: 'Affaire introuvable' });
        }

        let operationId = null;
        if (operationIdRaw !== undefined && operationIdRaw !== null && operationIdRaw !== '') {
          operationId = Number(operationIdRaw);
          if (!Number.isInteger(operationId) || operationId <= 0) {
            return res.status(400).json({ success: false, error: 'Opération invalide' });
          }
          const operation = db
            .prepare('SELECT id FROM affaire_operations WHERE id = ? AND affaire_id = ?')
            .get(operationId, affaire.id);
          if (!operation) {
            return res
              .status(400)
              .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
          }
        }

        let locationOverride = null;
        if (locationAddressRaw !== undefined && locationAddressRaw !== null) {
          if (typeof locationAddressRaw !== 'string') {
            return res.status(400).json({ success: false, error: 'Lieu invalide' });
          }
          const trimmedLocation = locationAddressRaw.trim();
          if (trimmedLocation) locationOverride = trimmedLocation;
        }

        const duplicateActionRaw = req.body?.duplicate_action;
        let duplicateAction = null;
        if (
          duplicateActionRaw !== undefined &&
          duplicateActionRaw !== null &&
          duplicateActionRaw !== ''
        ) {
          if (
            typeof duplicateActionRaw !== 'string' ||
            !ASSOCIATION_DUPLICATE_ACTIONS.has(duplicateActionRaw)
          ) {
            return res.status(400).json({ success: false, error: 'Action de doublon invalide' });
          }
          duplicateAction = duplicateActionRaw;
        }
        const duplicates = findAssociationDuplicates(taskIds, affaire.numero_affaire, operationId);
        if (duplicates.length > 0 && !duplicateAction) {
          return res.status(409).json({
            success: false,
            error: 'Doublons détectés. Choisissez de les ignorer ou de les fusionner.',
            duplicates,
          });
        }
        const duplicateByTaskId = new Map(
          duplicates.map((duplicate) => [String(duplicate.task_id), duplicate]),
        );

        const selectTask = db.prepare(
          `SELECT id, affaire_num, location_address, location_lat, location_lng,
                  client_name, notes, person_id, title
           FROM task_assignments
           WHERE id = ? AND deleted_at IS NULL`,
        );
        const mergeSelectedIntoExisting = db.prepare(
          `UPDATE task_assignments
              SET notes = CASE WHEN COALESCE(TRIM(notes), '') = '' THEN ? ELSE notes END,
                  person_id = COALESCE(person_id, ?),
                  location_address = ?,
                  location_lat = ?,
                  location_lng = ?,
                  modified_by = ?,
                  modified_at = datetime('now')
            WHERE id = ? AND deleted_at IS NULL`,
        );
        const softDeleteTask = db.prepare(
          `UPDATE task_assignments
              SET deleted_at = datetime('now'), modified_by = ?, modified_at = datetime('now')
            WHERE id = ? AND deleted_at IS NULL`,
        );
        const defaultLocation =
          resolveDefaultTaskLocation({
            db,
            affaireNum: affaire.numero_affaire,
            operationId,
          }) || null;
        const updateTask = db.prepare(
          `UPDATE task_assignments
              SET affaire_num = ?,
                  operation_id = ?,
                  location_address = ?,
                  location_lat = ?,
                  location_lng = ?,
                  client_name = ?,
                  modified_by = ?,
                  modified_at = datetime('now')
            WHERE id = ? AND deleted_at IS NULL`,
        );

        const updatedIds = [];
        const skipped = [];
        const merged = [];
        const updateMany = db.transaction((ids) => {
          for (const id of ids) {
            const task = selectTask.get(id);
            if (!task) {
              skipped.push({ id, reason: 'not_found' });
              continue;
            }
            const existingAffaire = String(task.affaire_num || '').trim();
            if (existingAffaire) {
              skipped.push({
                id,
                reason: 'already_linked',
                affaire_num: existingAffaire,
              });
              continue;
            }
            const duplicate = duplicateByTaskId.get(String(id));
            if (duplicate) {
              if (duplicateAction === 'ignore') {
                skipped.push({
                  id,
                  reason: 'duplicate_ignored',
                  duplicate_of: duplicate.existing_task.id,
                  duplicate_title: duplicate.existing_task.title || '',
                });
                continue;
              }
              const existingTask = selectTask.get(duplicate.existing_task.id);
              if (existingTask) {
                const selectedLocation =
                  typeof task.location_address === 'string' ? task.location_address.trim() : '';
                const existingLocation =
                  typeof existingTask.location_address === 'string'
                    ? existingTask.location_address.trim()
                    : '';
                const fillLocation = !existingLocation && selectedLocation;
                mergeSelectedIntoExisting.run(
                  typeof task.notes === 'string' && task.notes.trim() ? task.notes : null,
                  task.person_id || null,
                  fillLocation ? selectedLocation : existingTask.location_address || null,
                  fillLocation ? (task.location_lat ?? null) : (existingTask.location_lat ?? null),
                  fillLocation ? (task.location_lng ?? null) : (existingTask.location_lng ?? null),
                  req.user.id,
                  existingTask.id,
                );
                moveTaskAssignments(db, id, existingTask.id, [
                  existingTask.person_id,
                  task.person_id,
                ]);
                softDeleteTask.run(req.user.id, id);
                merged.push({
                  id,
                  title: task.title || '',
                  target_id: existingTask.id,
                  target_title: existingTask.title || '',
                });
                continue;
              }
            }
            const existingLocation =
              typeof task.location_address === 'string' ? task.location_address.trim() : '';
            const locationAddress = locationOverride || existingLocation || defaultLocation;
            const nextLocation = typeof locationAddress === 'string' ? locationAddress.trim() : '';
            const locationChanged = nextLocation !== existingLocation;
            const nextLocationLat = locationChanged ? null : (task.location_lat ?? null);
            const nextLocationLng = locationChanged ? null : (task.location_lng ?? null);
            const clientName =
              (typeof task.client_name === 'string' && task.client_name.trim()) ||
              affaire.client ||
              null;
            updateTask.run(
              affaire.numero_affaire,
              operationId,
              locationAddress,
              nextLocationLat,
              nextLocationLng,
              clientName,
              req.user.id,
              id,
            );
            updatedIds.push(id);
          }
        });
        updateMany(taskIds);
        personnelPlanningCache.clear();

        res.json({
          success: true,
          updated: updatedIds.length,
          skipped,
          merged,
          affaire_num: affaire.numero_affaire,
        });
      } catch (error) {
        logger.error('POST /api/planning/tasks/associate-affaire error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── DELETE /api/planning/tasks/by-source/:sourceId ───
  // Supprimer toutes les tâches liées à un événement source
  app.delete(
    '/api/planning/tasks/by-source/:sourceId',
    authenticateToken,
    requireNotReadOnly,
    (req, res) => {
      try {
        const result = db
          .prepare(
            "UPDATE task_assignments SET deleted_at = datetime('now') WHERE source_type IN ('google_event', 'ical_event', 'affaire') AND source_id = ? AND deleted_at IS NULL",
          )
          .run(req.params.sourceId);
        res.json({ success: true, deleted: result.changes });
      } catch (error) {
        logger.error('DELETE /api/planning/tasks/by-source error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── PUT /api/planning/tasks/:id ───
  app.put(
    '/api/planning/tasks/:id',
    authenticateToken,
    requireNotReadOnly,
    validate(taskUpdateSchema),
    (req, res) => {
      try {
        let existing = db
          .prepare('SELECT * FROM task_assignments WHERE id = ? AND deleted_at IS NULL')
          .get(req.params.id);
        let targetId = req.params.id;
        let rolledOverFrom = null;

        // Cas rollover minuit : la tâche a été soft-deleted par le cron avec le
        // suffixe " [reportée]" et une copie active a été créée à J+1.
        // Si le frontend garde le modal ouvert et sauve après minuit, il envoie
        // l'ancien id. On redirige transparentement vers le successeur actif.
        if (!existing) {
          const softDeleted = db
            .prepare('SELECT * FROM task_assignments WHERE id = ?')
            .get(req.params.id);
          if (
            softDeleted &&
            softDeleted.deleted_at &&
            (softDeleted.notes || '').includes('[reportée]')
          ) {
            const successor = db
              .prepare(
                `SELECT * FROM task_assignments
                 WHERE date > ?
                   AND section = ?
                   AND title = ?
                   AND COALESCE(person_id, -1) = COALESCE(?, -1)
                   AND COALESCE(source_id, '') = COALESCE(?, '')
                   AND COALESCE(affaire_num, '') = COALESCE(?, '')
                   AND deleted_at IS NULL
                 ORDER BY date ASC, created_at ASC LIMIT 1`,
              )
              .get(
                softDeleted.date,
                softDeleted.section,
                softDeleted.title,
                softDeleted.person_id,
                softDeleted.source_id,
                softDeleted.affaire_num,
              );
            if (successor) {
              existing = successor;
              targetId = successor.id;
              rolledOverFrom = req.params.id;
              // Si le client renvoie l'ancienne date (cache pré-rollover),
              // on la remplace par celle du successeur pour ne pas casser le report.
              if (req.body && req.body.date && req.body.date <= softDeleted.date) {
                req.body.date = successor.date;
              }
            }
          }
        }

        if (!existing) return res.status(404).json({ success: false, error: 'Tâche non trouvée' });

        const {
          display_event_id,
          person_id,
          date,
          period,
          time,
          end_time,
          section,
          title,
          notes,
          source_type,
          source_id,
          google_event_title,
          affaire_num,
          operation_id,
          status,
          reservation_id,
          location_address,
          location_lat,
          location_lng,
          all_day,
          client_name,
        } = req.body;

        const normalizedPeriod = normalizeTaskPeriodPatch({ period, time, end_time, all_day });
        const effectivePeriod = normalizedPeriod.period;
        const effectiveTime = normalizedPeriod.time;
        const effectiveEndTime = normalizedPeriod.end_time;
        const effectiveAllDay = normalizedPeriod.all_day;

        if (date && !isValidDate(date)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format date invalide (attendu YYYY-MM-DD)' });
        }
        const nextAffaireNum = affaire_num !== undefined ? affaire_num : existing.affaire_num;
        const nextOperationId = operation_id !== undefined ? operation_id : existing.operation_id;
        if (nextOperationId != null) {
          const operation = db
            .prepare(
              `SELECT o.id FROM affaire_operations o
             JOIN affaires a ON a.id = o.affaire_id
             WHERE o.id = ? AND a.numero_affaire = ?`,
            )
            .get(nextOperationId, nextAffaireNum);
          if (!operation) {
            return res
              .status(400)
              .json({ success: false, error: "L'opération ne correspond pas à l'affaire" });
          }
        }
        if (effectiveTime && !isValidTime(effectiveTime)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format heure invalide (attendu HH:mm)' });
        }
        if (effectiveEndTime && !isValidTime(effectiveEndTime)) {
          return res
            .status(400)
            .json({ success: false, error: 'Format end_time invalide (attendu HH:mm)' });
        }

        const relationChanged =
          (affaire_num !== undefined && affaire_num !== existing.affaire_num) ||
          (operation_id !== undefined && operation_id !== existing.operation_id);
        const effectiveLocationAddress =
          location_address !== undefined
            ? location_address
            : relationChanged && !existing.location_address
              ? resolveDefaultTaskLocation({
                  db,
                  affaireNum: nextAffaireNum,
                  operationId: nextOperationId,
                }) || null
              : existing.location_address;
        // Le lieu est commun à toutes les tâches d'une affaire. Une nouvelle
        // adresse sans coordonnées annule les anciennes coordonnées.
        const locationChanged =
          location_address !== undefined &&
          (location_address || '').trim() !== (existing.location_address || '').trim();
        const coordinatesDropped =
          locationChanged && location_lat === undefined && location_lng === undefined;
        const effectiveLocationLat = coordinatesDropped
          ? null
          : location_lat !== undefined
            ? location_lat
            : existing.location_lat;
        const effectiveLocationLng = coordinatesDropped
          ? null
          : location_lng !== undefined
            ? location_lng
            : existing.location_lng;

        // Trace de validation : qui a coche la tache, et quand.
        const nextStatus = status || existing.status;
        const becomingDone = nextStatus === 'done' && existing.status !== 'done';
        const leavingDone = nextStatus !== 'done';
        const completedBy = becomingDone ? req.user.id : leavingDone ? null : existing.completed_by;
        const completedAt = becomingDone
          ? db.prepare("SELECT datetime('now') AS now").get().now
          : leavingDone
            ? null
            : existing.completed_at;

        // Ordre des phases : on controle les valeurs que la tache va prendre.
        const phaseOrderError = checkTaskPhaseOrder(db, {
          taskId: targetId,
          affaireNum: nextAffaireNum,
          section: section || existing.section,
          title: title !== undefined ? title : existing.title,
          date: date || existing.date,
          time: effectiveTime !== undefined ? effectiveTime : existing.time,
          period: effectivePeriod !== undefined ? effectivePeriod : existing.period,
          status: nextStatus,
        });
        if (phaseOrderError) {
          return res
            .status(400)
            .json({ success: false, error: phaseOrderError, code: 'PHASE_ORDER' });
        }

        const stmt = db.prepare(`
      UPDATE task_assignments
      SET display_event_id = ?, person_id = ?, date = ?, period = ?, time = ?, end_time = ?, section = ?, title = ?, notes = ?, source_type = ?, source_id = ?, google_event_title = ?, affaire_num = ?, operation_id = ?, status = ?, reservation_id = ?, location_address = ?, location_lat = ?, location_lng = ?, all_day = ?, client_name = ?, modified_by = ?, modified_at = datetime('now'), completed_by = ?, completed_at = ?
      WHERE id = ?
    `);

        db.transaction(() => {
          stmt.run(
            display_event_id !== undefined ? display_event_id : existing.display_event_id,
            person_id !== undefined ? person_id : existing.person_id,
            date || existing.date,
            effectivePeriod !== undefined ? effectivePeriod : existing.period,
            effectiveTime !== undefined ? effectiveTime : existing.time,
            effectiveEndTime !== undefined ? effectiveEndTime : existing.end_time,
            section || existing.section,
            title !== undefined ? title : existing.title,
            notes !== undefined ? notes : existing.notes,
            source_type || existing.source_type,
            source_id !== undefined ? source_id : existing.source_id,
            google_event_title !== undefined ? google_event_title : existing.google_event_title,
            affaire_num !== undefined ? affaire_num : existing.affaire_num,
            operation_id !== undefined ? operation_id : existing.operation_id,
            status || existing.status,
            reservation_id !== undefined ? reservation_id : existing.reservation_id,
            effectiveLocationAddress,
            effectiveLocationLat,
            effectiveLocationLng,
            effectiveAllDay !== undefined ? (effectiveAllDay ? 1 : 0) : existing.all_day,
            client_name !== undefined ? client_name : existing.client_name,
            req.user.id,
            completedBy,
            completedAt,
            targetId,
          );

          // Propage le lieu aux autres tâches de la même affaire
          // (préparation, chargement, départ, livraison…). La tâche éditée
          // reçoit déjà ces valeurs : elle est réécrite à l'identique.
          // Une tâche déplacée vers une autre affaire ne réécrit pas le lieu
          // des tâches de cette affaire.
          const affaireChanged = affaire_num !== undefined && affaire_num !== existing.affaire_num;
          if (locationChanged && nextAffaireNum && !affaireChanged) {
            syncAffaireTasks(db, {
              affaireNum: nextAffaireNum,
              userId: req.user.id,
              location: effectiveLocationAddress,
              locationLat: effectiveLocationLat,
              locationLng: effectiveLocationLng,
            });
          }

          if (person_id !== undefined) {
            syncTaskAssignment(db, targetId, existing.person_id, person_id);
          }
        })();
        personnelPlanningCache.clear();

        // Retourner avec les JOINs
        const updated = db
          .prepare(
            `
      SELECT ta.*, 
             dde.affaire_id AS event_affaire_id,
             dde.type AS event_type,
             p.first_name AS person_first_name,
             p.last_name AS person_last_name
      FROM task_assignments ta
      LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
      LEFT JOIN persons p ON ta.person_id = p.id
      WHERE ta.id = ?
    `,
          )
          .get(targetId);

        // Synchroniser le statut vers le suivi du personnel
        const newStatus = status || existing.status;
        if (newStatus === 'done' || newStatus === 'pending') {
          // `completed` est NOT NULL dans le schéma : 0 = non terminée.
          const completedValue = newStatus === 'done' ? 1 : 0;
          db.prepare('UPDATE tracking_entries SET completed = ? WHERE task_assignment_id = ?').run(
            completedValue,
            targetId,
          );
        }

        if (rolledOverFrom) {
          updated.rolled_over_from = rolledOverFrom;
        }
        res.json(updated);
      } catch (error) {
        if (error?.code === 'PLANNING_V2_VALIDATION') {
          return res.status(400).json({ success: false, error: error.message });
        }
        logger.error('PUT /api/planning/tasks/:id error:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur interne' });
      }
    },
  );

  // ─── POST /api/planning/tasks/:id/merge ─── (fusionner deux tâches)
  app.post('/api/planning/tasks/:id/merge', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const { targetId } = req.body;
      if (!targetId) return res.status(400).json({ success: false, error: 'targetId requis' });
      if (String(targetId) === String(req.params.id)) {
        return res
          .status(400)
          .json({ success: false, error: 'Impossible de fusionner une tâche avec elle-même' });
      }

      const source = db
        .prepare('SELECT * FROM task_assignments WHERE id = ? AND deleted_at IS NULL')
        .get(req.params.id);
      if (!source)
        return res.status(404).json({ success: false, error: 'Tâche source non trouvée' });

      const target = db
        .prepare('SELECT * FROM task_assignments WHERE id = ? AND deleted_at IS NULL')
        .get(targetId);
      if (!target)
        return res.status(404).json({ success: false, error: 'Tâche cible non trouvée' });

      // Compléter la source avec les champs de la cible s'ils sont vides
      const updates = {};
      if (!source.notes && target.notes) updates.notes = target.notes;
      if (!source.person_id && target.person_id) updates.person_id = target.person_id;
      if (!source.affaire_num && target.affaire_num) updates.affaire_num = target.affaire_num;
      if (!source.location_address && target.location_address)
        updates.location_address = target.location_address;

      const mergeStmt = db.transaction(() => {
        if (Object.keys(updates).length > 0) {
          const sets = Object.keys(updates)
            .map((k) => `${k} = @${k}`)
            .join(', ');
          db.prepare(
            `UPDATE task_assignments SET ${sets}, modified_by = @modifiedBy, modified_at = datetime('now') WHERE id = @id`,
          ).run({ ...updates, modifiedBy: req.user.id, id: source.id });
        }
        // Transférer les affectations multi-personnel de la tâche supprimée vers la tâche conservée.
        moveTaskAssignments(db, target.id, source.id, [
          source.person_id,
          target.person_id,
          updates.person_id,
        ]);
        // Soft-delete la cible
        db.prepare(
          "UPDATE task_assignments SET deleted_at = datetime('now'), modified_by = ?, modified_at = datetime('now') WHERE id = ?",
        ).run(req.user.id, target.id);
      });
      mergeStmt();

      const updated = db.prepare('SELECT * FROM task_assignments WHERE id = ?').get(source.id);
      res.json({ success: true, task: updated });
    } catch (error) {
      logger.error('POST /api/planning/tasks/:id/merge error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });

  // ─── DELETE /api/planning/tasks/:id ─── (soft delete)
  app.delete('/api/planning/tasks/:id', authenticateToken, requireNotReadOnly, (req, res) => {
    try {
      const existing = db
        .prepare('SELECT * FROM task_assignments WHERE id = ? AND deleted_at IS NULL')
        .get(req.params.id);
      if (!existing) return res.status(404).json({ success: false, error: 'Tâche non trouvée' });

      db.prepare(
        "UPDATE task_assignments SET deleted_at = datetime('now'), modified_by = ?, modified_at = datetime('now') WHERE id = ?",
      ).run(req.user.id, req.params.id);
      res.json({ success: true, message: 'Tâche supprimée' });
    } catch (error) {
      logger.error('DELETE /api/planning/tasks/:id error:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur interne' });
    }
  });
}
