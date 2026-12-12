// ═══════════════════════════════════════════════════════════════
// videoPlateAlertBlocks.js — Plaques inconnues bloquées par le plafond
// ═══════════════════════════════════════════════════════════════
// Le plafond horaire des alertes de plaques inconnues arrête les alertes.
// Ce compteur garde combien de plaques sont passées sans alerte, pour que
// l'écran puisse le dire.

/** Table du compteur, une ligne par heure. */
export function ensurePlateAlertBlocksTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS video_plate_alert_blocks (
    hour_key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    last_at TEXT
  )`);
}

/** Note une plaque inconnue bloquée par le plafond. Rend la clé d'heure. */
export function noteBlockedPlateAlert(db, at = new Date().toISOString()) {
  ensurePlateAlertBlocksTable(db);
  const hourKey = at.slice(0, 13);
  db.prepare(
    `INSERT INTO video_plate_alert_blocks (hour_key, count, last_at)
     VALUES (?, 1, ?)
     ON CONFLICT(hour_key) DO UPDATE SET count = count + 1, last_at = excluded.last_at`,
  ).run(hourKey, at);
  // Les heures anciennes ne servent plus.
  const old = new Date(new Date(at).getTime() - 48 * 60 * 60_000).toISOString().slice(0, 13);
  db.prepare('DELETE FROM video_plate_alert_blocks WHERE hour_key < ?').run(old);
  return hourKey;
}

/** Nombre de plaques inconnues bloquées pendant l'heure de `at`. */
export function countBlockedPlateAlerts(db, at = new Date().toISOString()) {
  try {
    const row = db
      .prepare('SELECT count FROM video_plate_alert_blocks WHERE hour_key = ?')
      .get(at.slice(0, 13));
    return row?.count || 0;
  } catch {
    return 0;
  }
}
