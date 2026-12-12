// ═══════════════════════════════════════════════════════════════
// videoPlateUnknownRules.js — Réglages des alertes de plaques inconnues
// ═══════════════════════════════════════════════════════════════
// Deux réglages, rangés dans `video_ai_settings` et modifiables depuis
// l'écran des plaques :
// - le plafond d'alertes de plaques inconnues par heure ;
// - le délai avant une nouvelle alerte pour la même plaque, en minutes.

import logger from './logger.js';
import { ensureLiveSettingsTable } from './migrations/video-v1.js';

/** Plafond par défaut : douze alertes par heure. */
export const DEFAULT_UNKNOWN_MAX_PER_HOUR = 12;

/** Délai par défaut : trente minutes. */
export const DEFAULT_UNKNOWN_COOLDOWN_MINUTES = 30;

/** Bornes acceptées. */
export const MIN_UNKNOWN_MAX_PER_HOUR = 1;
export const MAX_UNKNOWN_MAX_PER_HOUR = 500;
export const MAX_UNKNOWN_COOLDOWN_MINUTES = 1440;

/** Entier dans les bornes, ou erreur. */
function cleanNumber(value, { min, max, label }) {
  const number = Number(value);
  if (!Number.isInteger(number)) throw new Error(`${label} : nombre entier attendu`);
  if (number < min || number > max) throw new Error(`${label} : entre ${min} et ${max}`);
  return number;
}

/** Contrôle les deux réglages et les rend. */
export function cleanUnknownRules(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    maxPerHour: cleanNumber(source.maxPerHour, {
      min: MIN_UNKNOWN_MAX_PER_HOUR,
      max: MAX_UNKNOWN_MAX_PER_HOUR,
      label: 'Plafond par heure',
    }),
    cooldownMinutes: cleanNumber(source.cooldownMinutes, {
      min: 0,
      max: MAX_UNKNOWN_COOLDOWN_MINUTES,
      label: 'Délai par plaque',
    }),
  };
}

/** Réglages enregistrés, ou les valeurs par défaut. */
export function readUnknownRules(db) {
  const fallback = {
    maxPerHour: DEFAULT_UNKNOWN_MAX_PER_HOUR,
    cooldownMinutes: DEFAULT_UNKNOWN_COOLDOWN_MINUTES,
  };
  try {
    ensureLiveSettingsTable(db);
    const row = db
      .prepare(
        `SELECT plate_unknown_max_per_hour AS maxPerHour,
                plate_unknown_cooldown_minutes AS cooldownMinutes
         FROM video_ai_settings WHERE id = 1`,
      )
      .get();
    if (!row) return fallback;
    return {
      maxPerHour:
        Number.isInteger(row.maxPerHour) && row.maxPerHour > 0
          ? row.maxPerHour
          : fallback.maxPerHour,
      cooldownMinutes:
        Number.isInteger(row.cooldownMinutes) && row.cooldownMinutes >= 0
          ? row.cooldownMinutes
          : fallback.cooldownMinutes,
    };
  } catch (error) {
    logger.warn(`Alertes plaques inconnues: réglages illisibles (${error.message})`);
    return fallback;
  }
}

/** Enregistre les réglages et les rend tels qu'ils ont été rangés. */
export function saveUnknownRules(db, value) {
  const rules = cleanUnknownRules(value);
  ensureLiveSettingsTable(db);
  db.prepare(
    `INSERT INTO video_ai_settings
       (id, plate_unknown_max_per_hour, plate_unknown_cooldown_minutes, updated_at)
     VALUES (1, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET
       plate_unknown_max_per_hour = excluded.plate_unknown_max_per_hour,
       plate_unknown_cooldown_minutes = excluded.plate_unknown_cooldown_minutes,
       updated_at = CURRENT_TIMESTAMP`,
  ).run(rules.maxPerHour, rules.cooldownMinutes);
  return rules;
}
