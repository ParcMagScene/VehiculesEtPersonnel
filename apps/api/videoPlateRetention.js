// ═══════════════════════════════════════════════════════════════
// videoPlateRetention.js — Purge des lectures et alertes de plaques
// ═══════════════════════════════════════════════════════════════
// Les lectures et les alertes ne restent pas indéfiniment en base. Passé le
// délai choisi (`video_ai_settings.plate_retention_days`, 30 jours par
// défaut), une purge les efface. Les images fixes restent liées au direct :
// la purge ne touche qu'aux lignes de ces deux tables.

import logger from './logger.js';
import { ensureLiveSettingsTable } from './migrations/video-v1.js';

/** Délai par défaut, en jours. */
export const DEFAULT_PLATE_RETENTION_DAYS = 30;

/** Bornes acceptées. */
export const MIN_PLATE_RETENTION_DAYS = 1;
export const MAX_PLATE_RETENTION_DAYS = 3650;

/** Heure de la prochaine purge automatique, en ISO, ou `null`. */
let nextAutomaticPurgeAt = null;

/** Note l'heure de la prochaine purge automatique. */
export function setNextPlatePurgeAt(date) {
  nextAutomaticPurgeAt = date ? new Date(date).toISOString() : null;
}

/** Heure de la prochaine purge automatique, ou `null` si elle n'est pas planifiée. */
export function readNextPlatePurgeAt() {
  return nextAutomaticPurgeAt;
}

/** Délai vérifié : entier entre 1 et 3650 jours. */
export function cleanRetentionDays(value) {
  const days = Number(value);
  if (!Number.isInteger(days)) throw new Error('Délai de conservation : nombre entier attendu');
  if (days < MIN_PLATE_RETENTION_DAYS || days > MAX_PLATE_RETENTION_DAYS) {
    throw new Error(
      `Délai de conservation : entre ${MIN_PLATE_RETENTION_DAYS} et ${MAX_PLATE_RETENTION_DAYS} jours`,
    );
  }
  return days;
}

/** Délai enregistré, ou la valeur par défaut. */
export function readPlateRetentionDays(db) {
  try {
    ensureLiveSettingsTable(db);
    const row = db
      .prepare('SELECT plate_retention_days AS days FROM video_ai_settings WHERE id = 1')
      .get();
    return cleanRetentionDays(row?.days);
  } catch {
    // Colonne vide, valeur fausse ou table absente : le défaut s'applique.
    return DEFAULT_PLATE_RETENTION_DAYS;
  }
}

/** Délai retenu et date limite, pour un délai donné ou le délai enregistré. */
function retentionCutoff(db, days, now) {
  const keep = days === undefined ? readPlateRetentionDays(db) : cleanRetentionDays(days);
  return {
    days: keep,
    cutoff: new Date(now.getTime() - keep * 24 * 60 * 60_000).toISOString(),
  };
}

/** Enregistre le délai et le rend tel qu'il a été rangé. */
export function savePlateRetentionDays(db, value) {
  const days = cleanRetentionDays(value);
  ensureLiveSettingsTable(db);
  db.prepare(
    `INSERT INTO video_ai_settings (id, plate_retention_days, updated_at)
     VALUES (1, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET
       plate_retention_days = excluded.plate_retention_days,
       updated_at = CURRENT_TIMESTAMP`,
  ).run(days);
  return days;
}

/**
 * Compte les lignes qu'une purge effacerait, sans rien effacer.
 * Rend `{ readings, alerts }`.
 */
export function previewPlatePurge(db, { days, now = new Date() } = {}) {
  const { cutoff } = retentionCutoff(db, days, now);
  const readings = db
    .prepare('SELECT COUNT(*) AS n FROM video_plates WHERE detected_at < ?')
    .get(cutoff).n;
  const alerts = db
    .prepare('SELECT COUNT(*) AS n FROM video_plate_alerts WHERE detected_at < ?')
    .get(cutoff).n;
  return { readings, alerts };
}

/**
 * Efface les lectures et alertes plus vieilles que le délai.
 * Rend `{ days, cutoff, readings, alerts }`.
 */
export function purgePlateData(db, { days, now = new Date() } = {}) {
  const { days: keep, cutoff } = retentionCutoff(db, days, now);
  const readings = db.prepare('DELETE FROM video_plates WHERE detected_at < ?').run(cutoff).changes;
  const alerts = db
    .prepare('DELETE FROM video_plate_alerts WHERE detected_at < ?')
    .run(cutoff).changes;
  if (readings > 0 || alerts > 0) {
    logger.info(`Plaques: purge ${keep} j — ${readings} lecture(s), ${alerts} alerte(s) effacées`);
  }
  return { days: keep, cutoff, readings, alerts };
}
