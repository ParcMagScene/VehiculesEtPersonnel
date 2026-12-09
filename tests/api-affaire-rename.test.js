#!/usr/bin/env node
/**
 * Tests — renumérotation d'une affaire (`renameAffaireNumber`).
 *
 * Une affaire peut changer de numéro (saisie erronée, renommage client). Le
 * numéro est recopié en texte dans beaucoup de tables : tâches, réservations,
 * BL, commandes, écrans, incidents, statut planning. Ces tests vérifient que
 * toutes ces copies suivent, sans toucher aux clés numériques.
 *
 * Base en mémoire : aucun serveur, aucun identifiant nécessaires.
 *
 * Usage : node --test tests/api-affaire-rename.test.js
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import Database from 'better-sqlite3';

import { renameAffaireNumber } from '../apps/api/services/planning/affaireRename.js';

const OLD = 'AF10001';
const NEW = 'AF20002';

function makeDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE task_assignments (id INTEGER PRIMARY KEY, affaire_num TEXT, deleted_at TEXT);
    CREATE TABLE reservations (id TEXT PRIMARY KEY, affaire TEXT, affaires TEXT, affaire_ref_id INTEGER);
    CREATE TABLE bl_imports (id TEXT PRIMARY KEY, affaire_id TEXT, affaire_ref_id INTEGER);
    CREATE TABLE dynamic_display_events (id TEXT PRIMARY KEY, affaire_id TEXT, affaire_ref_id INTEGER);
    CREATE TABLE orders (id INTEGER PRIMARY KEY, affaire_id TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, source_affaire_id TEXT);
    CREATE TABLE quotes (id INTEGER PRIMARY KEY, affaire_id TEXT);
    CREATE TABLE equipment_assignments (id INTEGER PRIMARY KEY, affaire_id TEXT);
    CREATE TABLE material_requests (id INTEGER PRIMARY KEY, affaire_id TEXT);
    CREATE TABLE missions (id INTEGER PRIMARY KEY, affaire TEXT, affaire_ref_id INTEGER);
    CREATE TABLE trip_pauses (id INTEGER PRIMARY KEY, affaire TEXT);
    CREATE TABLE tracking_incident_tickets (id INTEGER PRIMARY KEY, affaire_num TEXT, affaire_name TEXT);
    CREATE TABLE planning_affaire_status (numero_affaire TEXT PRIMARY KEY, status TEXT, updated_at TEXT);
    CREATE TABLE planning_hidden_affaires (numero_affaire TEXT PRIMARY KEY, hidden_at TEXT);
  `);

  db.prepare('INSERT INTO task_assignments (id, affaire_num) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO task_assignments (id, affaire_num) VALUES (2, ?)').run(`${OLD}OLD`);
  db.prepare('INSERT INTO reservations (id, affaire, affaires) VALUES (?, ?, ?)').run(
    'res1',
    OLD,
    '[]',
  );
  db.prepare('INSERT INTO reservations (id, affaire, affaires) VALUES (?, ?, ?)').run(
    'res2',
    'AF99999',
    JSON.stringify(['AF99999', OLD]),
  );
  db.prepare('INSERT INTO bl_imports (id, affaire_id) VALUES (?, ?)').run('bl1', OLD);
  db.prepare('INSERT INTO dynamic_display_events (id, affaire_id) VALUES (?, ?)').run('dde1', OLD);
  db.prepare('INSERT INTO orders (id, affaire_id) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO order_items (id, source_affaire_id) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO quotes (id, affaire_id) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO equipment_assignments (id, affaire_id) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO material_requests (id, affaire_id) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO missions (id, affaire) VALUES (1, ?)').run(OLD);
  db.prepare('INSERT INTO trip_pauses (id, affaire) VALUES (1, ?)').run(OLD);
  db.prepare(
    'INSERT INTO tracking_incident_tickets (id, affaire_num, affaire_name) VALUES (1, ?, ?)',
  ).run(OLD, OLD);
  db.prepare(
    "INSERT INTO planning_affaire_status (numero_affaire, status, updated_at) VALUES (?, 'done', '2026-01-01')",
  ).run(OLD);
  db.prepare(
    "INSERT INTO planning_hidden_affaires (numero_affaire, hidden_at) VALUES (?, '2026-01-01')",
  ).run(OLD);

  return db;
}

function count(db, sql, value) {
  return db.prepare(sql).get(value).n;
}

describe('Renumérotation d’une affaire', () => {
  it('suit le nouveau numéro dans toutes les tables texte', () => {
    const db = makeDb();
    const counts = renameAffaireNumber(db, { oldNumber: OLD, newNumber: NEW });

    assert.equal(
      count(db, 'SELECT COUNT(*) n FROM task_assignments WHERE affaire_num = ?', NEW),
      1,
      'la tâche de l’affaire reçoit le nouveau numéro',
    );
    assert.equal(
      count(db, 'SELECT COUNT(*) n FROM task_assignments WHERE affaire_num = ?', `${OLD}OLD`),
      1,
      'une tâche au numéro proche ne bouge pas',
    );
    for (const [table, column] of [
      ['bl_imports', 'affaire_id'],
      ['dynamic_display_events', 'affaire_id'],
      ['orders', 'affaire_id'],
      ['order_items', 'source_affaire_id'],
      ['quotes', 'affaire_id'],
      ['equipment_assignments', 'affaire_id'],
      ['material_requests', 'affaire_id'],
      ['missions', 'affaire'],
      ['trip_pauses', 'affaire'],
      ['tracking_incident_tickets', 'affaire_num'],
    ]) {
      assert.equal(
        count(db, `SELECT COUNT(*) n FROM ${table} WHERE ${column} = ?`, NEW),
        1,
        `${table}.${column} doit passer au nouveau numéro`,
      );
      assert.equal(
        count(db, `SELECT COUNT(*) n FROM ${table} WHERE ${column} = ?`, OLD),
        0,
        `${table}.${column} ne doit plus contenir l’ancien numéro`,
      );
    }
    assert.equal(counts.bl_imports, 1);
    db.close();
  });

  it('réécrit aussi le tableau JSON des réservations multi-affaires', () => {
    const db = makeDb();
    renameAffaireNumber(db, { oldNumber: OLD, newNumber: NEW });

    const rows = db.prepare('SELECT id, affaire, affaires FROM reservations ORDER BY id').all();
    assert.equal(rows[0].affaire, NEW);
    assert.deepEqual(JSON.parse(rows[1].affaires), ['AF99999', NEW]);
    assert.equal(rows[1].affaire, 'AF99999', 'la réservation d’une autre affaire ne change pas');
    db.close();
  });

  it('déplace le statut et la visibilité planning, sans écraser le nouveau numéro', () => {
    const db = makeDb();
    renameAffaireNumber(db, { oldNumber: OLD, newNumber: NEW });
    const status = db
      .prepare('SELECT * FROM planning_affaire_status WHERE numero_affaire = ?')
      .get(NEW);
    assert.equal(status.status, 'done');
    assert.equal(
      count(db, 'SELECT COUNT(*) n FROM planning_affaire_status WHERE numero_affaire = ?', OLD),
      0,
    );
    assert.equal(
      count(db, 'SELECT COUNT(*) n FROM planning_hidden_affaires WHERE numero_affaire = ?', NEW),
      1,
    );

    const db2 = makeDb();
    db2.prepare(
      "INSERT INTO planning_affaire_status (numero_affaire, status) VALUES (?, 'pending')",
    ).run(NEW);
    renameAffaireNumber(db2, { oldNumber: OLD, newNumber: NEW });
    assert.equal(
      db2.prepare('SELECT status FROM planning_affaire_status WHERE numero_affaire = ?').get(NEW)
        .status,
      'pending',
      'le statut déjà enregistré sur le nouveau numéro est conservé',
    );
    db2.close();
    db.close();
  });

  it('ignore la casse et les espaces', () => {
    const db = makeDb();
    const counts = renameAffaireNumber(db, { oldNumber: ' af10001 ', newNumber: NEW });
    assert.equal(
      count(db, 'SELECT COUNT(*) n FROM task_assignments WHERE affaire_num = ?', NEW),
      1,
    );
    assert.ok(counts.task_assignments >= 1);
    db.close();
  });

  it('ne touche à rien sans changement réel', () => {
    const db = makeDb();
    assert.deepEqual(renameAffaireNumber(db, { oldNumber: OLD, newNumber: OLD }), {});
    assert.deepEqual(renameAffaireNumber(db, { oldNumber: OLD, newNumber: ` ${OLD} ` }), {});
    assert.deepEqual(renameAffaireNumber(db, { oldNumber: '', newNumber: NEW }), {});
    assert.equal(
      count(db, 'SELECT COUNT(*) n FROM task_assignments WHERE affaire_num = ?', OLD),
      1,
    );
    db.close();
  });
});
