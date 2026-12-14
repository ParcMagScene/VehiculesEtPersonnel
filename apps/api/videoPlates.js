// ═══════════════════════════════════════════════════════════════
// videoPlates.js — Plaques lues sur le direct (étape 4 du plan IA)
// ═══════════════════════════════════════════════════════════════
// Plomberie seulement : forme des plaques françaises, fusion des lectures
// proches, écriture en base. Aucun modèle n'est installé. Le jour où un
// modèle lira une image 1080p, il appellera `recordPlate`.

import { noteBlockedPlateAlert } from './videoPlateAlertBlocks.js';
import { alertWindowOpen, checkAlertWindowKind } from './videoPlateAlertWindows.js';
import {
  DEFAULT_UNKNOWN_COOLDOWN_MINUTES,
  DEFAULT_UNKNOWN_MAX_PER_HOUR,
  readUnknownRules,
} from './videoPlateUnknownRules.js';

/** Fenêtre pendant laquelle deux lectures identiques ne font qu'une ligne. */
export const PLATE_DEDUP_WINDOW_MS = 30_000;

/** Délai par défaut avant une nouvelle alerte pour la même plaque inconnue. */
export const UNKNOWN_ALERT_COOLDOWN_MS = DEFAULT_UNKNOWN_COOLDOWN_MINUTES * 60_000;

/** Plafond par défaut des alertes de plaques inconnues par heure. */
export const UNKNOWN_ALERT_MAX_PER_HOUR = DEFAULT_UNKNOWN_MAX_PER_HOUR;

/** Plaque récente : AB-123-CD. */
const SIV_PATTERN = /^[A-Z]{2}\d{3}[A-Z]{2}$/;
/** Ancienne plaque : 1234 AB 75, puis 123 ABC 75. */
const FNI_PATTERN = /^\d{1,4}[A-Z]{2,3}\d{2}$/;

/** Sources acceptées pour une lecture. */
export const PLATE_SOURCES = ['live', 'clip', 'manual'];

/** Texte de plaque sans espace ni tiret, en majuscules. */
export function normalizePlate(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Genre de plaque : 'siv' (AB-123-CD), 'fni' (ancienne), ou null. */
export function plateKind(value) {
  const text = normalizePlate(value);
  if (SIV_PATTERN.test(text)) return 'siv';
  if (FNI_PATTERN.test(text)) return 'fni';
  return null;
}

/** Vrai si la forme est une plaque française connue. */
export function isValidPlate(value) {
  return plateKind(value) !== null;
}

/** Forme lisible : AB-123-CD, ou 1234 AB 75 pour une ancienne plaque. */
export function formatPlate(value) {
  const text = normalizePlate(value);
  const kind = plateKind(text);
  if (kind === 'siv') return `${text.slice(0, 2)}-${text.slice(2, 5)}-${text.slice(5)}`;
  if (kind === 'fni') {
    const parts = /^(\d{1,4})([A-Z]{2,3})(\d{2})$/.exec(text);
    return `${parts[1]} ${parts[2]} ${parts[3]}`;
  }
  return text;
}

/**
 * Alerte de suivi active sur cette plaque. Rend faux si la table des fiches
 * n'existe pas encore.
 */
function alertActive(db, plate) {
  try {
    const row = db.prepare('SELECT alert FROM video_plate_marks WHERE plate = ?').get(plate);
    return Boolean(row?.alert);
  } catch {
    return false;
  }
}

/** Vrai si la plaque a déjà une fiche (nom, véhicule ou suivi). */
function plateHasMark(db, plate) {
  try {
    return Boolean(db.prepare('SELECT 1 FROM video_plate_marks WHERE plate = ?').get(plate));
  } catch {
    return false;
  }
}

/** Vrai si la plaque est une immatriculation du parc. */
function plateInPark(db, plate) {
  try {
    const rows = db.prepare('SELECT registration FROM vehicles').all();
    return rows.some((row) => normalizePlate(row.registration) === plate);
  } catch {
    return false;
  }
}

/**
 * Range une vue de plaque pour l'écran (table `video_plate_alerts`).
 * `kind` vaut 'watch' pour une plaque suivie, 'unknown' pour une plaque
 * absente du parc. Rend le genre d'alerte créée, ou null.
 * Hors des plages choisies, rien n'est créé. Une table absente ne casse rien.
 */
function notePlateAlert(db, { plate, cameraId, image, detectedAt, kind }) {
  // Le genre est vérifié avant tout : une valeur brute ne passe pas.
  const alertKind = checkAlertWindowKind(kind);
  try {
    // Plaques suivies et plaques inconnues ont leurs propres plages horaires.
    if (!alertWindowOpen(db, new Date(detectedAt), alertKind)) return null;
    // Une plaque inconnue qui repasse ne crée pas une alerte par lecture.
    if (alertKind === 'unknown') {
      // Plafond et délai se règlent depuis l'écran des plaques.
      const rules = readUnknownRules(db);
      const since = new Date(
        new Date(detectedAt).getTime() - rules.cooldownMinutes * 60_000,
      ).toISOString();
      // Seules les alertes de plaques inconnues comptent : une alerte de
      // suivi sur la même plaque ne bloque pas l'alerte inconnue.
      const recent = db
        .prepare(
          `SELECT id FROM video_plate_alerts
           WHERE plate = ? AND kind = 'unknown' AND detected_at >= ?
           LIMIT 1`,
        )
        .get(plate, since);
      if (recent) return null;
      // Plafond : la nuit, des plaques différentes ne font pas une avalanche.
      const hourAgo = new Date(new Date(detectedAt).getTime() - 60 * 60_000).toISOString();
      const count = db
        .prepare(
          `SELECT COUNT(*) AS n FROM video_plate_alerts
           WHERE kind = 'unknown' AND detected_at >= ? AND detected_at <= ?`,
        )
        .get(hourAgo, detectedAt).n;
      if (count >= rules.maxPerHour) {
        // L'écran doit dire qu'une plaque est passée sans alerte.
        noteBlockedPlateAlert(db, detectedAt);
        return null;
      }
    }
    db.prepare(
      `INSERT INTO video_plate_alerts (plate, camera_id, image, kind, detected_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(plate, cameraId, image, alertKind, detectedAt, new Date().toISOString());
    return alertKind;
  } catch {
    return null;
  }
}

/** Deux lectures de la même plaque, à `windowMs` près, ne font qu'une ligne. */
export function isPlateMergeWindow(previousAt, now, windowMs = PLATE_DEDUP_WINDOW_MS) {
  const previous = new Date(previousAt).getTime();
  const current = new Date(now).getTime();
  if (!Number.isFinite(previous) || !Number.isFinite(current)) return false;
  return Math.abs(current - previous) <= windowMs;
}

/**
 * Range une lecture de plaque, ou la fusionne avec la ligne proche.
 * Rend `{ created, duplicate, id, plate }`.
 * Lève une erreur si la caméra ou la forme de plaque ne va pas.
 */
export function recordPlate(db, read = {}, windowMs = PLATE_DEDUP_WINDOW_MS) {
  const cameraId = Number.parseInt(read.cameraId ?? read.camera_id, 10);
  if (!Number.isInteger(cameraId) || cameraId <= 0) throw new Error('Caméra invalide');

  const plate = normalizePlate(read.plate);
  if (!isValidPlate(plate)) throw new Error('Forme de plaque inconnue');

  const rawAt = read.detectedAt ?? read.detected_at;
  const detectedAt = rawAt ? new Date(rawAt) : new Date();
  if (Number.isNaN(detectedAt.getTime())) throw new Error('Heure de lecture invalide');

  const rawScore = Number(read.score);
  const score = Number.isFinite(rawScore) ? Math.min(Math.max(rawScore, 0), 1) : null;
  const image = read.image ? String(read.image).slice(0, 255) : null;
  const rawVehicle = Number.parseInt(read.vehicleId ?? read.vehicle_id, 10);
  const vehicleId = Number.isInteger(rawVehicle) && rawVehicle > 0 ? rawVehicle : null;
  const source = PLATE_SOURCES.includes(read.source) ? read.source : 'live';
  // Notifications coupees pour cette camera : la lecture est rangee sans alerte.
  const notify = read.notify !== false;
  const seenAt = new Date().toISOString();
  const detectedIso = detectedAt.toISOString();

  const previous = db
    .prepare(
      `SELECT id FROM video_plates
       WHERE camera_id = ? AND plate = ? AND detected_at >= ?
       ORDER BY detected_at DESC LIMIT 1`,
    )
    .get(cameraId, plate, new Date(detectedAt.getTime() - windowMs).toISOString());

  if (previous) {
    db.prepare(
      `UPDATE video_plates
       SET hits = hits + 1, seen_at = ?, score = COALESCE(?, score), image = COALESCE(?, image)
       WHERE id = ?`,
    ).run(seenAt, score, image, previous.id);
    const followed = notify && alertActive(db, plate);
    return {
      created: false,
      duplicate: true,
      id: previous.id,
      plate: formatPlate(plate),
      // Même forme que la branche création : alert et alertKind vont ensemble.
      alert: followed,
      alertKind: followed ? 'watch' : null,
    };
  }

  const info = db
    .prepare(
      `INSERT INTO video_plates
         (camera_id, plate, score, image, vehicle_id, detected_at, seen_at, hits, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(cameraId, plate, score, image, vehicleId, detectedIso, seenAt, source);

  // Une plaque suivie est notée pour l'écran. Une plaque absente du parc
  // l'est aussi, mais seulement hors des horaires de bureau.
  // Une plaque suivie donne une alerte de suivi. Une plaque qui a déjà une
  // fiche n'est pas inconnue. Sinon, seule une plaque absente du parc compte.
  let wanted = null;
  if (!notify) wanted = null;
  else if (alertActive(db, plate)) wanted = 'watch';
  else if (!plateHasMark(db, plate) && !plateInPark(db, plate)) wanted = 'unknown';
  const alertKind = wanted
    ? notePlateAlert(db, {
        plate,
        cameraId,
        image,
        detectedAt: detectedIso,
        // Genre validé ici aussi : seuls watch et unknown passent.
        kind: checkAlertWindowKind(wanted),
      })
    : null;

  return {
    created: true,
    duplicate: false,
    id: Number(info.lastInsertRowid),
    plate: formatPlate(plate),
    alert: Boolean(alertKind),
    alertKind,
  };
}
