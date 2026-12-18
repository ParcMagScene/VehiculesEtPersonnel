// ═══════════════════════════════════════════════════════════════
// Module Planning — Routes API
// Affichage dynamique + Import BL + Planification des tâches
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { setupAssignmentRoutes } from './planning/assignmentRoutes.js';
import { setupBLImportRoutes } from './planning/blImportRoutes.js';
import { setupDisplayEventRoutes } from './planning/displayEventRoutes.js';
import { setupIcalRoutes, warmIcalSources } from './planning/icalRoutes.js';
import { setupPlanningBoardRoutes } from './planning/planningBoardRoutes.js';
import {
  generateRecurringTasks,
  rolloverPendingTasks,
  setupRecurringTaskRoutes,
} from './planning/recurringTaskRoutes.js';
import { setupTaskRoutes } from './planning/taskRoutes.js';
import { copyTaskAssignments } from './services/planning/taskAssignments.js';
import {
  formatLocalDate,
  shouldRunDailyRollover,
  subtractOneDayFromDateStr,
} from './services/planningRolloverHelpers.js';

// S3-1/S3-2 — Singleton timer du cron rollover (clearable au shutdown).
let rolloverCronTimer = null;

export function stopPlanningRolloverCron() {
  if (rolloverCronTimer) {
    clearInterval(rolloverCronTimer);
    rolloverCronTimer = null;
  }
}

// ═══════════════════════════════════════════════
// AFFICHAGE DYNAMIQUE — CRUD
// ═══════════════════════════════════════════════

export function setupPlanningRoutes(app, authenticateToken, _requireAdmin) {
  // Préchauffage iCal : évite que le premier utilisateur paie les ~3,4 s du fetch distant.
  {
    const initial = setTimeout(warmIcalSources, 1500);
    initial.unref?.();
    const recurring = setInterval(warmIcalSources, 4 * 60_000);
    recurring.unref?.();
  }

  setupDisplayEventRoutes(app, authenticateToken);

  // ── Sous-modules extraits (Sprint 2) ──
  setupBLImportRoutes(app, authenticateToken);
  setupTaskRoutes(app, authenticateToken);

  // ── Sous-modules extraits (Phase 3) ──
  setupPlanningBoardRoutes(app, authenticateToken);
  setupRecurringTaskRoutes(app, authenticateToken);
  setupIcalRoutes(app, authenticateToken);
  setupAssignmentRoutes(app, authenticateToken);

  // ═══ Cron automatique : tous les jours a 00h00 ═══
  function scheduleRolloverCron() {
    let lastRunDayKey = null;

    const check = () => {
      const now = new Date();
      const todayStr = formatLocalDate(now);
      if (!shouldRunDailyRollover(now, lastRunDayKey)) return;

      try {
        const yesterdayStr = subtractOneDayFromDateStr(todayStr);
        const rolled = rolloverPendingTasks(yesterdayStr);
        const generated = generateRecurringTasks(todayStr);
        lastRunDayKey = todayStr;
        logger.info(
          `⏰ Rollover quotidien : ${rolled} tâche(s) reportée(s) de ${yesterdayStr} vers ${todayStr}`,
        );
        logger.info(
          `⏰ Rollover quotidien : ${generated} tâche(s) récurrente(s) générée(s) pour ${todayStr}`,
        );
      } catch (error) {
        logger.error(`Erreur rollover quotidien pour ${todayStr}:`, error);
      }
    };
    // Vérifier souvent pour rattraper une exécution manquée, même après minuit.
    if (rolloverCronTimer) clearInterval(rolloverCronTimer);
    rolloverCronTimer = setInterval(check, 30000);
    if (typeof rolloverCronTimer.unref === 'function') rolloverCronTimer.unref();
    logger.info('⏰ Cron report tâches 00h00 activé');

    // Au démarrage : reporter les tâches pending des jours précédents + générer récurrentes
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    // 1. Reporter les tâches pending de tous les jours passés vers aujourd'hui
    try {
      const pendingDays = db
        .prepare(
          `
        SELECT DISTINCT date FROM task_assignments
        WHERE date < ? AND status IN ('pending', 'in_progress')
          AND section NOT IN ('rdv', 'evenements')
          AND source_type != 'recurring'
          AND deleted_at IS NULL
        ORDER BY date ASC
      `,
        )
        .all(todayStr)
        .map((r) => r.date);

      let totalRolled = 0;
      const markRolledStmt = db.prepare(
        "UPDATE task_assignments SET deleted_at = datetime('now'), notes = COALESCE(notes, '') || ' [reportée]' WHERE id = ?",
      );
      for (const pastDate of pendingDays) {
        // Reporter directement vers aujourd'hui (pas jour par jour) — exclure les soft-deleted et les récurrentes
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
          .all(pastDate);

        const insertStmt = db.prepare(`
          INSERT INTO task_assignments (id, display_event_id, person_id, date, period, time, end_time, section, title, notes, source_type, source_id, google_event_title, affaire_num, status, visible, location_address, location_lat, location_lng, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, datetime('now'))
        `);

        for (const t of pending) {
          // Même check enrichi qu'au rollover normal : exclure soft-deleted +
          // distinguer par person_id / source_id / affaire_num pour ne pas
          // perdre les tâches qui partagent un même titre (ex. plusieurs
          // préparations d'affaires distinctes).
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
              todayStr,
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
            todayStr,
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
          totalRolled++;
        }
      }
      if (totalRolled > 0)
        logger.info(
          `🔄 Démarrage : ${totalRolled} tâche(s) en attente reportée(s) des jours passés vers aujourd'hui`,
        );
    } catch (err) {
      logger.error('Erreur rollover au démarrage:', err);
    }

    // 2. Générer les tâches récurrentes d'aujourd'hui si pas encore fait
    const generated = generateRecurringTasks(todayStr);
    if (generated > 0)
      logger.info(`🔄 Démarrage : ${generated} tâche(s) récurrente(s) générée(s) pour aujourd'hui`);
  }

  scheduleRolloverCron();
}
