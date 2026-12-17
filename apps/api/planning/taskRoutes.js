// ═══════════════════════════════════════════════════════════════
// Module Planning — Routes Tasks + Export PDF
// Extrait de planningRoutes.js — Sprint 2
// ═══════════════════════════════════════════════════════════════

import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

import { personnelPlanningCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { validate } from '../schemas/imports.js';
import { taskBatchSchema, taskCreateSchema, taskUpdateSchema } from '../schemas/planning.js';
import { syncAffaireTasks } from '../services/planning/affaireTaskSync.js';
import { moveTaskAssignments, syncTaskAssignment } from '../services/planning/taskAssignments.js';
import { getTaskLocation, resolveDefaultTaskLocation } from '../services/planning/taskLocations.js';
import {
  buildDailyPdfGroups,
  getPdfWorkflowRank,
  pdfTimeSortKey,
  sortWeeklyAffaireRows,
} from '../services/planning/taskPdfLayout.js';
import { checkTaskPhaseOrder } from '../services/planning/taskPhaseOrder.js';
import { TASK_RESERVATION_DATE_MATCH_SQL } from '../services/planning/taskReservationVehicles.js';
import { normalizeTaskPeriodPatch } from '../services/planning/tasks.js';
import { safeContentDispositionName } from '../utils/safeFilename.js';

// Validation dates/heures (copie locale depuis planningRoutes.js)
const DATE_RE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function isValidDate(str) {
  return typeof str === 'string' && DATE_RE.test(str);
}
function isValidTime(str) {
  return typeof str === 'string' && TIME_RE.test(str);
}

/**
 * Construit l'URL absolue de la vue mobile "Tâches du jour" pour une date.
 * Le hash router mobile gère la query string : `#/mobile/tasks?date=YYYY-MM-DD`.
 * La vue MobileTasks ne permet que de cocher/décocher le statut (effectué).
 */
function buildTasksDayUrl(date) {
  const root = (process.env.API_BASE_URL || 'http://localhost:4173').replace(/\/+$/, '');
  return `${root}/#/mobile/tasks?date=${encodeURIComponent(date)}`;
}

/**
 * Pré-génère le buffer PNG du QR code pour une date donnée.
 * Retourne null en cas d'échec (le PDF est rendu sans QR).
 */
async function generateTasksDayQrBuffer(date) {
  try {
    return await QRCode.toBuffer(buildTasksDayUrl(date), {
      errorCorrectionLevel: 'M',
      type: 'png',
      margin: 1,
      width: 256,
      color: { dark: '#000000', light: '#ffffff' },
    });
  } catch (e) {
    logger.warn(`[tasks-pdf] QR generation failed: ${e?.message || e}`);
    return null;
  }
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

  // ═══════════════════════════════════════════════
  // EXPORT PDF — Fiche journalière complète
  // ═══════════════════════════════════════════════

  const handleExportPdf = async (req, res) => {
    try {
      const { date, dateFrom, dateTo, orientation, taskIds, eventIds } = req.query;
      const startDate = dateFrom || date;
      const endDate = dateTo || date;
      const hasExplicitTaskIds = Array.isArray(req.body?.taskIds);
      const gcalEvents = req.body?.gcalEvents || [];

      const parseCsvIds = (value) =>
        String(value || '')
          .split(',')
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0);
      const parseArrayIds = (value) =>
        Array.isArray(value)
          ? value.filter((n) => {
              // Garder les nombres positifs
              if (typeof n === 'number') {
                return Number.isFinite(n) && n > 0;
              }
              // Garder les strings non-vides (UUIDs, codes, etc.)
              if (typeof n === 'string') {
                return n.trim().length > 0;
              }
              return false;
            })
          : [];

      const selectedTaskIds = parseArrayIds(req.body?.taskIds);
      if (!hasExplicitTaskIds && selectedTaskIds.length === 0) {
        selectedTaskIds.push(...parseCsvIds(taskIds));
      }

      const selectedEventIds = parseArrayIds(req.body?.eventIds);
      if (selectedEventIds.length === 0) selectedEventIds.push(...parseCsvIds(eventIds));

      if (!startDate || !endDate) {
        return res.status(400).json({ success: false, error: 'La date ou la plage est requise' });
      }

      // ── 1) Charger les tâches ──
      let tasks = db
        .prepare(
          `
      SELECT ta.*, 
             dde.affaire_id AS event_affaire_id,
             dde.type AS event_type,
             dde.category AS event_category,
             dde.client AS event_client,
             dde.location AS event_location,
             dde.status AS event_status,
             EXISTS(
               SELECT 1
               FROM task_assignments prev
               WHERE prev.deleted_at IS NOT NULL
                 AND prev.date < ta.date
                 AND COALESCE(prev.section, '') = COALESCE(ta.section, '')
                 AND COALESCE(prev.title, '') = COALESCE(ta.title, '')
                 AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                 AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                 AND (
                   lower(prev.notes) LIKE '%[reportée]%'
                   OR lower(prev.notes) LIKE '%[reportée %'
                   OR lower(prev.notes) LIKE '%[reportee]%'
                   OR lower(prev.notes) LIKE '%[reportee %'
                 )
             ) AS is_rolled,
             (
               SELECT MAX(prev.date)
               FROM task_assignments prev
               WHERE prev.deleted_at IS NOT NULL
                 AND prev.date < ta.date
                 AND COALESCE(prev.section, '') = COALESCE(ta.section, '')
                 AND COALESCE(prev.title, '') = COALESCE(ta.title, '')
                 AND COALESCE(prev.affaire_num, '') = COALESCE(ta.affaire_num, '')
                 AND COALESCE(prev.person_id, -1) = COALESCE(ta.person_id, -1)
                 AND (
                   lower(prev.notes) LIKE '%[reportée]%'
                   OR lower(prev.notes) LIKE '%[reportée %'
                   OR lower(prev.notes) LIKE '%[reportee]%'
                   OR lower(prev.notes) LIKE '%[reportee %'
                 )
             ) AS rolled_from_date,
             p.first_name AS person_first_name,
             p.last_name AS person_last_name
      FROM task_assignments ta
      LEFT JOIN dynamic_display_events dde ON ta.display_event_id = dde.id
      LEFT JOIN persons p ON ta.person_id = p.id
      WHERE ta.date >= ? AND ta.date <= ? AND ta.deleted_at IS NULL
      ORDER BY ta.section ASC, ta.date ASC, ta.period ASC, ta.time ASC
    `,
        )
        .all(startDate, endDate);

      // Exclure les tâches terminées du PDF (ne pas exclure selon le statut du display event lié)
      tasks = tasks.filter((t) => t.status !== 'done');

      if (hasExplicitTaskIds || selectedTaskIds.length > 0) {
        const idSet = new Set(selectedTaskIds);
        tasks = tasks.filter((t) => idSet.has(t.id));
      }

      // Affaires exclues de l'export PDF (seules les tâches sont pertinentes)
      const affaires = [];

      // ── 3) Charger les événements d'affichage (exclure les terminés) ──
      let displayEvts = [];
      if (selectedEventIds.length > 0) {
        const ids = selectedEventIds.filter((n) => !isNaN(n));
        if (ids.length > 0) {
          const placeholders = ids.map(() => '?').join(',');
          displayEvts = db
            .prepare(`SELECT * FROM dynamic_display_events WHERE id IN (${placeholders})`)
            .all(...ids);
          displayEvts = displayEvts.filter((ev) => ev.status !== 'done');
        }
      }

      // ── Index affaires par numéro (pour enrichir les titres de tâches) ──
      const affaireByNum = new Map();
      affaires.forEach((a) => {
        if (a.numero_affaire) affaireByNum.set(a.numero_affaire.toUpperCase(), a);
      });
      // Inclure les affaires actives sur la période pour enrichir les titres.
      const allDateAffaires = db
        .prepare(
          `
      SELECT * FROM affaires
      WHERE date_debut <= ? AND (date_fin IS NULL OR date_fin = '' OR date_fin >= ?)
    `,
        )
        .all(endDate, startDate);
      allDateAffaires.forEach((a) => {
        if (a.numero_affaire && !affaireByNum.has(a.numero_affaire.toUpperCase())) {
          affaireByNum.set(a.numero_affaire.toUpperCase(), a);
        }
      });

      // ── Charger les multi-affectations (planning_assignments) ──
      const allAssignments = db
        .prepare(
          `
      SELECT pa.entity_type, pa.entity_id, pa.person_id,
             p.first_name, p.last_name
      FROM planning_assignments pa
      LEFT JOIN persons p ON pa.person_id = p.id
    `,
        )
        .all();
      const assignmentsByEntity = new Map();
      allAssignments.forEach((a) => {
        const key = `${a.entity_type}:${a.entity_id}`;
        if (!assignmentsByEntity.has(key)) assignmentsByEntity.set(key, []);
        assignmentsByEntity.get(key).push(a);
      });

      // ── Helper: Nettoyer les caractères non supportés par Helvetica (emojis, symboles) ──
      const stripEmoji = (str) => {
        if (!str) return '';
        return (
          str
            /* eslint-disable no-misleading-character-class */
            .replace(
              /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu,
              '',
            )
            /* eslint-enable no-misleading-character-class */
            .replace(/[\u2700-\u27BF]/g, '')
            .replace(/[\u2190-\u21FF]/g, '->') // flèches
            .replace(/\u2014|\u2013/g, '-') // tirets longs
            .replace(/\u2018|\u2019/g, "'") // apostrophes courbes
            .replace(/\u201C|\u201D/g, '"') // guillemets courbes
            .replace(/\u2026/g, '...') // ellipse
            .replace(/\u00A0/g, ' ') // espace insécable
            .replace(/\s{2,}/g, ' ')
            .trim()
        );
      };

      // ── Sections & couleurs (ordre du workflow) ──
      const SECTIONS = {
        prep_locations: { label: 'Préparations Locations' },
        prep_prestations: { label: 'Préparations Prestations' },
        prep_ventes: { label: 'Préparations Ventes' },
        prep_installations: { label: 'Préparations Installations' },
        prep_tournees: { label: 'Préparations Tournées' },
        chargement: { label: 'Chargement' },
        depart: { label: 'Départ' },
        courses: { label: 'Courses' },
        retrait_client: { label: 'Retrait Client' },
        retour_client: { label: 'Retour Client' },
        installation: { label: 'Installation' },
        montage: { label: 'Montage' },
        demontage: { label: 'Démontage' },
        depot: { label: 'Dépôt' },
        evenements: { label: 'Autres Événements' },
        taches_prioritaires: { label: 'Tâches Prioritaires' },
        taches_secondaires: { label: 'Tâches Secondaires' },
        rdv: { label: 'RDV du jour' },
        manual: { label: 'Autres' },
      };

      // Libellés courts pour les badges de type dans les blocs d'affaire.
      const SECTION_BADGE_LABELS = {
        prep_locations: 'Prép. Locations',
        prep_prestations: 'Prép. Prestations',
        prep_ventes: 'Prép. Ventes',
        prep_installations: 'Prép. Installations',
        prep_tournees: 'Prép. Tournées',
        taches_prioritaires: 'Prioritaire',
        taches_secondaires: 'Secondaire',
        evenements: 'Événement',
        manual: 'Autre',
      };

      // Aliases de section (identiques au frontend)
      const SECTION_ALIASES = {
        enlevement: 'courses',
        retour: 'courses',
        recuperation: 'courses',
        retrait_client: 'courses',
        retour_client: 'courses',
      };
      const normalizeSection = (sec) => SECTION_ALIASES[sec] || sec;

      // Couleurs et labels des types de course
      const COURSE_TYPE_INFO = {
        livraison: { label: 'Livraison', color: '#10b981' },
        enlevement: { label: 'Enlevement', color: '#f59e0b' },
        retour: { label: 'Retour', color: '#8b5cf6' },
        recuperation: { label: 'Recuperation', color: '#ef4444' },
        retrait_client: { label: 'Retrait Client', color: '#f59e0b' },
        retour_client: { label: 'Retour Client', color: '#8b5cf6' },
      };

      const SECTION_COLORS = {
        rdv: [5, 150, 105],
        evenements: [100, 116, 139],
        prep_locations: [245, 158, 11],
        prep_prestations: [59, 130, 246],
        prep_ventes: [16, 185, 129],
        prep_installations: [139, 92, 246],
        prep_tournees: [236, 72, 153],
        chargement: [245, 158, 11],
        depart: [59, 130, 246],
        installation: [16, 185, 129],
        montage: [8, 145, 178],
        demontage: [220, 38, 38],
        depot: [99, 102, 241],
        taches_prioritaires: [239, 68, 68],
        taches_secondaires: [245, 158, 11],
        courses: [139, 92, 246],
        retrait_client: [245, 158, 11],
        retour_client: [139, 92, 246],
        manual: [100, 116, 139],
      };

      const AFFAIRE_TYPE_MAP = {
        Prestation: 'prep_prestations',
        Location: 'prep_locations',
        Vente: 'prep_ventes',
        Installation: 'prep_installations',
        Tournée: 'prep_tournees',
      };

      const EVENT_TYPE_MAP = {
        preparation: 'prep_locations',
        livraison: 'taches_prioritaires',
        enlevement: 'taches_prioritaires',
        depart: 'taches_prioritaires',
        retour: 'taches_secondaires',
        recuperation: 'taches_secondaires',
        montage: 'montage',
        demontage: 'demontage',
      };

      const EVENT_TYPE_LABELS = {
        preparation: 'Préparation',
        enlevement: 'Enlèvement',
        livraison: 'Livraison',
        depart: 'Départ',
        retour: 'Retour',
        recuperation: 'Récupération',
        montage: 'Montage',
        demontage: 'Démontage',
      };

      const drawCheckbox = (x, y, checked = false, size = 10) => {
        doc.save();
        doc.rect(x, y, size, size).strokeColor('#333333').lineWidth(0.8).stroke();
        if (checked) {
          // Coche à l'intérieur
          doc
            .moveTo(x + 2, y + size / 2)
            .lineTo(x + size / 2 - 0.5, y + size - 2.5)
            .lineTo(x + size - 1.5, y + 2)
            .strokeColor('#333333')
            .lineWidth(1.2)
            .stroke();
        }
        doc.restore();
      };

      // ── Sections qui sont "affaire only" (le label est redondant dans le titre des tâches) ──
      const AFFAIRE_ONLY_SECTIONS = new Set([
        'prep_locations',
        'prep_prestations',
        'prep_ventes',
        'prep_installations',
        'chargement',
        'depart',
        'enlevement',
        'retour',
        'recuperation',
        'installation',
        'montage',
        'demontage',
      ]);

      // Nettoyer le titre d'une tâche pour le PDF (supprimer doublons avec section/affaire)
      const cleanTaskTitle = (task, sectionKey) => {
        // Priorité : titre édité par l'utilisateur > titre Google
        let title = stripEmoji(task.title || '-');
        const googleTitle = task.google_event_title || '';
        // Extraire le N° d'affaire depuis le champ OU depuis le titre/google_event_title
        const affNum =
          task.affaire_num ||
          ((task.title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
            .toUpperCase()
            .replace(/\s+/g, '') ||
          ((task.google_event_title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
            .toUpperCase()
            .replace(/\s+/g, '') ||
          '';

        // 1. Retirer le suffixe " - eventSummary" (tâches Google: "Label - Summary")
        if (googleTitle) {
          const dashIdx = title.indexOf(' - ');
          if (dashIdx >= 0) {
            const suffix = title.slice(dashIdx + 3).trim();
            if (suffix.toLowerCase() === stripEmoji(googleTitle).trim().toLowerCase()) {
              title = title.slice(0, dashIdx).trim();
            }
          }
        }
        // 2. Retirer le label de section (redondant avec le bandeau)
        if (AFFAIRE_ONLY_SECTIONS.has(sectionKey)) {
          title = title
            .replace(
              /^(Preparation|Préparation|Chargement|Depart|Départ|Enlevement|Enlèvement|Retrait Client|Retour Client|Retour|Recuperation|Récupération|Installation|Livraison|Montage|Demontage|Démontage|Dépôt|Depot)\s*[—–\-:]?\s*/i,
              '',
            )
            .trim();
          // Si vide, utiliser le google_event_title ou les notes
          if (!title) {
            title = stripEmoji(googleTitle) || task.notes || '-';
          }
        }
        // Aussi retirer le label de section pour les courses (Livraison, Récupération, etc.)
        title = title
          .replace(
            /^(Livraison|R[eé]cup[eé]ration|Enl[eè]vement|Retrait Client|Retour Client|Retour)\s*[—–\-:]?\s*/i,
            '',
          )
          .trim();
        if (!title) {
          title = stripEmoji(googleTitle) || task.notes || '-';
        }
        // 3. Retirer le N° d'affaire du titre (déjà affiché en badge)
        //    Pattern souple : "AF30875", "AF 30875", "af 30 875", etc.
        const stripAfNum = (text) => {
          if (!text || !affNum) return text;
          const digits = affNum.replace(/^AF/i, '');
          const flexDigits = digits.split('').join('\\s*');
          const pattern = new RegExp('\\bAF\\s*' + flexDigits + '\\b', 'gi');
          return text
            .replace(pattern, '')
            .replace(/\s*[—–-]\s*(?=[—–-]|$)/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        };
        title = stripAfNum(title);
        // 4. Enrichir avec client/titre de l'affaire si titre trop générique
        const linkedAffaire = affNum ? affaireByNum.get(affNum.toUpperCase()) : null;
        // 4. Enrichir avec client/titre de l'affaire SEULEMENT si titre vide/générique
        if (!title || /^(Location|Prestation|Vente|Installation|Livraison)\s*$/i.test(title)) {
          if (linkedAffaire) {
            title = stripEmoji(
              stripAfNum(
                linkedAffaire.client ||
                  linkedAffaire.titre ||
                  linkedAffaire.event_name ||
                  title ||
                  '-',
              ),
            );
          }
        }
        // Auto-majuscule
        if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
        return title || '-';
      };

      // ── Regrouper tous les items par section ──
      const grouped = {};
      Object.keys(SECTIONS).forEach((k) => {
        grouped[k] = [];
      });

      // Tasks (normaliser les sections courses)
      tasks.forEach((t) => {
        const sec = normalizeSection(t.section || 'manual');
        if (!grouped[sec]) grouped[sec] = [];
        grouped[sec].push({ type: 'task', data: t });
      });

      // Affaires → dans leur section opérationnelle + dans RDV si titre contient "rdv"
      affaires.forEach((a) => {
        const sec = AFFAIRE_TYPE_MAP[a.type] || 'manual';
        if (!grouped[sec]) grouped[sec] = [];
        grouped[sec].push({ type: 'affaire', data: a });
        // Dupliquer dans RDV si le titre contient "rdv"
        if (a.titre && /rdv/i.test(a.titre)) {
          grouped.rdv.push({ type: 'affaire', data: a });
        }
      });

      // Display events (exclure les terminés, normaliser sections)
      const linkedEventIds = new Set(
        tasks.filter((t) => t.display_event_id).map((t) => t.display_event_id),
      );
      displayEvts
        .filter((ev) => !linkedEventIds.has(ev.id) && ev.status !== 'done')
        .forEach((ev) => {
          let sec = EVENT_TYPE_MAP[ev.type] || 'manual';
          if (ev.type === 'preparation') {
            if (ev.category === 'prestation') sec = 'prep_prestations';
            else if (ev.category === 'vente') sec = 'prep_ventes';
            else if (ev.category === 'installation') sec = 'prep_installations';
            else sec = 'prep_locations';
          }
          sec = normalizeSection(sec);
          if (!grouped[sec]) grouped[sec] = [];
          grouped[sec].push({ type: 'event', data: ev });
        });

      // Google Calendar events
      (gcalEvents || []).forEach((ev) => {
        grouped.rdv.push({ type: 'gcal', data: ev });
      });

      // Dédupliquer : retirer les tâches dont l'affaire est déjà affichée dans la même section
      const extractAFNum = (str) => {
        const m = (str || '').match(/\bAF\s*\d{4,}/i);
        return m ? m[0].toUpperCase().replace(/\s+/g, '') : '';
      };
      Object.keys(grouped).forEach((sec) => {
        const items = grouped[sec];
        const affaireNums = new Set(
          items
            .filter((i) => i.type === 'affaire')
            .map((i) => (i.data.numero_affaire || '').toUpperCase())
            .filter(Boolean),
        );
        if (affaireNums.size === 0) return;
        grouped[sec] = items.filter((i) => {
          if (i.type !== 'task') return true;
          const t = i.data;
          const taskAffNum =
            (t.affaire_num || '').toUpperCase() ||
            extractAFNum(t.title) ||
            extractAFNum(t.google_event_title);
          return !(taskAffNum && affaireNums.has(taskAffNum));
        });
      });

      // ── Ordre des sections, puis celles que SECTIONS ne connaît pas encore ──
      const sectionOrder = [
        ...Object.keys(SECTIONS),
        ...Object.keys(grouped).filter((sec) => !(sec in SECTIONS)),
      ];

      // ── Groupes du PDF journalier : blocs par affaire, sinon par section ──
      const dailyGroups = buildDailyPdfGroups({
        grouped,
        sectionOrder,
        sections: SECTIONS,
        sectionColors: SECTION_COLORS,
      });

      // Compter le total
      let totalItems = 0;
      Object.values(grouped).forEach((arr) => {
        totalItems += arr.length;
      });

      // ── Date en français ──
      const formatDateFr = (dateValue) =>
        new Date(dateValue + 'T00:00:00').toLocaleDateString('fr-FR', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        });
      const dateFrStart = formatDateFr(startDate);
      const dateFrEnd = formatDateFr(endDate);
      const isDateRange = startDate !== endDate;
      const dateFr = isDateRange ? `du ${dateFrStart} au ${dateFrEnd}` : dateFrStart;
      const pageOrientation = orientation === 'landscape' && isDateRange ? 'landscape' : 'portrait';

      // ── Générer le PDF (tout sur 1 page) ──
      // QR code pré-généré (async) avant d'ouvrir le pipe : permet d'embarquer
      // le PNG directement dans le header sans attente côté stream.
      const qrBuffer = await generateTasksDayQrBuffer(startDate);

      const doc = new PDFDocument({
        size: 'A4',
        layout: pageOrientation,
        margins: { top: 25, bottom: 20, left: 25, right: 25 },
        info: {
          Title: `${isDateRange ? 'Fiche de la semaine' : 'Fiche du jour'} - ${dateFr}`,
          Author: 'eM@g',
          Subject: 'Planification journalière',
        },
      });

      const filename = safeContentDispositionName(
        isDateRange ? `fiche-${startDate}-${endDate}.pdf` : `fiche-${startDate}.pdf`,
        'fiche.pdf',
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      doc.pipe(res);

      const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const leftX = doc.page.margins.left;
      const pageH = doc.page.height - doc.page.margins.top - doc.page.margins.bottom;

      if (isDateRange && pageOrientation === 'landscape') {
        const weeklyDates = Array.from({ length: 5 }, (_, index) => {
          const day = new Date(`${startDate}T00:00:00`);
          day.setDate(day.getDate() + index);
          return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        });
        const columns = weeklyDates.map((day) => ({ day, rows: [] }));
        const columnByDate = new Map(columns.map((column) => [column.day, column]));

        sectionOrder.forEach((sectionKey) => {
          const items = grouped[sectionKey] || [];
          items.forEach((item) => {
            const data = item.data;
            const itemDate =
              item.type === 'gcal'
                ? String(data.start || '').slice(0, 10)
                : String(data.date || '').slice(0, 10);
            const column = columnByDate.get(itemDate);
            if (!column) return;

            const isTask = item.type === 'task';
            const title = stripEmoji(
              isTask
                ? cleanTaskTitle(data, sectionKey)
                : item.type === 'gcal'
                  ? data.summary || 'RDV'
                  : data.comment ||
                    EVENT_TYPE_LABELS[data.type] ||
                    SECTIONS[sectionKey]?.label ||
                    'Événement',
            );
            const affaireNumber = isTask
              ? data.affaire_num || data.affaireNum || ''
              : item.type === 'gcal'
                ? data.affaire || ''
                : data.affaire_id || '';
            const linkedAffaire = affaireNumber
              ? affaireByNum.get(String(affaireNumber).toUpperCase())
              : null;
            const clientName = stripEmoji(
              isTask
                ? data.client_name || data.event_client || linkedAffaire?.client || ''
                : item.type === 'gcal'
                  ? data.location || ''
                  : data.client || '',
            );
            const titleLower = title.toLowerCase();
            const visibleClient =
              clientName &&
              !titleLower.includes(clientName.toLowerCase()) &&
              !clientName.toLowerCase().includes(titleLower)
                ? clientName
                : '';
            const time = isTask
              ? data.time || (data.all_day === 1 ? 'Journée' : data.period) || ''
              : item.type === 'gcal'
                ? String(data.start || '').includes('T')
                  ? String(data.start).slice(11, 16)
                  : 'Journée'
                : data.time || data.period || '';
            column.rows.push({
              title: title || '-',
              clientName: visibleClient,
              sectionLabel: SECTIONS[sectionKey]?.label || 'Tâche',
              time,
              isTask,
              done: isTask && data.status === 'done',
              sectionColor: SECTION_COLORS[sectionKey] || [100, 116, 139],
              // Sert au regroupement des taches d'une meme affaire dans le jour.
              affaireNumber: isTask
                ? String(data.affaire_num || data.affaireNum || '')
                    .trim()
                    .toUpperCase()
                : '',
              workflowRank: isTask ? getPdfWorkflowRank(data.section, data.title) : 999,
              sortTime: isTask ? pdfTimeSortKey(data) : String(time || '99:99'),
            });
          });
        });

        // Regrouper les tâches d'une même affaire dans chaque jour : les lignes
        // du bloc se suivent et une accolade les relie a gauche.
        columns.forEach((column) => {
          const countByAffaire = new Map();
          column.rows.forEach((row) => {
            if (!row.affaireNumber) return;
            countByAffaire.set(row.affaireNumber, (countByAffaire.get(row.affaireNumber) || 0) + 1);
          });
          const multi = new Set(
            [...countByAffaire.entries()].filter(([, count]) => count >= 2).map(([num]) => num),
          );
          if (multi.size === 0) return;

          const out = [];
          const done = new Set();
          column.rows.forEach((row) => {
            const num = row.affaireNumber;
            if (!num || !multi.has(num)) {
              out.push(row);
              return;
            }
            if (done.has(num)) return;
            done.add(num);
            const block = sortWeeklyAffaireRows(
              column.rows.filter((it) => it.affaireNumber === num),
            );
            block.forEach((it, index) => {
              out.push({
                ...it,
                groupAffaire: num,
                groupFirst: index === 0,
                groupLast: index === block.length - 1,
              });
            });
          });
          column.rows = out;
        });

        const getRowLayouts = (scale, innerWidth) =>
          columns.map((column) => {
            const rows = column.rows.map((row) => {
              const titleFontSize = 8.5 * scale;
              const metaFontSize = 6.5 * scale;
              const padding = 5 * scale;
              const textWidth = Math.max(10, innerWidth - (row.isTask ? 9 * scale : 0));
              doc.font('Helvetica').fontSize(titleFontSize);
              const titleHeight = Math.max(
                titleFontSize + 1,
                doc.heightOfString(row.title, { width: textWidth, lineGap: 0 }),
              );
              const meta = [row.sectionLabel, row.time].filter(Boolean).join(' · ');
              doc.font('Helvetica-Bold').fontSize(metaFontSize);
              const metaWidth = doc.widthOfString(meta);
              const fittedMetaFontSize =
                metaWidth > textWidth ? (metaFontSize * textWidth) / metaWidth : metaFontSize;
              let clientFontSize = 0;
              if (row.clientName) {
                const baseClientFontSize = 7.25 * scale;
                doc.font('Helvetica-Oblique').fontSize(baseClientFontSize);
                const clientWidth = doc.widthOfString(row.clientName);
                clientFontSize =
                  clientWidth > textWidth
                    ? (baseClientFontSize * textWidth * 0.97) / clientWidth
                    : baseClientFontSize;
              }
              const clientHeight = row.clientName ? clientFontSize + 2 * scale : 0;
              const metaHeight = meta ? fittedMetaFontSize + 3 * scale : 0;
              return {
                ...row,
                meta,
                titleFontSize,
                titleHeight,
                metaFontSize: fittedMetaFontSize,
                metaHeight,
                clientFontSize,
                clientHeight,
                textWidth,
                padding,
                height: padding * 2 + metaHeight + titleHeight + clientHeight + 2 * scale,
              };
            });
            return { ...column, rows, height: rows.reduce((sum, row) => sum + row.height, 0) };
          });

        const titleY = doc.page.margins.top;
        doc
          .font('Helvetica-Bold')
          .fontSize(16)
          .fillColor('#111111')
          .text('Tâches de la semaine', leftX, titleY, { width: pageW, align: 'center' });
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('#555555')
          .text(dateFr, leftX, titleY + 20, { width: pageW, align: 'center' });

        const tableHeaderY = titleY + 39;
        const columnHeaderHeight = 24;
        const bodyTop = tableHeaderY + columnHeaderHeight;
        const bodyBottom = doc.page.height - doc.page.margins.bottom;
        const bodyHeight = bodyBottom - bodyTop;
        const columnWidth = pageW / 5;
        const cellPaddingX = 5;
        const innerWidth = columnWidth - cellPaddingX * 2;
        let scale = 1;
        let rowLayouts = getRowLayouts(scale, innerWidth);
        const tallestColumn = () => Math.max(...rowLayouts.map((column) => column.height), 0);
        for (let attempt = 0; tallestColumn() > bodyHeight && attempt < 8; attempt += 1) {
          scale *= Math.max(0.45, (bodyHeight / tallestColumn()) * 0.96);
          rowLayouts = getRowLayouts(scale, innerWidth);
        }

        rowLayouts.forEach((column, columnIndex) => {
          const x = leftX + columnIndex * columnWidth;
          const dayDate = new Date(`${column.day}T00:00:00`);
          const dayLabel = dayDate.toLocaleDateString('fr-FR', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          });
          doc
            .rect(x, tableHeaderY, columnWidth, columnHeaderHeight)
            .fillAndStroke('#e8edf3', '#aeb8c4');
          doc
            .font('Helvetica-Bold')
            .fontSize(8.5)
            .fillColor('#202833')
            .text(dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1), x + 4, tableHeaderY + 7, {
              width: columnWidth - 8,
              align: 'center',
              lineBreak: false,
            });
          doc
            .rect(x, bodyTop, columnWidth, bodyHeight)
            .strokeColor('#aeb8c4')
            .lineWidth(0.6)
            .stroke();

          if (column.rows.length === 0) {
            doc
              .font('Helvetica-Oblique')
              .fontSize(7)
              .fillColor('#888888')
              .text('Aucune tâche', x + 4, bodyTop + 10, {
                width: columnWidth - 8,
                align: 'center',
                lineBreak: false,
              });
            return;
          }

          let rowY = bodyTop + 2;
          column.rows.forEach((row, rowIndex) => {
            const sectionHex = `#${row.sectionColor
              .map((component) => component.toString(16).padStart(2, '0'))
              .join('')}`;
            const groupIndent = row.groupAffaire ? 4 * scale : 0;
            const contentX = x + cellPaddingX + groupIndent;
            // Accolade : plusieurs taches de la meme affaire ce jour-la.
            if (row.groupAffaire) {
              const barX = x + 1.5;
              const barTop = rowY + (row.groupFirst ? row.height / 2 : 0);
              const barBottom = rowY + (row.groupLast ? row.height / 2 : row.height);
              // Un seul gris : le bloc peut melanger deux sections.
              doc
                .moveTo(barX, barTop)
                .lineTo(barX, barBottom)
                .lineWidth(1)
                .strokeColor('#7c8794')
                .stroke();
              doc.strokeColor('#000000');
            }
            if (rowIndex % 2 === 0) {
              doc
                .rect(x + 1, rowY, columnWidth - 2, row.height)
                .fillColor('#f8f9fa')
                .fill();
            }
            if (row.isTask) {
              drawCheckbox(contentX, rowY + row.padding, row.done, Math.max(5, 6 * scale));
            }
            const textX = row.isTask ? contentX + 9 * scale : contentX;
            let textY = rowY + row.padding;
            doc
              .font('Helvetica-Bold')
              .fontSize(row.metaFontSize)
              .fillColor(sectionHex)
              .text(row.meta, textX, textY, { width: row.textWidth, lineBreak: false });
            textY += row.metaHeight;
            doc
              .font(row.done ? 'Helvetica-Oblique' : 'Helvetica-Bold')
              .fontSize(row.titleFontSize)
              .fillColor(row.done ? '#777777' : '#1f2937')
              .text(row.title, textX, textY, { width: row.textWidth, height: row.titleHeight });
            textY += row.titleHeight;
            if (row.clientName) {
              doc
                .font('Helvetica-Oblique')
                .fontSize(row.clientFontSize)
                .fillColor('#606b78')
                .text(row.clientName, textX, textY, {
                  width: row.textWidth,
                  lineBreak: false,
                });
            }
            rowY += row.height;
          });
        });

        doc.end();
        return;
      }

      // ── Calcul dynamique pour tenir en 1 page ──
      const totalSections = dailyGroups.length;
      const FREE_LINES = Math.max(2, Math.min(5, 6 - Math.floor(totalItems / 12)));
      // HEADER_H inclut titre + date + total + QR code (60x60) + caption + marges.
      const HEADER_H = 78;
      const FOOTER_H = 12;
      const BANNER_H = 15;
      const SECTION_GAP = 2;
      const FREE_LINE_H = 16;
      const sectionOverhead = totalSections * (BANNER_H + SECTION_GAP);
      const notesH = BANNER_H + FREE_LINES * FREE_LINE_H + 6;
      const availableForItems = pageH - HEADER_H - FOOTER_H - sectionOverhead - notesH - 8;
      const rowH = Math.max(
        12,
        Math.min(18, Math.floor(availableForItems / Math.max(totalItems, 1))),
      );
      const fs = rowH <= 12 ? 9 : rowH <= 14 ? 10.5 : 11;
      const fsSmall = fs - 1;
      const cbSize = Math.min(8, rowH - 3);

      // ── Badge helper ──
      const drawBadge = (text, x, y, color = '#f59e0b') => {
        if (!text) return 0;
        doc.save();
        const bfs = Math.max(5, fs - 1);
        doc.font('Helvetica-Bold').fontSize(bfs);
        const tw = doc.widthOfString(text);
        const bw = tw + 6;
        const bh = bfs + 4;
        const by = y + Math.max(0, (rowH - bh) / 2);
        doc.roundedRect(x, by, bw, bh, 2).fillColor(color).fill();
        doc.fillColor('#ffffff').text(text, x + 3, by + 1.5, { width: tw + 2, lineBreak: false });
        doc.restore();
        return bw + 3;
      };

      // Couleur badge selon section
      const getBadgeColor = (sectionKey) => {
        if (sectionKey.includes('location')) return '#d97706';
        if (sectionKey.includes('prestation')) return '#2563eb';
        if (sectionKey.includes('vente')) return '#7c3aed';
        if (sectionKey.includes('installation')) return '#059669';
        if (sectionKey === 'chargement') return '#d97706';
        if (sectionKey === 'depart') return '#2563eb';
        if (sectionKey === 'enlevement' || sectionKey === 'recuperation') return '#059669';
        if (sectionKey === 'retour') return '#7c3aed';
        return '#6b7280';
      };

      // ── EN-TÊTE (compact) ──
      const headerStartY = doc.y;

      // QR code en haut à droite (renvoie vers /#/mobile/tasks?date=...)
      const QR_SIZE = 60;
      const qrX = leftX + pageW - QR_SIZE;
      const qrY = headerStartY;
      if (qrBuffer) {
        try {
          doc.image(qrBuffer, qrX, qrY, { width: QR_SIZE, height: QR_SIZE });
          doc
            .fontSize(5.5)
            .fillColor('#666666')
            .text('Scanner pour cocher', qrX, qrY + QR_SIZE + 1, {
              width: QR_SIZE,
              align: 'center',
              lineBreak: false,
            });
          doc.fillColor('#000000');
        } catch (e) {
          logger.warn(`[tasks-pdf] QR draw failed: ${e?.message || e}`);
        }
      }

      // Réinitialiser le curseur après le QR (doc.image le déplace).
      // Centrer titre/date/éléments dans la zone gauche (hors QR).
      const titleAreaW = pageW - QR_SIZE - 8;
      doc.x = leftX;
      doc.y = headerStartY;
      doc
        .fontSize(16)
        .font('Helvetica-Bold')
        .text(isDateRange ? 'Fiche de la semaine' : 'Fiche du jour', leftX, headerStartY, {
          width: titleAreaW,
          align: 'center',
        });
      doc.moveDown(0.15);
      doc
        .fontSize(10)
        .font('Helvetica')
        .text(dateFr.charAt(0).toUpperCase() + dateFr.slice(1), leftX, doc.y, {
          width: titleAreaW,
          align: 'center',
        });
      doc.moveDown(0.1);
      doc
        .fontSize(7)
        .fillColor('#999999')
        .text(`${totalItems} élément${totalItems > 1 ? 's' : ''}`, leftX, doc.y, {
          width: titleAreaW,
          align: 'center',
        });
      doc.fillColor('#000000');
      // S'assurer que la barre de séparation passe sous le QR code.
      const qrBottom = qrY + QR_SIZE + 8;
      if (doc.y < qrBottom) doc.y = qrBottom;
      doc.moveDown(0.3);
      doc
        .moveTo(leftX, doc.y)
        .lineTo(leftX + pageW, doc.y)
        .strokeColor('#cccccc')
        .lineWidth(0.5)
        .stroke();
      doc.moveDown(0.3);

      // ── GROUPES (affaires puis sections) ──
      dailyGroups.forEach((group) => {
        const key = group.key;
        const info = { label: group.label };
        const items = group.items;
        const isAffaireGroup = group.kind === 'affaire';
        const color = group.color || SECTION_COLORS[key] || [100, 100, 100];
        const hexColor = `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
        const badgeColor = getBadgeColor(key);

        // Bandeau de section (compact)
        const bannerY = doc.y;
        doc.rect(leftX, bannerY, pageW, BANNER_H).fillColor(hexColor).fill();
        doc
          .fontSize(fs + 1)
          .font('Helvetica-Bold')
          .fillColor('#ffffff')
          .text(`${info.label} (${items.length})`, leftX + 6, bannerY + 3, { width: pageW - 12 });
        doc.fillColor('#000000');
        doc.y = bannerY + BANNER_H + 1;

        items.forEach((item, i) => {
          if (item.type === 'task') {
            const t = item.data;
            const taskSection = normalizeSection(t.section || 'manual');
            let titleStr = cleanTaskTitle(t, taskSection);
            // Extraire le N° d'affaire depuis le champ OU depuis le titre/google_event_title
            const affNum =
              t.affaire_num ||
              ((t.title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
                .toUpperCase()
                .replace(/\s+/g, '') ||
              ((t.google_event_title || '').match(/\bAF\s*\d{3,}/i) || [''])[0]
                .toUpperCase()
                .replace(/\s+/g, '') ||
              '';
            const linkedAffaire = affNum ? affaireByNum.get(affNum.toUpperCase()) : null;
            const taskBadgeColor = getBadgeColor(taskSection);

            // Extraction du type de course (3 sources: section -> eventType -> regex titre)
            let courseType = null;
            if (taskSection === 'courses') {
              const SECTION_COURSE = {
                enlevement: 'enlevement',
                retour: 'retour',
                recuperation: 'recuperation',
                retrait_client: 'retrait_client',
                retour_client: 'retour_client',
              };
              const EVENT_COURSE = {
                livraison: 'livraison',
                enlevement: 'enlevement',
                retour: 'retour',
                recuperation: 'recuperation',
                retrait_client: 'retrait_client',
                retour_client: 'retour_client',
              };
              if (SECTION_COURSE[t.section]) courseType = SECTION_COURSE[t.section];
              else if (t.event_type && EVENT_COURSE[t.event_type])
                courseType = EVENT_COURSE[t.event_type];
              else {
                const cm = (t.title || '').match(
                  /^[^a-zA-Z]*(Livraison|R[eé]cup[eé]ration|Enl[eè]vement|Retrait Client|Retour Client|Retour)\b/i,
                );
                if (cm) {
                  const raw = cm[1]
                    .toLowerCase()
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '');
                  courseType =
                    {
                      livraison: 'livraison',
                      recuperation: 'recuperation',
                      enlevement: 'enlevement',
                      retour: 'retour',
                      'retrait client': 'retrait_client',
                      'retour client': 'retour_client',
                    }[raw] || null;
                }
              }
              // Retirer le type du titre (redondant avec badge)
              if (courseType) {
                titleStr =
                  titleStr
                    .replace(
                      /^(Livraison|R[eé]cup(?:[eé]ration)?|Enl[eè]v(?:ement)?|Retrait Client|Retour Client|Retour)\s*[—–\-:]?\s*/i,
                      '',
                    )
                    .trim() ||
                  stripEmoji(t.google_event_title) ||
                  t.notes ||
                  '-';
              }
            }

            // Client et lieu
            const displayClient = stripEmoji(
              t.client_name || t.event_client || (linkedAffaire ? linkedAffaire.client : '') || '',
            );
            const displayLocation = stripEmoji(
              t.event_location ||
                (linkedAffaire ? (linkedAffaire.adresse_livraison || '').split('\n')[0] : '') ||
                '',
            );

            // Horaires (ou période AM/PM/Journée si pas d'heure)
            const isAllDay = t.all_day === 1 || t.all_day === true;
            const rawTime = t.time || (isAllDay ? 'Journée' : t.period) || '';
            const timeStr = String(rawTime)
              .split(/\s*(?:>|→|-)\s*/)[0]
              .trim();

            // Multi-affectations ou personne unique
            const multiAssign = assignmentsByEntity.get(`task:${t.id}`) || [];
            const personStr =
              multiAssign.length > 0
                ? multiAssign
                    .map((a) =>
                      `${a.first_name || ''} ${a.last_name ? a.last_name.charAt(0) + '.' : ''}`.trim(),
                    )
                    .join(', ')
                : t.person_first_name || t.person_last_name
                  ? `${t.person_first_name || ''} ${t.person_last_name ? t.person_last_name.charAt(0) + '.' : ''}`.trim()
                  : '';
            const personCount = multiAssign.length || (t.person_first_name ? 1 : 0);
            // Largeur dynamique pour multi-affectations (eviter le clipping).
            const personColW = personCount >= 4 ? 130 : personCount >= 2 ? 100 : personStr ? 70 : 0;
            // "Journée" demande un peu plus de place que "AM"/"PM".
            const timeColW = timeStr ? (isAllDay ? 56 : 42) : 0;

            // Détection doublons client/lieu vs titre (éviter affichage double pour les courses)
            const titleLower = titleStr.toLowerCase();
            const clientLower = displayClient ? displayClient.toLowerCase() : '';
            const locationLower = displayLocation ? displayLocation.toLowerCase() : '';
            const clientAlreadyInTitle =
              displayClient &&
              (titleLower.includes(clientLower) || clientLower.includes(titleLower));
            const locationAlreadyInTitle =
              displayLocation &&
              (titleLower.includes(locationLower) || locationLower.includes(titleLower));
            const showClient = displayClient && !clientAlreadyInTitle;
            const showLocation = !showClient && displayLocation && !locationAlreadyInTitle;

            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Accolade : plusieurs tâches de la même affaire le même jour.
            const groupIndent = item.groupAffaire ? 6 : 0;
            if (item.groupAffaire) {
              const barX = leftX + 1.5;
              // Segments jointifs : l'accolade reste continue sur le bloc.
              const barTop = rowY + (item.groupFirst ? rowH / 2 : 0);
              const barBottom = rowY + (item.groupLast ? rowH / 2 : rowH);
              doc
                .moveTo(barX, barTop)
                .lineTo(barX, barBottom)
                .lineWidth(1.2)
                .strokeColor(taskBadgeColor)
                .stroke();
              doc.strokeColor('#000000');
            }
            // Case à cocher
            const cbX = leftX + 3 + groupIndent;
            const cbY = rowY + Math.max(1, (rowH - cbSize) / 2);
            drawCheckbox(cbX, cbY, t.status === 'done', cbSize);
            // Badge N° affaire (directement après la checkbox)
            let titleX = leftX + cbSize + 8 + groupIndent;
            if (isDateRange) {
              const taskDay = new Date(`${t.date}T00:00:00`)
                .toLocaleDateString('fr-FR', {
                  weekday: 'short',
                  day: '2-digit',
                  month: '2-digit',
                })
                .replace(/\./g, '');
              const dayBadgeW = drawBadge(taskDay, titleX, rowY, '#6b7280');
              titleX += dayBadgeW;
            }
            if (affNum) {
              const badgeW = drawBadge(affNum, titleX, rowY, taskBadgeColor);
              titleX += badgeW;
            }
            if (isAffaireGroup) {
              const typeLabel =
                SECTION_BADGE_LABELS[taskSection] || SECTIONS[taskSection]?.label || taskSection;
              const typeBadgeW = drawBadge(typeLabel, titleX, rowY, taskBadgeColor);
              titleX += typeBadgeW;
            }
            // Badge type de course
            if (courseType && COURSE_TYPE_INFO[courseType]) {
              const ct = COURSE_TYPE_INFO[courseType];
              const badgeW = drawBadge(ct.label, titleX, rowY, ct.color);
              titleX += badgeW;
            }
            const clientBaseFs = fsSmall;
            const clientTextWidth = showClient
              ? doc.widthOfString(displayClient, {
                  font: 'Helvetica-Oblique',
                  fontSize: clientBaseFs,
                })
              : 0;
            const maxClientColW = Math.max(0, leftX + pageW - titleX - timeColW - personColW - 65);
            const clientColW = showClient ? Math.min(clientTextWidth + 8, maxClientColW) : 0;
            const clientFontSize =
              showClient && clientTextWidth + 8 > clientColW
                ? Math.max(5, clientBaseFs * ((clientColW - 8) / Math.max(clientTextWidth, 1)))
                : clientBaseFs;
            // Titre
            const rightInfoW =
              timeColW + (showClient ? clientColW : showLocation ? 55 : 0) + personColW + 8;
            const titleW = leftX + pageW - titleX - rightInfoW;
            if (t.status === 'done') {
              doc.font('Helvetica-Oblique').fontSize(fs).fillColor('#999999');
            } else {
              doc.font('Helvetica').fontSize(fs).fillColor('#111111');
            }
            doc.text(titleStr, titleX, rowY + 2, { width: Math.max(titleW, 40), lineBreak: false });
            if (t.status === 'done') {
              const tw = doc.widthOfString(titleStr, { width: titleW });
              doc
                .moveTo(titleX, rowY + rowH / 2)
                .lineTo(titleX + Math.min(tw, titleW), rowY + rowH / 2)
                .strokeColor('#999999')
                .lineWidth(0.4)
                .stroke();
            }
            // Notes (en italique après le titre) — seulement si différent du titre affiché
            const notesText = String(t.notes || '')
              .replace(/\s*\[report(?:e|ée)(?:\s+depuis\s+\d{4}-\d{2}-\d{2})?\]/gi, '')
              .trim();
            const notesLower = notesText.toLowerCase();
            if (
              notesText &&
              notesLower !== titleLower &&
              !titleLower.includes(notesLower) &&
              !notesLower.includes(titleLower)
            ) {
              const titleUsedW = doc.widthOfString(titleStr);
              const notesX = titleX + Math.min(titleUsedW, titleW) + 4;
              const notesW = leftX + pageW - notesX - rightInfoW;
              if (notesW > 20) {
                doc
                  .font('Helvetica-Oblique')
                  .fontSize(Math.max(5, fs - 1))
                  .fillColor('#777777')
                  .text(notesText, notesX, rowY + 2, { width: notesW, lineBreak: false });
              }
            }
            // Largeur dynamique de la colonne PERSONNES (multi-affectations).
            // Police plus petite quand plusieurs personnes pour eviter le clipping.
            const personFs =
              personCount >= 3
                ? Math.max(5, fsSmall - 1.5)
                : personCount >= 2
                  ? fsSmall - 0.5
                  : fsSmall;

            // Horaires (colonne la plus à droite)
            let rightX = leftX + pageW;
            if (timeStr) {
              rightX -= timeColW;
              doc
                .font('Helvetica-Bold')
                .fontSize(fsSmall)
                .fillColor('#444444')
                .text(timeStr, rightX, rowY + 2, { width: timeColW - 2, lineBreak: false });
            }
            // Personnel juste avant la colonne heure/période
            if (personStr) {
              rightX -= personColW;
              doc
                .font('Helvetica')
                .fontSize(personFs)
                .fillColor('#555555')
                .text(personStr, rightX, rowY + 2, {
                  width: personColW - 2,
                  height: rowH - 2,
                  lineBreak: false,
                  ellipsis: true,
                });
            }
            // Client/Lieu ensuite (plus à gauche)
            if (showClient) {
              rightX -= clientColW;
              doc
                .font('Helvetica-Oblique')
                .fontSize(clientFontSize)
                .fillColor('#888888')
                .text(displayClient, rightX, rowY + 2, {
                  width: clientColW,
                  lineBreak: false,
                });
            } else if (showLocation) {
              rightX -= 55;
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#888888')
                .text(displayLocation.slice(0, 16), rightX, rowY + 2, {
                  width: 53,
                  lineBreak: false,
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          } else if (item.type === 'affaire' || item.type === 'affaire-rdv') {
            const a = item.data;
            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Badge N° affaire
            let contentX = leftX + 4;
            if (a.numero_affaire) {
              const badgeW = drawBadge(a.numero_affaire, contentX, rowY, badgeColor);
              contentX += badgeW;
            }
            // Détail
            const detail = `${a.type || ''} - ${a.client || 'Sans client'}${a.adresse_livraison ? ' - ' + a.adresse_livraison.split('\n')[0].slice(0, 35) : ''}`;
            const affAssign = assignmentsByEntity.get(`affaire:${a.id}`) || [];
            const affPersonStr =
              affAssign.length > 0
                ? affAssign
                    .map((as) =>
                      `${as.first_name || ''} ${as.last_name ? as.last_name.charAt(0) + '.' : ''}`.trim(),
                    )
                    .join(', ')
                : (a.interlocuteur || '').slice(0, 18);
            doc
              .font('Helvetica')
              .fontSize(fs)
              .fillColor('#111111')
              .text(stripEmoji(detail), contentX, rowY + 2, {
                width: leftX + pageW - contentX - 60,
                lineBreak: false,
              });
            if (affPersonStr) {
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#555555')
                .text(affPersonStr, leftX + pageW - 55, rowY + 2, {
                  width: 52,
                  lineBreak: false,
                  align: 'right',
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          } else if (item.type === 'event') {
            const ev = item.data;
            const typeLabel = EVENT_TYPE_LABELS[ev.type] || ev.type || 'Evenement';
            const isRedundant = AFFAIRE_ONLY_SECTIONS.has(key);
            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Badge affaire_id si présent
            let contentX = leftX + 4;
            if (ev.affaire_id) {
              const badgeW = drawBadge(ev.affaire_id, contentX, rowY, badgeColor);
              contentX += badgeW;
            }
            // Label + detail
            let detail;
            if (isRedundant) {
              const parts = [];
              if (ev.client) parts.push(ev.client);
              if (ev.location) parts.push(ev.location.slice(0, 25));
              detail = parts.join(' - ') || '-';
            } else {
              if (!ev.affaire_id) {
                detail = `${typeLabel} - ${ev.client || ''}${ev.location ? ' - ' + ev.location.slice(0, 25) : ''}`;
              } else {
                detail = `${typeLabel}${ev.client ? ' - ' + ev.client : ''}${ev.location ? ' - ' + ev.location.slice(0, 25) : ''}`;
              }
            }
            // Multi-affectations pour événements
            const evAssign = assignmentsByEntity.get(`display_event:${ev.id}`) || [];
            const evPersonStr =
              evAssign.length > 0
                ? evAssign
                    .map((a) =>
                      `${a.first_name || ''} ${a.last_name ? a.last_name.charAt(0) + '.' : ''}`.trim(),
                    )
                    .join(', ')
                : '';
            doc
              .font('Helvetica')
              .fontSize(fs)
              .fillColor('#111111')
              .text(stripEmoji(detail) || '-', contentX, rowY + 2, {
                width: leftX + pageW - contentX - (evPersonStr ? 65 : 10),
                lineBreak: false,
              });
            if (evPersonStr) {
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#555555')
                .text(evPersonStr, leftX + pageW - 60, rowY + 2, {
                  width: 55,
                  lineBreak: false,
                  align: 'right',
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          } else if (item.type === 'gcal') {
            const ev = item.data;
            const time =
              ev.start && ev.start.includes('T')
                ? new Date(ev.start).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';
            const rowY = doc.y;
            if (i % 2 === 0) {
              doc.rect(leftX, rowY, pageW, rowH).fillColor('#f8f9fa').fill();
            }
            // Badge affaire si présent
            let contentX = leftX + 4;
            if (ev.affaire) {
              const badgeW = drawBadge(ev.affaire, contentX, rowY, badgeColor);
              contentX += badgeW;
            }
            const detail = `${stripEmoji(ev.summary) || 'RDV Google'}${ev.location ? ' - ' + ev.location.slice(0, 25) : ''}`;
            doc
              .font('Helvetica')
              .fontSize(fs)
              .fillColor('#111111')
              .text(detail, contentX, rowY + 2, {
                width: leftX + pageW - contentX - 50,
                lineBreak: false,
              });
            if (time) {
              doc
                .font('Helvetica')
                .fontSize(fsSmall)
                .fillColor('#555555')
                .text(time, leftX + pageW - 40, rowY + 2, {
                  width: 38,
                  lineBreak: false,
                  align: 'right',
                });
            }
            doc.fillColor('#000000');
            doc.y = rowY + rowH;
          }
        });

        doc.y += SECTION_GAP;
      });

      // ── SECTION LIBRE : lignes pour notes manuscrites ──
      const freeY = doc.y;
      doc.rect(leftX, freeY, pageW, BANNER_H).fillColor('#6b7280').fill();
      doc
        .fontSize(fs + 1)
        .font('Helvetica-Bold')
        .fillColor('#ffffff')
        .text('Notes / Tâches supplémentaires', leftX + 6, freeY + 3, { width: pageW - 12 });
      doc.fillColor('#000000');
      doc.y = freeY + BANNER_H + 2;

      for (let i = 0; i < FREE_LINES; i++) {
        const ly = doc.y;
        drawCheckbox(leftX + 3, ly + Math.max(1, (FREE_LINE_H - cbSize) / 2), false, cbSize);
        doc
          .moveTo(leftX + cbSize + 8, ly + FREE_LINE_H - 3)
          .lineTo(leftX + pageW, ly + FREE_LINE_H - 3)
          .strokeColor('#cccccc')
          .lineWidth(0.3)
          .dash(3, { space: 2 })
          .stroke();
        doc.undash();
        doc.y = ly + FREE_LINE_H;
      }

      // ── PIED DE PAGE ──
      doc.moveDown(0.4);
      doc
        .moveTo(leftX, doc.y)
        .lineTo(leftX + pageW, doc.y)
        .strokeColor('#cccccc')
        .lineWidth(0.4)
        .stroke();
      doc.moveDown(0.2);
      doc
        .fontSize(6)
        .font('Helvetica')
        .fillColor('#bbbbbb')
        .text(`Généré par eM@g - ${new Date().toLocaleString('fr-FR')}`, { align: 'center' });

      doc.end();
    } catch (error) {
      logger.error('GET /api/planning/tasks/export-pdf error:', error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Erreur génération PDF' });
      }
    }
  };

  // ═══════════════════════════════════════════════

  app.get('/api/planning/tasks/export-pdf', authenticateToken, handleExportPdf);
  app.post('/api/planning/tasks/export-pdf', authenticateToken, handleExportPdf);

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
