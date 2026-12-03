import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import Database from 'better-sqlite3';

import { runAffaireOperationsMigration } from '../../apps/api/migrations/affaire-operations-v1.js';
import {
  createTask,
  PlanningV2ValidationError,
  updateTask,
} from '../../apps/api/services/planning/tasks.js';
import { ensureAffaireOperationsFromBLImports } from '../../apps/api/services/affaires/operations.js';

let db;

before(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE affaires (
      id INTEGER PRIMARY KEY,
      numero_affaire TEXT NOT NULL UNIQUE,
      adresse_livraison TEXT
    );
    CREATE TABLE bl_imports (
      id TEXT PRIMARY KEY,
      affaire_id TEXT,
      affaire_ref_id INTEGER,
      filename TEXT,
      parsed_data TEXT
    );
    CREATE TABLE task_assignments (
      id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      date TEXT NOT NULL DEFAULT '2099-01-01',
      section TEXT DEFAULT 'manual',
      title TEXT,
      notes TEXT,
      person_id INTEGER,
      affaire_num TEXT,
      status TEXT DEFAULT 'pending',
      visible INTEGER DEFAULT 1,
      modified_at TEXT
    );
    CREATE TABLE reservations (id TEXT PRIMARY KEY);
    CREATE TABLE planning_assignments (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      person_id INTEGER NOT NULL,
      UNIQUE(entity_type, entity_id, person_id)
    );
    CREATE TABLE dynamic_display_events (
      id TEXT PRIMARY KEY,
      affaire_id TEXT,
      bl_import_id TEXT
    );
    INSERT INTO affaires (id, numero_affaire) VALUES (1, 'AF12345');
    INSERT INTO bl_imports (id, affaire_id, affaire_ref_id) VALUES ('bl-1', 'AF12345', 1);
    INSERT INTO task_assignments (id) VALUES ('task-1');
    INSERT INTO reservations (id) VALUES ('reservation-1');
    INSERT INTO dynamic_display_events (id, affaire_id, bl_import_id)
      VALUES ('event-1', 'AF12345', 'bl-1');
  `);
});

after(() => db.close());

describe('affaire operations migration', () => {
  it('creates operation links and nullable operation references for planning records', () => {
    runAffaireOperationsMigration(db);
    const operationId = db
      .prepare('INSERT INTO affaire_operations (affaire_id, bl_import_id, name) VALUES (?, ?, ?)')
      .run(1, 'bl-1', 'Prestation sonorisation').lastInsertRowid;

    db.prepare('UPDATE task_assignments SET operation_id = ? WHERE id = ?').run(
      operationId,
      'task-1',
    );
    db.prepare('UPDATE reservations SET operation_id = ? WHERE id = ?').run(
      operationId,
      'reservation-1',
    );
    db.prepare('UPDATE dynamic_display_events SET operation_id = ? WHERE id = ?').run(
      operationId,
      'event-1',
    );

    assert.equal(
      db.prepare('SELECT operation_id FROM task_assignments WHERE id = ?').get('task-1')
        .operation_id,
      operationId,
    );
    assert.equal(
      db.prepare('SELECT operation_id FROM reservations WHERE id = ?').get('reservation-1')
        .operation_id,
      operationId,
    );
    assert.equal(
      db.prepare('SELECT operation_id FROM dynamic_display_events WHERE id = ?').get('event-1')
        .operation_id,
      operationId,
    );
    assert.equal(
      db.prepare('SELECT bl_import_id FROM affaire_operations WHERE id = ?').get(operationId)
        .bl_import_id,
      'bl-1',
    );
  });

  it('preserves existing rows, clears references on deletion, and is idempotent', () => {
    const existingTask = db.prepare('SELECT id FROM task_assignments WHERE id = ?').get('task-1');
    assert.ok(existingTask);
    const operationId = db
      .prepare('SELECT id FROM affaire_operations WHERE name = ?')
      .get('Prestation sonorisation').id;

    db.prepare('DELETE FROM affaire_operations WHERE id = ?').run(operationId);
    assert.equal(
      db.prepare('SELECT operation_id FROM task_assignments WHERE id = ?').get('task-1')
        .operation_id,
      null,
    );
    assert.equal(
      db.prepare('SELECT operation_id FROM reservations WHERE id = ?').get('reservation-1')
        .operation_id,
      null,
    );
    assert.equal(
      db.prepare('SELECT operation_id FROM dynamic_display_events WHERE id = ?').get('event-1')
        .operation_id,
      null,
    );
    assert.doesNotThrow(() => runAffaireOperationsMigration(db));
  });

  it('accepts tasks only when their operation belongs to the same affair', () => {
    const operationId = db
      .prepare('INSERT INTO affaire_operations (affaire_id, bl_import_id, name) VALUES (?, ?, ?)')
      .run(1, 'bl-1', 'Événement BL 1').lastInsertRowid;
    const task = createTask({
      db,
      data: {
        date: '2099-01-15',
        affaire_num: 'AF12345',
        operation_id: Number(operationId),
      },
    });

    assert.equal(task.operation_id, operationId);
    assert.throws(
      () =>
        createTask({
          db,
          data: {
            date: '2099-01-15',
            affaire_num: 'AF99999',
            operation_id: Number(operationId),
          },
        }),
      PlanningV2ValidationError,
    );
    assert.throws(
      () => updateTask({ db, id: task.id, data: { affaire_num: 'AF99999' } }),
      PlanningV2ValidationError,
    );

    const unlinked = updateTask({
      db,
      id: task.id,
      data: { affaire_num: 'AF99999', operation_id: null },
    });
    assert.equal(unlinked.operation_id, null);
    assert.equal(unlinked.affaire_num, 'AF99999');
  });

  it('creates one selectable planning operation for every linked BL', () => {
    db.prepare(
      'INSERT INTO bl_imports (id, affaire_id, affaire_ref_id, filename) VALUES (?, ?, ?, ?)',
    ).run('bl-2', 'AF12345', 1, 'AF34138-DJ-Set.pdf');
    db.prepare('INSERT INTO affaires (id, numero_affaire) VALUES (?, ?)').run(2, 'AF99999');
    db.prepare('INSERT INTO bl_imports (id, affaire_id, affaire_ref_id) VALUES (?, ?, ?)').run(
      'bl-other',
      'AF99999',
      2,
    );

    const firstSync = ensureAffaireOperationsFromBLImports(db, 1);
    const operations = db
      .prepare(
        'SELECT id, bl_import_id, name FROM affaire_operations WHERE affaire_id = ? ORDER BY id',
      )
      .all(1);

    assert.equal(firstSync.createdCount, 1);
    assert.equal(operations.length, 2);
    assert.deepEqual(
      operations.map((operation) => operation.bl_import_id),
      ['bl-1', 'bl-2'],
    );
    assert.equal(operations[1].name, 'Opération');
    const plannedTask = createTask({
      db,
      data: {
        date: '2099-01-16',
        affaire_num: 'AF12345',
        operation_id: operations[1].id,
      },
    });
    assert.equal(plannedTask.operation_id, operations[1].id);

    const secondSync = ensureAffaireOperationsFromBLImports(db, 1);
    assert.equal(secondSync.createdCount, 0);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM affaire_operations WHERE affaire_id = ?').get(1)
        .count,
      2,
    );
    assert.equal(
      db.prepare('SELECT COUNT(*) AS count FROM affaire_operations WHERE affaire_id = ?').get(2)
        .count,
      0,
    );
  });
});
