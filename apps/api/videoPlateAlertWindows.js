// ═══════════════════════════════════════════════════════════════
// videoPlateAlertWindows.js — Plages horaires des alertes de plaques
// ═══════════════════════════════════════════════════════════════
// Deux réglages séparés :
// - `watch` : une plaque suivie ne crée une alerte que dans ses plages ;
// - `unknown` : une plaque absente du parc ne crée une alerte que dans les
//   siennes.
// Par défaut, les deux valent 00:00–08:00, 12:00–14:00 et 18:00–00:00.
// Les plages sont rangées en base (`video_ai_settings`) et se changent depuis
// l'écran des plaques, sans redémarrage.

import logger from './logger.js';
import { ensureLiveSettingsTable } from './migrations/video-v1.js';

/** Genres de plages : plaque suivie, plaque inconnue. */
export const ALERT_WINDOW_KINDS = Object.freeze(['watch', 'unknown']);

/** Colonne de chaque genre dans `video_ai_settings`. */
const WINDOW_COLUMNS = Object.freeze({
  watch: 'plate_alert_windows',
  unknown: 'plate_unknown_windows',
});

/** Plages par défaut : nuit, midi et soirée. */
export const DEFAULT_ALERT_WINDOWS = Object.freeze([
  Object.freeze({ start: '00:00', end: '08:00' }),
  Object.freeze({ start: '12:00', end: '14:00' }),
  Object.freeze({ start: '18:00', end: '00:00' }),
]);

/** Mêmes plages par défaut pour les plaques inconnues. */
export const DEFAULT_UNKNOWN_WINDOWS = DEFAULT_ALERT_WINDOWS;

/** Nombre de plages acceptées. */
export const MAX_ALERT_WINDOWS = 6;

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** « 08:30 » devient 510 minutes, ou null si le texte est faux. */
export function parseTime(value) {
  const match = TIME_PATTERN.exec(String(value ?? '').trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 510 devient « 08:30 ». */
export function formatTime(minutes) {
  const safe = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440;
  const hours = String(Math.floor(safe / 60)).padStart(2, '0');
  const rest = String(safe % 60).padStart(2, '0');
  return `${hours}:${rest}`;
}

/** Contrôle et range une liste de plages. Lève une erreur si une heure est fausse. */
export function cleanAlertWindows(value) {
  if (!Array.isArray(value)) throw new Error('Plages horaires illisibles');
  if (value.length > MAX_ALERT_WINDOWS) {
    throw new Error(`${MAX_ALERT_WINDOWS} plages au maximum`);
  }
  return value.map((item) => {
    const start = parseTime(item?.start);
    const end = parseTime(item?.end);
    if (start === null || end === null) throw new Error('Heure illisible (HH:MM attendu)');
    return { start: formatTime(start), end: formatTime(end) };
  });
}

/**
 * Vrai si l'heure tombe dans une plage. Une plage 18:00–00:00 passe minuit.
 * Une liste vide ne restreint rien.
 */
export function isWithinWindows(windows, date = new Date()) {
  const list = Array.isArray(windows) ? windows : [];
  if (list.length === 0) return true;
  const minutes = date.getHours() * 60 + date.getMinutes();
  return list.some((item) => {
    const from = parseTime(item?.start);
    const to = parseTime(item?.end);
    if (from === null || to === null) return false;
    if (from === to) return true;
    if (from < to) return minutes >= from && minutes < to;
    return minutes >= from || minutes < to;
  });
}

/** Genre vérifié : lève une erreur si le genre n'est ni watch ni unknown. */
export function checkAlertWindowKind(kind) {
  if (!ALERT_WINDOW_KINDS.includes(kind)) {
    throw new Error('Genre de plages inconnu');
  }
  return kind;
}

/** Genre connu, ou `watch` par défaut. */
function safeKind(kind) {
  return ALERT_WINDOW_KINDS.includes(kind) ? kind : 'watch';
}

/** Plages par défaut d'un genre. */
export function defaultAlertWindows(kind = 'watch') {
  const list = safeKind(kind) === 'unknown' ? DEFAULT_UNKNOWN_WINDOWS : DEFAULT_ALERT_WINDOWS;
  return list.map((item) => ({ ...item }));
}

/** Plages enregistrées pour un genre, ou les plages par défaut. */
export function readAlertWindows(db, kind = 'watch') {
  const wanted = safeKind(kind);
  const column = WINDOW_COLUMNS[wanted];
  try {
    ensureLiveSettingsTable(db);
    const row = db.prepare(`SELECT ${column} AS windows FROM video_ai_settings WHERE id = 1`).get();
    if (!row?.windows) return defaultAlertWindows(wanted);
    return cleanAlertWindows(JSON.parse(row.windows));
  } catch (error) {
    logger.warn(`Alertes plaques (${wanted}): plages illisibles (${error.message})`);
    return defaultAlertWindows(wanted);
  }
}

/** Enregistre les plages d'un genre et les rend telles qu'elles ont été rangées. */
export function saveAlertWindows(db, value, kind = 'watch') {
  const wanted = safeKind(kind);
  const column = WINDOW_COLUMNS[wanted];
  const windows = cleanAlertWindows(value);
  ensureLiveSettingsTable(db);
  db.prepare(
    `INSERT INTO video_ai_settings (id, ${column}, updated_at)
     VALUES (1, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET
       ${column} = excluded.${column},
       updated_at = CURRENT_TIMESTAMP`,
  ).run(JSON.stringify(windows));
  return windows;
}

/** Vrai si une alerte peut partir maintenant, pour ce genre de plaque. */
export function alertWindowOpen(db, date = new Date(), kind = 'watch') {
  return isWithinWindows(readAlertWindows(db, kind), date);
}
