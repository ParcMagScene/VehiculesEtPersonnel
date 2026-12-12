// ═══════════════════════════════════════════════════════════════
// videoPlateMarks.js — Fiche d'une plaque lue
// ═══════════════════════════════════════════════════════════════
// Une plaque lue est comparée au parc de véhicules eM@g
// (`vehicles.registration`). Si elle est reconnue, l'écran montre le nom et la
// photo du véhicule. Sinon l'écran propose trois choses, gardées dans
// `video_plate_marks` : enregistrer un véhicule et l'attribuer à un
// utilisateur, attribuer une fiche (« Livreur UPS », « VL 20m3 »), activer une
// alerte de suivi.

import { formatPlate, normalizePlate } from './videoPlates.js';

/** Longueur maximale d'un texte de fiche. */
export const PLATE_LABEL_MAX = 60;

/** Type donné à un véhicule créé depuis une plaque lue. */
export const PLATE_VEHICLE_TYPE = 'Véhicule extérieur';

/** Table des fiches : une ligne par plaque, créée si besoin. */
export function ensurePlateMarksTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS video_plate_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plate TEXT NOT NULL UNIQUE,
    label TEXT,
    vehicle_id TEXT,
    user_id INTEGER,
    alert INTEGER NOT NULL DEFAULT 0,
    alert_at TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
}

/**
 * Vues des plaques suivies : une ligne par passage, pour l'écran.
 * `ack_at` garde l'heure où quelqu'un a vu l'alerte.
 */
export function ensurePlateAlertsTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS video_plate_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plate TEXT NOT NULL,
    camera_id INTEGER,
    image TEXT,
    kind TEXT NOT NULL DEFAULT 'watch',
    detected_at TEXT NOT NULL,
    ack_at TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  // Bases déjà créées : la colonne arrive par ALTER.
  const columns = db.prepare('PRAGMA table_info(video_plate_alerts)').all();
  if (!columns.some((column) => column.name === 'kind')) {
    db.exec("ALTER TABLE video_plate_alerts ADD COLUMN kind TEXT NOT NULL DEFAULT 'watch'");
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_video_plate_alerts_ack ON video_plate_alerts (ack_at, detected_at)',
  );
}

/** Alertes de suivi, les plus récentes d'abord. */
export function listPlateAlerts(db, { limit = 50, unreadOnly = true } = {}) {
  const max = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
  const rows = db
    .prepare(
      `SELECT id, plate, camera_id, image, kind, detected_at, ack_at
       FROM video_plate_alerts
       WHERE (? = 0 OR ack_at IS NULL)
       ORDER BY detected_at DESC
       LIMIT ?`,
    )
    .all(unreadOnly ? 1 : 0, max);

  // Les noms de caméras viennent d'une seconde lecture : une base sans table
  // `cameras` (tests) reste lisible.
  const names = new Map();
  try {
    for (const camera of db.prepare('SELECT id, name FROM cameras').all()) {
      names.set(camera.id, camera.name);
    }
  } catch {
    /* pas de noms : la caméra s'affiche par son numéro */
  }

  return rows.map((row) => ({
    id: row.id,
    plate: formatPlate(row.plate),
    plateRaw: row.plate,
    cameraId: row.camera_id,
    cameraName: names.get(row.camera_id) || null,
    image: row.image || null,
    // 'watch' : plaque suivie ; 'unknown' : plaque absente du parc.
    kind: row.kind === 'unknown' ? 'unknown' : 'watch',
    detectedAt: row.detected_at,
    ackAt: row.ack_at || null,
  }));
}

/** Nombre d'alertes pas encore vues. */
export function countPlateAlerts(db) {
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM video_plate_alerts WHERE ack_at IS NULL').get().n;
  } catch {
    return 0;
  }
}

/** Marque une alerte comme vue. Rend le nombre de lignes changées. */
export function ackPlateAlert(db, id, at = new Date().toISOString()) {
  const wanted = Number.parseInt(id, 10);
  if (!Number.isInteger(wanted) || wanted <= 0) throw new Error('Alerte invalide');
  return db
    .prepare('UPDATE video_plate_alerts SET ack_at = ? WHERE id = ? AND ack_at IS NULL')
    .run(at, wanted).changes;
}

/** Marque toutes les alertes comme vues. */
export function ackAllPlateAlerts(db, at = new Date().toISOString()) {
  return db.prepare('UPDATE video_plate_alerts SET ack_at = ? WHERE ack_at IS NULL').run(at)
    .changes;
}

/** Texte de fiche : espaces réduits, longueur bornée, vide devient null. */
export function cleanLabel(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, ' ').trim().slice(0, PLATE_LABEL_MAX).trim();
  return text || null;
}

/** Petit résumé d'un véhicule du parc, pour l'écran. */
function vehicleSummary(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type || null,
    registration: formatPlate(row.registration),
    photo: row.photo || null,
    brand: row.brand || null,
    model: row.model || null,
    assignedTo: row.assigned_to ?? null,
  };
}

/** Parc indexé par plaque normalisée : `Map` plaque -> véhicule. */
export function parkIndex(db) {
  const map = new Map();
  const rows = db
    .prepare('SELECT id, name, type, registration, photo, brand, model, assigned_to FROM vehicles')
    .all();
  for (const row of rows) {
    const key = normalizePlate(row.registration);
    if (key && !map.has(key)) map.set(key, vehicleSummary(row));
  }
  return map;
}

/** Véhicule du parc dont l'immatriculation correspond à la plaque, ou null. */
export function findParkVehicle(db, plate) {
  const wanted = normalizePlate(plate);
  if (!wanted) return null;
  return parkIndex(db).get(wanted) || null;
}

/** Fiche d'une plaque, ou null si la plaque n'a pas encore de fiche. */
export function getPlateMark(db, plate) {
  const wanted = normalizePlate(plate);
  if (!wanted) return null;
  const row = db.prepare('SELECT * FROM video_plate_marks WHERE plate = ?').get(wanted);
  if (!row) return null;
  return {
    plate: formatPlate(row.plate),
    label: row.label || null,
    vehicleId: row.vehicle_id || null,
    userId: row.user_id ?? null,
    alert: Boolean(row.alert),
    alertAt: row.alert_at || null,
  };
}

/**
 * Range une fiche de plaque. Seuls les champs présents dans `patch` changent :
 * `label`, `vehicleId`, `userId`, `alert`.
 */
export function setPlateMark(db, plate, patch = {}) {
  const wanted = normalizePlate(plate);
  if (!wanted) throw new Error('Plaque invalide');

  const current = db.prepare('SELECT * FROM video_plate_marks WHERE plate = ?').get(wanted);
  const now = new Date().toISOString();

  const label = patch.label === undefined ? (current?.label ?? null) : cleanLabel(patch.label);
  const vehicleId =
    patch.vehicleId === undefined
      ? (current?.vehicle_id ?? null)
      : patch.vehicleId
        ? String(patch.vehicleId)
        : null;

  let userId = current?.user_id ?? null;
  if (patch.userId !== undefined) {
    const parsed = Number.parseInt(patch.userId, 10);
    userId = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  const alert = patch.alert === undefined ? (current?.alert ? 1 : 0) : patch.alert ? 1 : 0;
  const alertAt = alert ? current?.alert_at || now : null;

  if (current) {
    db.prepare(
      `UPDATE video_plate_marks
       SET label = ?, vehicle_id = ?, user_id = ?, alert = ?, alert_at = ?, updated_at = ?
       WHERE plate = ?`,
    ).run(label, vehicleId, userId, alert, alertAt, now, wanted);
  } else {
    db.prepare(
      `INSERT INTO video_plate_marks
         (plate, label, vehicle_id, user_id, alert, alert_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(wanted, label, vehicleId, userId, alert, alertAt, now, now);
  }

  return getPlateMark(db, wanted);
}

/**
 * Enregistre le véhicule dans le parc et le lie à la plaque.
 * Rend `{ vehicle, mark }`. Lève une erreur si la plaque est déjà au parc.
 */
export function attachVehicle(db, plate, options = {}) {
  const wanted = normalizePlate(plate);
  if (!wanted) throw new Error('Plaque invalide');
  if (findParkVehicle(db, wanted)) throw new Error('Ce véhicule est déjà dans le parc');

  const registration = formatPlate(wanted);
  const name = String(options.name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const label = cleanLabel(options.label);
  const userId = Number.parseInt(options.userId, 10);
  // `vehicles.assigned_to` pointe sur la table `persons` : l'utilisateur de
  // l'application est gardé dans la fiche de la plaque.
  const owner = Number.isInteger(userId) && userId > 0 ? userId : null;
  if (owner !== null) {
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(owner);
    if (!user) throw new Error('Utilisateur inconnu');
  }
  const createdBy = Number.parseInt(options.createdBy, 10);
  const vehicleId = registration;

  try {
    db.prepare(
      `INSERT INTO vehicles (id, name, type, registration, comment, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      vehicleId,
      name || `Véhicule ${registration}`,
      label || PLATE_VEHICLE_TYPE,
      registration,
      `Créé depuis les plaques lues (caméras eM@g) : ${registration}`,
      Number.isInteger(createdBy) && createdBy > 0 ? createdBy : null,
    );
  } catch (error) {
    throw new Error(`Véhicule non enregistré (${error.message})`, { cause: error });
  }

  setPlateMark(db, wanted, { vehicleId, label, userId: owner });

  return { vehicle: findParkVehicle(db, wanted), mark: getPlateMark(db, wanted) };
}

/** Vrai si une alerte de suivi est active sur cette plaque. */
export function plateAlert(db, plate) {
  const wanted = normalizePlate(plate);
  if (!wanted) return false;
  try {
    const row = db.prepare('SELECT alert FROM video_plate_marks WHERE plate = ?').get(wanted);
    return Boolean(row?.alert);
  } catch {
    return false;
  }
}
