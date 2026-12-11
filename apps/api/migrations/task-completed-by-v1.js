// ═══════════════════════════════════════════════════════════════
// apps/api/migrations/task-completed-by-v1.js
// Migration idempotente — trace de validation d'une tâche.
//   • completed_by : utilisateur qui a coché la tâche
//   • completed_at : date de la validation
// Les deux sont remis à NULL si la tâche repasse à « à faire ».
// ═══════════════════════════════════════════════════════════════

import logger from '../logger.js';

export function runTaskCompletedByMigration(db) {
  try {
    const cols = db.pragma('table_info(task_assignments)').map((c) => c.name);
    if (!cols.includes('completed_by')) {
      db.exec('ALTER TABLE task_assignments ADD COLUMN completed_by INTEGER REFERENCES users(id)');
      logger.info('  ✅ Migration: task_assignments.completed_by ajouté');
    }
    if (!cols.includes('completed_at')) {
      db.exec('ALTER TABLE task_assignments ADD COLUMN completed_at TEXT');
      logger.info('  ✅ Migration: task_assignments.completed_at ajouté');
    }
  } catch (e) {
    logger.warn('Migration task_assignments.completed_by:', e.message);
  }
}
