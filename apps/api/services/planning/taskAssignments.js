import { personnelPlanningCache } from '../../cache.js';

export function syncTaskAssignment(db, taskId, previousPersonId, nextPersonId) {
  const entityId = String(taskId);
  let changed = 0;
  if (previousPersonId != null && String(previousPersonId) !== String(nextPersonId ?? '')) {
    changed += db
      .prepare(
        "DELETE FROM planning_assignments WHERE entity_type = 'task' AND entity_id = ? AND person_id = ?",
      )
      .run(entityId, previousPersonId).changes;
  }
  if (nextPersonId != null) {
    changed += db
      .prepare(
        "INSERT OR IGNORE INTO planning_assignments (id, entity_type, entity_id, person_id) VALUES (lower(hex(randomblob(16))), 'task', ?, ?)",
      )
      .run(entityId, nextPersonId).changes;
  }
  if (changed > 0) personnelPlanningCache.clear();
}

export function copyTaskAssignments(db, sourceTaskId, targetTaskId, directPersonId = null) {
  const copied = db
    .prepare(
      `
      INSERT OR IGNORE INTO planning_assignments (id, entity_type, entity_id, person_id)
      SELECT lower(hex(randomblob(16))), 'task', ?, person_id
      FROM planning_assignments
      WHERE entity_type = 'task' AND entity_id = ?
    `,
    )
    .run(String(targetTaskId), String(sourceTaskId)).changes;
  if (copied > 0) personnelPlanningCache.clear();
  syncTaskAssignment(db, targetTaskId, null, directPersonId);
}
