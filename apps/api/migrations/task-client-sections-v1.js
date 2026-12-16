// ═══════════════════════════════════════════════════════════════
// apps/api/migrations/task-client-sections-v1.js
// Migration idempotente — ajoute les sections « Retrait Client » et
// « Retour Client » au CHECK de task_assignments et harmonise
// reservation_id en TEXT.
//
// SQLite ne permet pas de modifier un CHECK ou le type d'une colonne :
// la table est reconstruite en conservant toutes les colonnes, les index
// et les triggers existants. Les identifiants de réservation stockés en
// nombre sont restaurés depuis reservations.id quand c'est possible.
// ═══════════════════════════════════════════════════════════════

import logger from '../logger.js';

const CLIENT_SECTIONS = ['retrait_client', 'retour_client'];

export function runTaskClientSectionsMigration(db) {
  try {
    const tableDef = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='task_assignments'")
      .get();
    if (!tableDef || typeof tableDef.sql !== 'string') return;
    const hasClientSections = CLIENT_SECTIONS.every((section) =>
      tableDef.sql.includes(`'${section}'`),
    );
    const reservationCol = db
      .pragma('table_info(task_assignments)')
      .find((c) => c.name === 'reservation_id');
    const reservationIsText =
      !!reservationCol &&
      String(reservationCol.type || '')
        .trim()
        .toUpperCase() === 'TEXT';
    if (hasClientSections && reservationIsText) return;

    const foreignKeysOn = db.pragma('foreign_keys', { simple: true });
    if (foreignKeysOn) db.pragma('foreign_keys = OFF');

    const migrate = db.transaction(() => {
      const schemaObjects = db
        .prepare(
          `SELECT sql FROM sqlite_master
           WHERE tbl_name = 'task_assignments'
             AND type IN ('index', 'trigger')
             AND sql IS NOT NULL`,
        )
        .all();
      db.exec('DROP VIEW IF EXISTS v_db_audit_task_assignments_reservation_orphans');
      db.exec(`
        CREATE TABLE task_assignments_new (
          id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
          display_event_id TEXT REFERENCES dynamic_display_events(id) ON DELETE SET NULL,
          person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
          date TEXT NOT NULL,
          period TEXT CHECK(period IN ('AM', 'PM') OR period IS NULL),
          time TEXT,
          end_time TEXT,
          section TEXT NOT NULL DEFAULT 'manual' CHECK(section IN (
            'rdv', 'prep_locations', 'prep_prestations', 'prep_ventes', 'prep_installations',
            'prep_tournees',
            'chargement', 'depart', 'enlevement', 'retour', 'recuperation',
            'retrait_client', 'retour_client', 'installation',
            'evenements', 'taches_prioritaires', 'taches_secondaires', 'courses', 'manual',
            'montage', 'demontage', 'intervention'
          )),
          title TEXT,
          notes TEXT DEFAULT '',
          source_type TEXT DEFAULT 'manual' CHECK(source_type IN ('display_event', 'manual', 'google_event', 'ical_event', 'affaire', 'recurring')),
          source_id TEXT,
          google_event_title TEXT,
          affaire_num TEXT,
          status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'done', 'cancelled')),
          visible INTEGER DEFAULT 1,
          reservation_id TEXT,
          location_address TEXT,
          location_lat REAL,
          location_lng REAL,
          created_by INTEGER REFERENCES users(id),
          created_at TEXT DEFAULT (datetime('now')),
          modified_by INTEGER,
          modified_at TEXT,
          deleted_at TEXT,
          all_day INTEGER DEFAULT 0,
          client_name TEXT,
          operation_id INTEGER REFERENCES affaire_operations(id) ON DELETE SET NULL,
          completed_by INTEGER REFERENCES users(id),
          completed_at TEXT
        )
      `);
      const oldCols = db.pragma('table_info(task_assignments)').map((c) => c.name);
      const newCols = db.pragma('table_info(task_assignments_new)').map((c) => c.name);
      const commonCols = oldCols.filter((c) => newCols.includes(c));
      const columnList = commonCols.map((col) => `"${col}"`).join(', ');
      db.exec(
        `INSERT INTO task_assignments_new (${columnList}) SELECT ${columnList} FROM task_assignments`,
      );
      if (commonCols.includes('reservation_id')) {
        // Les identifiants stockés en nombre peuvent avoir perdu une décimale
        // finale (ex. « .30 » devenu « .3 »). On restaure l'identifiant exact
        // depuis reservations.id avant de renommer la table.
        const reservations = db.prepare('SELECT id FROM reservations').all();
        const exactIds = new Set(reservations.map((r) => String(r.id)));
        const numericIds = new Map();
        for (const { id } of reservations) {
          const textId = String(id);
          if (textId.split('.').length > 2) continue;
          const numeric = Number(textId);
          if (Number.isFinite(numeric) && !numericIds.has(String(numeric))) {
            numericIds.set(String(numeric), textId);
          }
        }
        const rows = db
          .prepare(
            'SELECT id, reservation_id FROM task_assignments_new WHERE reservation_id IS NOT NULL',
          )
          .all();
        const updateReservation = db.prepare(
          'UPDATE task_assignments_new SET reservation_id = ? WHERE id = ?',
        );
        for (const row of rows) {
          const current = String(row.reservation_id);
          if (exactIds.has(current)) continue;
          const recovered = numericIds.get(String(Number(current)));
          if (recovered) updateReservation.run(recovered, row.id);
        }
      }
      db.exec('DROP TABLE task_assignments');
      db.exec('ALTER TABLE task_assignments_new RENAME TO task_assignments');
      for (const { sql } of schemaObjects) db.exec(sql);
      db.exec(`
        CREATE VIEW IF NOT EXISTS v_db_audit_task_assignments_reservation_orphans AS
        SELECT ta.*
        FROM task_assignments ta
        WHERE ta.reservation_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = ta.reservation_id)
      `);
    });
    try {
      migrate();
    } finally {
      if (foreignKeysOn) db.pragma('foreign_keys = ON');
    }
    if (!hasClientSections) {
      logger.info('✅ Sections retrait_client/retour_client ajoutées à task_assignments');
    }
    if (!reservationIsText) {
      logger.info('✅ task_assignments.reservation_id harmonisé en texte');
    }
  } catch (e) {
    logger.warn('Migration task_assignments (sections client / reservation_id):', e.message);
  }
}
