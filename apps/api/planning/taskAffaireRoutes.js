// ═══════════════════════════════════════════════════════════════
// Module Planning — Association d'affaires aux tâches
// Extrait de planningRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { personnelPlanningCache } from '../cache.js';
import db from '../database.js';
import logger from '../logger.js';
import { requireNotReadOnly } from '../middleware/authorize.js';
import { moveTaskAssignments } from '../services/planning/taskAssignments.js';
import { resolveDefaultTaskLocation } from '../services/planning/taskLocations.js';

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

export function setupTaskAffaireRoutes(app, authenticateToken) {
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
}
