import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import Database from 'better-sqlite3';

import { runTaskClientSectionsMigration } from '../../apps/api/migrations/task-client-sections-v1.js';

function createLegacyDb({ withClientSections = false } = {}) {
  const db = new Database(':memory:');
  const sectionList = withClientSections
    ? "'rdv', 'courses', 'manual', 'retrait_client', 'retour_client'"
    : "'rdv', 'courses', 'manual'";
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE persons (id INTEGER PRIMARY KEY);
    CREATE TABLE dynamic_display_events (id TEXT PRIMARY KEY);
    CREATE TABLE affaire_operations (id INTEGER PRIMARY KEY);
    CREATE TABLE reservations (id TEXT PRIMARY KEY);
    CREATE TABLE task_assignments (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      section TEXT NOT NULL DEFAULT 'manual' CHECK(section IN (${sectionList})),
      title TEXT,
      reservation_id INTEGER,
      location_address TEXT,
      affaire_num TEXT,
      deleted_at TEXT
    );
    CREATE INDEX idx_ta_date ON task_assignments(date);
    CREATE INDEX idx_ta_reservation ON task_assignments(reservation_id);
    CREATE TRIGGER trg_ta_guard
    BEFORE UPDATE OF title ON task_assignments
    FOR EACH ROW
    WHEN NEW.title = 'interdit'
    BEGIN
      SELECT RAISE(ABORT, 'titre interdit');
    END;
    INSERT INTO reservations (id) VALUES
      ('1769494664734.30'),
      ('1770906829599.0.6925045797004205'),
      ('1768406511795.59');
  `);
  const insert = db.prepare(
    'INSERT INTO task_assignments (id, date, section, title, reservation_id) VALUES (?, ?, ?, ?, ?)',
  );
  insert.run('t-numeric-decimal', '2026-12-16', 'manual', 'Retrait', '1769494664734.30');
  insert.run('t-numeric-simple', '2026-12-16', 'manual', 'Retour', '1768406511795.59');
  insert.run(
    't-text-multidot',
    '2026-12-16',
    'manual',
    'Multi',
    '1770906829599.0.6925045797004205',
  );
  insert.run('t-orphan', '2026-12-16', 'manual', 'Orphelin', 99999.5);
  insert.run('t-null', '2026-12-16', 'manual', 'Sans', null);
  return db;
}

function readSchemaObjects(db) {
  return db
    .prepare(
      `SELECT type, name, sql FROM sqlite_master
       WHERE tbl_name = 'task_assignments'
         AND type IN ('index', 'trigger')
         AND sql IS NOT NULL
       ORDER BY type, name`,
    )
    .all();
}

function assertMigratedDb(db) {
  const column = db.pragma('table_info(task_assignments)').find((c) => c.name === 'reservation_id');
  assert.equal(column.type.toUpperCase(), 'TEXT');

  const rows = db
    .prepare(
      'SELECT id, reservation_id, typeof(reservation_id) AS storage FROM task_assignments ORDER BY id',
    )
    .all();
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));

  assert.equal(byId['t-numeric-decimal'].reservation_id, '1769494664734.30');
  assert.equal(byId['t-numeric-decimal'].storage, 'text');
  assert.equal(byId['t-numeric-simple'].reservation_id, '1768406511795.59');
  assert.equal(byId['t-numeric-simple'].storage, 'text');
  assert.equal(byId['t-text-multidot'].reservation_id, '1770906829599.0.6925045797004205');
  assert.equal(byId['t-text-multidot'].storage, 'text');
  assert.equal(byId['t-orphan'].reservation_id, '99999.5');
  assert.equal(byId['t-orphan'].storage, 'text');
  assert.equal(byId['t-null'].reservation_id, null);
  assert.equal(byId['t-null'].storage, 'null');

  const objects = readSchemaObjects(db);
  assert.ok(objects.some((o) => o.type === 'index' && o.name === 'idx_ta_date'));
  assert.ok(objects.some((o) => o.type === 'index' && o.name === 'idx_ta_reservation'));
  assert.ok(objects.some((o) => o.type === 'trigger' && o.name === 'trg_ta_guard'));
  assert.throws(
    () =>
      db
        .prepare("UPDATE task_assignments SET title = 'interdit' WHERE id = ?")
        .run('t-numeric-decimal'),
    /titre interdit/,
  );
}

describe('migration task_assignments — sections client et reservation_id texte', () => {
  it('convertit reservation_id en texte, restaure les identifiants numériques et garde index et triggers', () => {
    const db = createLegacyDb();
    try {
      const beforeColumn = db
        .pragma('table_info(task_assignments)')
        .find((c) => c.name === 'reservation_id');
      assert.equal(beforeColumn.type.toUpperCase(), 'INTEGER');
      const beforeTypes = Object.fromEntries(
        db
          .prepare('SELECT id, typeof(reservation_id) AS storage FROM task_assignments')
          .all()
          .map((row) => [row.id, row.storage]),
      );
      assert.equal(beforeTypes['t-numeric-decimal'], 'real');
      assert.equal(beforeTypes['t-text-multidot'], 'text');
      const beforeObjects = readSchemaObjects(db);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_assignments').get().n, 5);

      runTaskClientSectionsMigration(db);

      assertMigratedDb(db);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM task_assignments').get().n, 5);
      assert.deepEqual(
        readSchemaObjects(db).map(({ type, name }) => ({ type, name })),
        beforeObjects.map(({ type, name }) => ({ type, name })),
      );
      const tableSql = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task_assignments'")
        .get().sql;
      assert.ok(tableSql.includes("'retrait_client'"));
      assert.ok(tableSql.includes("'retour_client'"));
    } finally {
      db.close();
    }
  });

  it('convertit encore reservation_id quand les sections client existent déjà et reste idempotente', () => {
    const db = createLegacyDb({ withClientSections: true });
    try {
      const beforeObjects = readSchemaObjects(db);

      runTaskClientSectionsMigration(db);
      assertMigratedDb(db);

      assert.doesNotThrow(() => runTaskClientSectionsMigration(db));
      assertMigratedDb(db);
      assert.deepEqual(
        readSchemaObjects(db).map(({ type, name }) => ({ type, name })),
        beforeObjects.map(({ type, name }) => ({ type, name })),
      );
    } finally {
      db.close();
    }
  });
});
