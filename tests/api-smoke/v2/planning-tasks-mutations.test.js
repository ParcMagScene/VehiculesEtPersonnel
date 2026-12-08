#!/usr/bin/env node
/**
 * Tests intégration — mutations Planning v2 tasks (T-P0-04)
 *
 * Vérifie createTask / getTaskById / updateTask / deleteTask sur la
 * base de développement (isolation par marqueur `notes = 'T-P0-04::<uuid>'`).
 *
 * Hygiène : les tâches créées par le test sont supprimées en `after()`
 * pour ne pas polluer la base dev.
 *
 * Usage : node --test tests/api-smoke/v2/planning-tasks-mutations.test.js
 */

import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import Database from 'better-sqlite3';
import db from '../../../apps/api/database.js';
import {
  createTask,
  deleteTask,
  getTaskById,
  normalizeTaskPeriodPatch,
  PlanningV2ValidationError,
  TASK_SECTIONS,
  TASK_STATUS_TRANSITIONS,
  updateTask,
} from '../../../apps/api/services/planning/tasks.js';
import {
  getTaskLocation,
  getBlLocation,
  resolveDefaultTaskLocation,
} from '../../../apps/api/services/planning/taskLocations.js';

const TEST_MARKER = `T-P0-04::${randomUUID()}`;
const createdIds = new Set();

function makeTaskPayload(overrides = {}) {
  return {
    date: '2099-01-15',
    section: 'manual',
    title: 'Test T-P0-04',
    notes: TEST_MARKER,
    period: 'AM',
    status: 'pending',
    visible: 1,
    ...overrides,
  };
}

before(() => {
  // Assure que la table cible est là.
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='task_assignments'")
    .get();
  assert.ok(row, 'task_assignments requis pour ce test');
});

after(() => {
  // Cleanup — supprime toutes les tâches créées par ce test.
  const stmt = db.prepare('DELETE FROM task_assignments WHERE id = ?');
  for (const id of createdIds) {
    try {
      stmt.run(id);
    } catch (_) {
      /* best effort */
    }
  }
  // Filet de sécurité par marqueur.
  db.prepare('DELETE FROM task_assignments WHERE notes = ?').run(TEST_MARKER);
  db.close();
});

describe('services/planning/tasks mutations (T-P0-04)', () => {
  it('normalizeTaskPeriodPatch convertit JOURNEE en AM + all_day', () => {
    assert.deepEqual(
      normalizeTaskPeriodPatch({ period: 'JOURNEE', time: '09:00', end_time: '17:00' }),
      { period: 'AM', time: null, end_time: null, all_day: 1 },
    );
  });

  it('normalizeTaskPeriodPatch ne modifie pas AM/PM', () => {
    assert.deepEqual(normalizeTaskPeriodPatch({ period: 'PM', time: '14:00', all_day: 0 }), {
      period: 'PM',
      time: '14:00',
      end_time: undefined,
      all_day: 0,
    });
  });

  it('normalizeTaskPeriodPatch tolère casse, espaces et accents', () => {
    for (const period of ['journee', 'Journée ', ' JOURNEE']) {
      assert.deepEqual(normalizeTaskPeriodPatch({ period, time: '09:00' }), {
        period: 'AM',
        time: null,
        end_time: null,
        all_day: 1,
      });
    }
  });

  it('normalizeTaskPeriodPatch laisse un champ absent intact', () => {
    assert.deepEqual(normalizeTaskPeriodPatch({ time: '09:00' }), {
      period: undefined,
      time: '09:00',
      end_time: undefined,
      all_day: undefined,
    });
  });

  it('normalizeTaskPeriodPatch rejette une période inconnue', () => {
    assert.throws(
      () => normalizeTaskPeriodPatch({ period: 'MATIN' }),
      (error) => error.code === 'PLANNING_V2_VALIDATION',
    );
  });

  it('TASK_STATUS_TRANSITIONS couvre les 4 statuts et refuse identité', () => {
    for (const status of ['pending', 'in_progress', 'done', 'cancelled']) {
      assert.ok(TASK_STATUS_TRANSITIONS[status], `manque ${status}`);
      assert.ok(!TASK_STATUS_TRANSITIONS[status].includes(status), `${status}→${status} interdit`);
    }
  });

  describe('planning task default locations', () => {
    const locationDb = new Database(':memory:');

    before(() => {
      locationDb.exec(`
        CREATE TABLE affaires (
          id INTEGER PRIMARY KEY,
          numero_affaire TEXT NOT NULL,
          adresse_livraison TEXT
        );
        CREATE TABLE bl_imports (
          id TEXT PRIMARY KEY,
          parsed_data TEXT
        );
        CREATE TABLE affaire_operations (
          id INTEGER PRIMARY KEY,
          affaire_id INTEGER NOT NULL,
          bl_import_id TEXT
        );
      `);
      locationDb
        .prepare('INSERT INTO affaires (id, numero_affaire, adresse_livraison) VALUES (?, ?, ?)')
        .run(1, 'AF-LOCATION-1', 'Adresse affaire');
      locationDb
        .prepare('INSERT INTO affaires (id, numero_affaire, adresse_livraison) VALUES (?, ?, ?)')
        .run(2, 'AF-LOCATION-2', null);
      locationDb
        .prepare('INSERT INTO affaires (id, numero_affaire, adresse_livraison) VALUES (?, ?, ?)')
        .run(3, 'AF-LOCATION-3', null);
      locationDb
        .prepare('INSERT INTO affaires (id, numero_affaire, adresse_livraison) VALUES (?, ?, ?)')
        .run(4, 'AF-LOCATION-4', 'Adresse fallback');
      locationDb
        .prepare('INSERT INTO bl_imports (id, parsed_data) VALUES (?, ?)')
        .run('bl-1', JSON.stringify({ adresse: 'Adresse BL' }));
      locationDb
        .prepare('INSERT INTO bl_imports (id, parsed_data) VALUES (?, ?)')
        .run('bl-2', JSON.stringify({ adresse: 'Adresse commune' }));
      locationDb
        .prepare('INSERT INTO bl_imports (id, parsed_data) VALUES (?, ?)')
        .run('bl-3', JSON.stringify({ adresse: 'Autre adresse' }));
      locationDb
        .prepare('INSERT INTO bl_imports (id, parsed_data) VALUES (?, ?)')
        .run('bl-invalid', '{invalid');
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(10, 1, 'bl-1');
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(11, 1, null);
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(20, 2, 'bl-2');
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(21, 2, 'bl-2');
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(30, 3, 'bl-2');
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(31, 3, 'bl-3');
      locationDb
        .prepare('INSERT INTO affaire_operations (id, affaire_id, bl_import_id) VALUES (?, ?, ?)')
        .run(40, 4, 'bl-invalid');
    });

    after(() => locationDb.close());

    it('uses the selected BL location before the affair location', () => {
      assert.equal(
        resolveDefaultTaskLocation({
          db: locationDb,
          affaireNum: 'AF-LOCATION-1',
          operationId: 10,
        }),
        'Adresse BL',
      );
    });

    it('falls back to the affair location when the selected BL has no location', () => {
      assert.equal(
        resolveDefaultTaskLocation({
          db: locationDb,
          affaireNum: 'AF-LOCATION-1',
          operationId: 11,
        }),
        'Adresse affaire',
      );
    });

    it('uses a single distinct BL location when no operation is selected', () => {
      assert.equal(
        resolveDefaultTaskLocation({ db: locationDb, affaireNum: 'AF-LOCATION-2' }),
        'Adresse commune',
      );
    });

    it('leaves the default empty when linked BLs have different locations', () => {
      assert.equal(resolveDefaultTaskLocation({ db: locationDb, affaireNum: 'AF-LOCATION-3' }), '');
    });

    it('falls back to the affair when a BL location cannot be parsed', () => {
      assert.equal(
        resolveDefaultTaskLocation({
          db: locationDb,
          affaireNum: 'AF-LOCATION-4',
          operationId: 40,
        }),
        'Adresse fallback',
      );
      assert.equal(getBlLocation('{invalid'), '');
    });

    it('resolves a missing task location from its affair or selected BL', () => {
      assert.equal(
        getTaskLocation({
          db: locationDb,
          task: { affaire_num: 'AF-LOCATION-1', operation_id: null, location_address: null },
        }),
        'Adresse affaire',
      );
      assert.equal(
        getTaskLocation({
          db: locationDb,
          task: { affaire_num: 'AF-LOCATION-1', operation_id: 10, location_address: null },
        }),
        'Adresse BL',
      );
    });

    it('preserves a task-specific location over linked affair and BL defaults', () => {
      assert.equal(
        getTaskLocation({
          db: locationDb,
          task: {
            affaire_num: 'AF-LOCATION-1',
            operation_id: 10,
            location_address: 'Lieu saisi manuellement',
          },
        }),
        'Lieu saisi manuellement',
      );
    });

    it('preserves an event location over affair and BL defaults', () => {
      assert.equal(
        getTaskLocation({
          db: locationDb,
          task: {
            affaire_num: 'AF-LOCATION-1',
            operation_id: 10,
            location_address: null,
            event_location: 'Lieu de l’événement',
          },
        }),
        'Lieu de l’événement',
      );
    });
  });

  it('createTask persiste et renvoie la ligne complète', () => {
    const created = createTask({ db, data: makeTaskPayload() });
    assert.ok(created);
    assert.equal(typeof created.id, 'string');
    assert.equal(created.id.length, 32); // UUID hex
    assert.equal(created.date, '2099-01-15');
    assert.equal(created.section, 'manual');
    assert.equal(created.title, 'Test T-P0-04');
    assert.equal(created.notes, TEST_MARKER);
    assert.equal(created.status, 'pending');
    assert.equal(created.visible, 1);
    createdIds.add(created.id);
  });

  it('createTask refuse un section hors TASK_SECTIONS', () => {
    assert.throws(
      () => createTask({ db, data: makeTaskPayload({ section: 'inconnue' }) }),
      PlanningV2ValidationError,
    );
  });

  it('createTask exige date', () => {
    const payload = makeTaskPayload();
    delete payload.date;
    assert.throws(() => createTask({ db, data: payload }), PlanningV2ValidationError);
  });

  it('getTaskById renvoie la tâche persistée', () => {
    const created = createTask({ db, data: makeTaskPayload({ title: 'Get me' }) });
    createdIds.add(created.id);
    const fetched = getTaskById({ db, id: created.id });
    assert.ok(fetched);
    assert.equal(fetched.id, created.id);
    assert.equal(fetched.title, 'Get me');
  });

  it('getTaskById renvoie null pour id inconnu', () => {
    const fetched = getTaskById({ db, id: 'ffffffffffffffffffffffffffffffff' });
    assert.equal(fetched, null);
  });

  it('updateTask met à jour un champ non-statut et bump modified_at', () => {
    const created = createTask({ db, data: makeTaskPayload({ title: 'Before' }) });
    createdIds.add(created.id);
    const updated = updateTask({ db, id: created.id, data: { title: 'After' } });
    assert.ok(updated);
    assert.equal(updated.title, 'After');
    assert.ok(updated.modified_at, 'modified_at doit être renseigné');
  });

  it('updateTask autorise pending → in_progress → done', () => {
    const created = createTask({ db, data: makeTaskPayload({ status: 'pending' }) });
    createdIds.add(created.id);
    const step1 = updateTask({ db, id: created.id, data: { status: 'in_progress' } });
    assert.equal(step1.status, 'in_progress');
    const step2 = updateTask({ db, id: created.id, data: { status: 'done' } });
    assert.equal(step2.status, 'done');
  });

  it('updateTask refuse pending → done directement ? (dépend matrice)', () => {
    // La matrice actuelle autorise pending → done. Ce test documente ce contrat.
    const created = createTask({ db, data: makeTaskPayload({ status: 'pending' }) });
    createdIds.add(created.id);
    const step = updateTask({ db, id: created.id, data: { status: 'done' } });
    assert.equal(step.status, 'done', 'pending → done doit être autorisé par la matrice');
  });

  it('updateTask refuse cancelled → done (transition non déclarée)', () => {
    const created = createTask({ db, data: makeTaskPayload({ status: 'cancelled' }) });
    createdIds.add(created.id);
    assert.throws(
      () => updateTask({ db, id: created.id, data: { status: 'done' } }),
      PlanningV2ValidationError,
    );
  });

  it('updateTask renvoie null si id inconnu', () => {
    const result = updateTask({
      db,
      id: 'ffffffffffffffffffffffffffffffff',
      data: { title: 'x' },
    });
    assert.equal(result, null);
  });

  it('updateTask refuse payload vide', () => {
    const created = createTask({ db, data: makeTaskPayload() });
    createdIds.add(created.id);
    assert.throws(() => updateTask({ db, id: created.id, data: {} }), PlanningV2ValidationError);
  });

  it('deleteTask supprime réellement et est idempotent', () => {
    const created = createTask({ db, data: makeTaskPayload({ title: 'Delete me' }) });
    createdIds.add(created.id);
    assert.equal(deleteTask({ db, id: created.id }), true);
    assert.equal(getTaskById({ db, id: created.id }), null);
    assert.equal(deleteTask({ db, id: created.id }), false);
  });

  it('TASK_SECTIONS reste stable (20 valeurs)', () => {
    assert.equal(TASK_SECTIONS.length, 20);
  });
});
