import logger from '../../logger.js';

/**
 * Renumérotation d'une affaire.
 *
 * Le numéro d'affaire (`AF12345`) est une clé métier recopiée en texte dans
 * beaucoup de tables : tâches, réservations, BL importés, commandes, devis,
 * écrans, incidents. Les clés numériques (`*_ref_id`, `affaire_id` entier)
 * pointent sur `affaires.id` et ne bougent pas.
 *
 * `renameAffaireNumber` réécrit toutes ces copies quand le numéro change,
 * dans une seule transaction : rien ne doit rester sur l'ancien numéro.
 *
 * La comparaison ignore la casse et les espaces, comme les lectures
 * (`UPPER(TRIM(...))`) : « af32512 » et « AF32512 » désignent la même affaire.
 */

/** Colonnes texte qui portent le numéro d'affaire : [table, colonne]. */
const AFFAIRE_NUMBER_COLUMNS = [
  ['task_assignments', 'affaire_num'],
  ['bl_imports', 'affaire_id'],
  ['dynamic_display_events', 'affaire_id'],
  ['orders', 'affaire_id'],
  ['order_items', 'source_affaire_id'],
  ['quotes', 'affaire_id'],
  ['equipment_assignments', 'affaire_id'],
  ['material_requests', 'affaire_id'],
  ['missions', 'affaire'],
  ['trip_pauses', 'affaire'],
  ['reservations', 'affaire'],
  ['tracking_incident_tickets', 'affaire_num'],
];

/** Tables dont la clé primaire est le numéro, avec les colonnes à conserver. */
const NUMBER_KEY_TABLES = [
  ['planning_affaire_status', ['status', 'updated_at']],
  ['planning_hidden_affaires', ['hidden_at']],
];

/** Colonnes présentes dans une table (ensemble vide si la table n'existe pas). */
function tableColumns(db, table) {
  try {
    return new Set(
      db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((column) => column.name),
    );
  } catch {
    return new Set();
  }
}

/** Réécrit le numéro dans les tableaux JSON `reservations.affaires`. */
function renameReservationLists(db, key, to, counts) {
  const columns = tableColumns(db, 'reservations');
  if (!columns.has('affaires')) return;

  const rows = db
    .prepare("SELECT id, affaires FROM reservations WHERE affaires LIKE ? AND affaires <> '[]'")
    .all(`%${key}%`);
  const update = db.prepare('UPDATE reservations SET affaires = ? WHERE id = ?');

  for (const row of rows) {
    let list;
    try {
      list = JSON.parse(row.affaires);
    } catch {
      continue;
    }
    if (!Array.isArray(list)) continue;

    let touched = false;
    const next = list.map((value) => {
      if (typeof value !== 'string' || value.trim().toUpperCase() !== key) return value;
      touched = true;
      return to;
    });
    if (!touched) continue;

    update.run(JSON.stringify(next), row.id);
    counts.reservations = (counts.reservations || 0) + 1;
  }
}

/**
 * Déplace une ligne dont la clé primaire est le numéro.
 * Si le nouveau numéro a déjà sa ligne, elle est gardée telle quelle.
 */
function moveNumberKeyRow(db, table, extraColumns, key, to, counts) {
  const columns = tableColumns(db, table);
  if (!columns.has('numero_affaire')) return;

  const row = db.prepare(`SELECT * FROM ${table} WHERE UPPER(TRIM(numero_affaire)) = ?`).get(key);
  if (!row) return;

  const kept = extraColumns.filter((column) => columns.has(column) && row[column] !== undefined);
  const list = ['numero_affaire', ...kept];
  db.prepare(
    `INSERT INTO ${table} (${list.join(', ')})
     VALUES (${list.map(() => '?').join(', ')})
     ON CONFLICT(numero_affaire) DO NOTHING`,
  ).run(to, ...kept.map((column) => row[column]));

  db.prepare(`DELETE FROM ${table} WHERE numero_affaire = ?`).run(row.numero_affaire);
  counts[table] = (counts[table] || 0) + 1;
}

/**
 * Réécrit le numéro `oldNumber` en `newNumber` partout où il est stocké.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ oldNumber?: string, newNumber?: string }} params
 * @returns {Record<string, number>} nombre de lignes modifiées par table
 */
export function renameAffaireNumber(db, { oldNumber, newNumber } = {}) {
  const from = typeof oldNumber === 'string' ? oldNumber.trim() : '';
  const to = typeof newNumber === 'string' ? newNumber.trim() : '';
  const counts = {};
  if (!db || !from || !to || from.toUpperCase() === to.toUpperCase()) return counts;

  const key = from.toUpperCase();

  const run = db.transaction(() => {
    for (const [table, column] of AFFAIRE_NUMBER_COLUMNS) {
      if (!tableColumns(db, table).has(column)) continue;
      const changes = db
        .prepare(`UPDATE ${table} SET ${column} = ? WHERE UPPER(TRIM(${column})) = ?`)
        .run(to, key).changes;
      if (changes) counts[table] = (counts[table] || 0) + changes;
    }

    renameReservationLists(db, key, to, counts);

    // Incident de suivi : le libellé peut être le numéro lui-même.
    if (tableColumns(db, 'tracking_incident_tickets').has('affaire_name')) {
      db.prepare(
        'UPDATE tracking_incident_tickets SET affaire_name = ? WHERE UPPER(TRIM(affaire_name)) = ?',
      ).run(to, key);
    }

    for (const [table, extraColumns] of NUMBER_KEY_TABLES) {
      moveNumberKeyRow(db, table, extraColumns, key, to, counts);
    }
  });

  try {
    run();
  } catch (error) {
    logger.error(`Renumérotation affaire ${from} → ${to} : ${error.message}`);
    throw error;
  }

  const details = Object.entries(counts)
    .map(([table, count]) => `${table} ${count}`)
    .join(', ');
  logger.info(`Affaire ${from} → ${to} : ${details || 'aucune ligne liée'}`);
  return counts;
}
