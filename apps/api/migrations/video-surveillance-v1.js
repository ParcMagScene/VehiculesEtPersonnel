// ═══════════════════════════════════════════════════════════════
// migrations/video-surveillance-v1.js — Interrupteurs par caméra
// ═══════════════════════════════════════════════════════════════
// Ajoute quatre colonnes à `cameras` : enregistrement, détection de personnes,
// détection de plaques, notifications. Valeur 1 par défaut : le comportement
// existant ne change pas. La migration est idempotente.

import logger from '../logger.js';

const COLUMNS = [
  ['record_enabled', 'INTEGER NOT NULL DEFAULT 1'],
  ['person_detect_enabled', 'INTEGER NOT NULL DEFAULT 1'],
  ['plate_detect_enabled', 'INTEGER NOT NULL DEFAULT 1'],
  ['alert_notify_enabled', 'INTEGER NOT NULL DEFAULT 1'],
];

/** Ajoute les colonnes absentes. Rend true si la table a changé. */
export function ensureSurveillanceColumns(db) {
  const names = db.pragma('table_info(cameras)').map((item) => item.name);
  let added = 0;
  for (const [column, definition] of COLUMNS) {
    if (names.includes(column)) continue;
    try {
      db.exec(`ALTER TABLE cameras ADD COLUMN ${column} ${definition}`);
      added += 1;
    } catch (error) {
      if (!String(error.message).includes('duplicate column')) {
        logger.warn(`Migration surveillance vidéo (${column}): ${error.message}`);
      }
    }
  }
  if (added > 0) {
    logger.info(`  ✅ Migration surveillance vidéo: ${added} colonne(s) ajoutée(s)`);
  }
  return added > 0;
}

export function runVideoSurveillanceMigration(db) {
  try {
    ensureSurveillanceColumns(db);
  } catch (error) {
    logger.warn(`Migration surveillance vidéo: ${error.message}`);
  }
}
