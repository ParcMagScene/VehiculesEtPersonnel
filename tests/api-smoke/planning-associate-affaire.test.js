#!/usr/bin/env node
/**
 * Tests API — POST /api/planning/tasks/associate-affaire sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupTaskRoutes } from '../../apps/api/planning/taskRoutes.js';

const ADMIN = {
  id: 301,
  isAdmin: true,
  permissions: {},
};

const AFFAIRE_NUM = 'AF90001';
const LOCATION_AFFAIRE = '12 rue du Test, 75000 Paris';
const LOCATION_BL = '5 rue du Bon de Livraison, 33000 Bordeaux';

let server;
let baseUrl;
let operationId;

function authenticateToken(req, _res, next) {
  req.user = { ...ADMIN };
  next();
}

function insertTask(id, overrides = {}) {
  const values = {
    date: '2099-04-15',
    section: 'manual',
    title: `Tâche ${id}`,
    affaire_num: null,
    operation_id: null,
    location_address: null,
    client_name: null,
    notes: '',
    person_id: null,
    location_lat: null,
    location_lng: null,
    ...overrides,
  };
  db.prepare(
    `INSERT INTO task_assignments
       (id, date, section, title, affaire_num, operation_id, location_address, client_name, notes, person_id, location_lat, location_lng)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    values.date,
    values.section,
    values.title,
    values.affaire_num,
    values.operation_id,
    values.location_address,
    values.client_name,
    values.notes,
    values.person_id,
    values.location_lat,
    values.location_lng,
  );
}

function getTask(id) {
  return db.prepare('SELECT * FROM task_assignments WHERE id = ?').get(id);
}

function insertPerson(firstName, lastName) {
  return Number(
    db.prepare('INSERT INTO persons (first_name, last_name) VALUES (?, ?)').run(firstName, lastName)
      .lastInsertRowid,
  );
}

function addPlanningAssignment(taskId, personId) {
  db.prepare(
    "INSERT OR IGNORE INTO planning_assignments (id, entity_type, entity_id, person_id) VALUES (lower(hex(randomblob(16))), 'task', ?, ?)",
  ).run(String(taskId), personId);
}

function getTaskPlanningAssignments(taskId) {
  return db
    .prepare(
      "SELECT person_id FROM planning_assignments WHERE entity_type = 'task' AND entity_id = ? ORDER BY person_id",
    )
    .all(String(taskId))
    .map((row) => row.person_id);
}

async function mergeTask(id, targetId) {
  const res = await fetch(`${baseUrl}/api/planning/tasks/${id}/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetId }),
  });
  return { status: res.status, body: await res.json() };
}

async function associate(payload) {
  const res = await fetch(`${baseUrl}/api/planning/tasks/associate-affaire`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

async function checkDuplicates(payload) {
  const res = await fetch(`${baseUrl}/api/planning/tasks/associate-affaire/duplicates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  assert.equal(
    db.prepare('PRAGMA database_list').get()?.file,
    '',
    'Le test doit utiliser une base SQLite en mémoire',
  );

  const insertAffaire = db.prepare(
    'INSERT INTO affaires (numero_affaire, nom, client, adresse_livraison) VALUES (?, ?, ?, ?)',
  );
  const affaireId = Number(
    insertAffaire.run(AFFAIRE_NUM, 'Affaire Alpha', 'Client Alpha', LOCATION_AFFAIRE)
      .lastInsertRowid,
  );

  db.prepare(
    'INSERT INTO bl_imports (id, affaire_id, filename, parsed_data) VALUES (?, ?, ?, ?)',
  ).run(
    'bl-associate-test',
    String(affaireId),
    'bl-associate-test.pdf',
    JSON.stringify({ adresse: LOCATION_BL }),
  );

  const insertOperation = db.prepare(
    'INSERT INTO affaire_operations (affaire_id, bl_import_id, name) VALUES (?, ?, ?)',
  );
  operationId = Number(
    insertOperation.run(affaireId, 'bl-associate-test', 'Location sono').lastInsertRowid,
  );

  const app = express();
  app.use(express.json());
  setupTaskRoutes(app, authenticateToken);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('POST /api/planning/tasks/associate-affaire (base en mémoire)', () => {
  it('associe une tâche simple et renseigne le lieu par défaut de l’affaire', async () => {
    insertTask('task-simple', { date: '2099-04-01' });

    const { status, body } = await associate({
      taskIds: ['task-simple'],
      affaire_num: AFFAIRE_NUM,
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(body.updated, 1);
    assert.deepEqual(body.skipped, []);
    assert.equal(body.affaire_num, AFFAIRE_NUM);

    const row = getTask('task-simple');
    assert.equal(row.affaire_num, AFFAIRE_NUM);
    assert.equal(row.operation_id, null);
    assert.equal(row.location_address, LOCATION_AFFAIRE);
    assert.equal(row.client_name, 'Client Alpha');
  });

  it('associe plusieurs tâches en lot avec une opération et le lieu par défaut du BL', async () => {
    insertTask('task-batch-1', { date: '2099-04-02' });
    insertTask('task-batch-2', { date: '2099-04-02' });

    const { status, body } = await associate({
      taskIds: ['task-batch-2', 'task-batch-1', 'task-batch-1'],
      affaire_num: AFFAIRE_NUM,
      operation_id: operationId,
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(body.updated, 2);
    assert.deepEqual(body.skipped, []);

    for (const id of ['task-batch-1', 'task-batch-2']) {
      const row = getTask(id);
      assert.equal(row.affaire_num, AFFAIRE_NUM);
      assert.equal(row.operation_id, operationId);
      assert.equal(row.location_address, LOCATION_BL);
      assert.equal(row.client_name, 'Client Alpha');
    }
  });

  it('applique un lieu choisi explicitement, même si la tâche a déjà un lieu', async () => {
    insertTask('task-custom-location', { date: '2099-04-03', location_address: 'Ancien lieu' });

    const { status, body } = await associate({
      taskIds: ['task-custom-location'],
      affaire_num: AFFAIRE_NUM,
      location_address: '  Nouveau lieu  ',
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.updated, 1);
    assert.equal(getTask('task-custom-location').location_address, 'Nouveau lieu');
  });

  it('ignore les tâches déjà liées à une affaire', async () => {
    insertTask('task-free', { date: '2099-04-04' });
    insertTask('task-linked', {
      date: '2099-04-04',
      affaire_num: 'AF90002',
      location_address: 'Adresse existante',
      client_name: 'Client Beta',
    });

    const { status, body } = await associate({
      taskIds: ['task-free', 'task-linked'],
      affaire_num: AFFAIRE_NUM,
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.updated, 1);
    assert.deepEqual(body.skipped, [
      { id: 'task-linked', reason: 'already_linked', affaire_num: 'AF90002' },
    ]);

    const freeRow = getTask('task-free');
    assert.equal(freeRow.affaire_num, AFFAIRE_NUM);
    assert.equal(freeRow.location_address, LOCATION_AFFAIRE);
    assert.equal(freeRow.client_name, 'Client Alpha');

    const linkedRow = getTask('task-linked');
    assert.equal(linkedRow.affaire_num, 'AF90002');
    assert.equal(linkedRow.operation_id, null);
    assert.equal(linkedRow.location_address, 'Adresse existante');
    assert.equal(linkedRow.client_name, 'Client Beta');
  });

  it('distingue une tâche déjà liée d’une tâche introuvable ou supprimée', async () => {
    insertTask('task-ok', { date: '2099-04-05' });
    insertTask('task-already-linked', { date: '2099-04-05', affaire_num: 'AF90002' });
    insertTask('task-deleted', { date: '2099-04-05' });
    db.prepare("UPDATE task_assignments SET deleted_at = datetime('now') WHERE id = ?").run(
      'task-deleted',
    );

    const { status, body } = await associate({
      taskIds: ['task-ok', 'task-already-linked', 'task-deleted', 'task-missing'],
      affaire_num: AFFAIRE_NUM,
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(body.updated, 1);
    assert.deepEqual(body.skipped, [
      { id: 'task-already-linked', reason: 'already_linked', affaire_num: 'AF90002' },
      { id: 'task-deleted', reason: 'not_found' },
      { id: 'task-missing', reason: 'not_found' },
    ]);

    assert.equal(getTask('task-ok').affaire_num, AFFAIRE_NUM);
    assert.equal(getTask('task-already-linked').affaire_num, 'AF90002');
  });

  it('refuse une opération invalide sans modifier la tâche', async () => {
    insertTask('task-invalid-op', { date: '2099-04-06' });

    const { status, body } = await associate({
      taskIds: ['task-invalid-op'],
      affaire_num: AFFAIRE_NUM,
      operation_id: 999999,
    });
    assert.equal(status, 400);
    assert.equal(body.success, false);
    assert.match(body.error, /opération ne correspond pas à l'affaire/i);

    const row = getTask('task-invalid-op');
    assert.equal(row.affaire_num, null);
    assert.equal(row.operation_id, null);
  });

  it('détecte les doublons par jour, type et affaire avant l’association', async () => {
    insertTask('dup-existing', {
      date: '2099-05-01',
      section: 'courses',
      title: 'Courses existante',
      affaire_num: AFFAIRE_NUM,
    });
    insertTask('dup-candidate', {
      date: '2099-05-01',
      section: 'courses',
      title: 'Courses à associer',
    });
    insertTask('dup-other-day', { date: '2099-05-02', section: 'courses', title: 'Autre jour' });
    insertTask('dup-other-type', { date: '2099-05-01', section: 'manual', title: 'Autre type' });
    insertTask('dup-other-affaire', {
      date: '2099-05-01',
      section: 'chargement',
      title: 'Autre affaire à associer',
    });
    insertTask('dup-existing-other-affaire', {
      date: '2099-05-01',
      section: 'chargement',
      title: 'Chargement autre affaire',
      affaire_num: 'AF90002',
    });

    const { status, body } = await checkDuplicates({
      taskIds: ['dup-candidate', 'dup-other-day', 'dup-other-type', 'dup-other-affaire'],
      affaire_num: AFFAIRE_NUM,
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(body.duplicates.length, 1);
    assert.equal(body.duplicates[0].task_id, 'dup-candidate');
    assert.equal(body.duplicates[0].task_title, 'Courses à associer');
    assert.equal(body.duplicates[0].date, '2099-05-01');
    assert.equal(body.duplicates[0].section, 'courses');
    assert.equal(body.duplicates[0].existing_task.id, 'dup-existing');
    assert.equal(body.duplicates[0].existing_task.title, 'Courses existante');
  });

  it('détecte un doublon par opération et ignore une tâche sans opération', async () => {
    insertTask('dup-op-existing', {
      date: '2099-05-03',
      section: 'chargement',
      title: 'Chargement BL',
      affaire_num: AFFAIRE_NUM,
      operation_id: operationId,
    });
    insertTask('dup-op-candidate', {
      date: '2099-05-03',
      section: 'chargement',
      title: 'Chargement à associer',
    });

    const withOperation = await checkDuplicates({
      taskIds: ['dup-op-candidate'],
      affaire_num: AFFAIRE_NUM,
      operation_id: operationId,
    });
    assert.equal(withOperation.status, 200, JSON.stringify(withOperation.body));
    assert.equal(withOperation.body.duplicates.length, 1);
    assert.equal(withOperation.body.duplicates[0].task_id, 'dup-op-candidate');
    assert.equal(withOperation.body.duplicates[0].existing_task.id, 'dup-op-existing');

    insertTask('dup-no-op-existing', {
      date: '2099-05-04',
      section: 'chargement',
      title: 'Chargement affaire',
      affaire_num: AFFAIRE_NUM,
    });
    insertTask('dup-no-op-candidate', {
      date: '2099-05-04',
      section: 'chargement',
      title: 'Chargement sans opération',
    });

    const withoutOperation = await checkDuplicates({
      taskIds: ['dup-no-op-candidate'],
      affaire_num: AFFAIRE_NUM,
      operation_id: operationId,
    });
    assert.equal(withoutOperation.status, 200, JSON.stringify(withoutOperation.body));
    assert.deepEqual(withoutOperation.body.duplicates, []);
  });

  it('refuse l’association sans choix de doublon puis ignore le doublon', async () => {
    insertTask('ignore-existing', {
      date: '2099-05-05',
      section: 'courses',
      title: 'Courses existante',
      affaire_num: AFFAIRE_NUM,
    });
    insertTask('ignore-dup', {
      date: '2099-05-05',
      section: 'courses',
      title: 'Courses en double',
    });
    insertTask('ignore-ok', {
      date: '2099-05-06',
      section: 'courses',
      title: 'Courses autre jour',
    });

    const conflict = await associate({
      taskIds: ['ignore-dup', 'ignore-ok'],
      affaire_num: AFFAIRE_NUM,
    });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
    assert.equal(conflict.body.success, false);
    assert.equal(conflict.body.duplicates.length, 1);
    assert.equal(conflict.body.duplicates[0].task_id, 'ignore-dup');
    assert.equal(getTask('ignore-dup').affaire_num, null);
    assert.equal(getTask('ignore-ok').affaire_num, null);

    const ignored = await associate({
      taskIds: ['ignore-dup', 'ignore-ok'],
      affaire_num: AFFAIRE_NUM,
      duplicate_action: 'ignore',
    });
    assert.equal(ignored.status, 200, JSON.stringify(ignored.body));
    assert.equal(ignored.body.updated, 1);
    assert.deepEqual(ignored.body.merged, []);
    assert.deepEqual(ignored.body.skipped, [
      {
        id: 'ignore-dup',
        reason: 'duplicate_ignored',
        duplicate_of: 'ignore-existing',
        duplicate_title: 'Courses existante',
      },
    ]);
    assert.equal(getTask('ignore-dup').affaire_num, null);
    assert.equal(getTask('ignore-dup').deleted_at, null);
    assert.equal(getTask('ignore-ok').affaire_num, AFFAIRE_NUM);
  });

  it('fusionne le doublon avec la tâche existante', async () => {
    insertTask('merge-existing', {
      date: '2099-05-07',
      section: 'courses',
      title: 'Courses existante',
      affaire_num: AFFAIRE_NUM,
      location_address: null,
      location_lat: 45.1,
      location_lng: 4.2,
      notes: '',
    });
    insertTask('merge-dup', {
      date: '2099-05-07',
      section: 'courses',
      title: 'Courses en double',
      notes: 'Note du doublon',
      location_address: 'Lieu du doublon',
    });

    const { status, body } = await associate({
      taskIds: ['merge-dup'],
      affaire_num: AFFAIRE_NUM,
      duplicate_action: 'merge',
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(body.updated, 0);
    assert.deepEqual(body.skipped, []);
    assert.equal(body.merged.length, 1);
    assert.equal(body.merged[0].id, 'merge-dup');
    assert.equal(body.merged[0].title, 'Courses en double');
    assert.equal(body.merged[0].target_id, 'merge-existing');
    assert.equal(body.merged[0].target_title, 'Courses existante');

    const existingRow = getTask('merge-existing');
    assert.equal(existingRow.deleted_at, null);
    assert.equal(existingRow.affaire_num, AFFAIRE_NUM);
    assert.equal(existingRow.notes, 'Note du doublon');
    assert.equal(existingRow.location_address, 'Lieu du doublon');
    assert.equal(existingRow.location_lat, null);
    assert.equal(existingRow.location_lng, null);

    const mergedRow = getTask('merge-dup');
    assert.notEqual(mergedRow.deleted_at, null);
  });

  it('transfère les affectations multi-personnel du doublon vers la tâche existante', async () => {
    const personExisting = insertPerson('Alice', 'Existante');
    const personShared = insertPerson('Bob', 'Partagé');
    const personDuplicate = insertPerson('Chloé', 'Doublon');

    insertTask('merge-assign-existing', {
      date: '2099-05-09',
      section: 'courses',
      title: 'Courses existante',
      affaire_num: AFFAIRE_NUM,
      person_id: personExisting,
    });
    insertTask('merge-assign-dup', {
      date: '2099-05-09',
      section: 'courses',
      title: 'Courses en double',
      person_id: personDuplicate,
    });
    addPlanningAssignment('merge-assign-existing', personExisting);
    addPlanningAssignment('merge-assign-existing', personShared);
    addPlanningAssignment('merge-assign-dup', personShared);
    addPlanningAssignment('merge-assign-dup', personDuplicate);

    const { status, body } = await associate({
      taskIds: ['merge-assign-dup'],
      affaire_num: AFFAIRE_NUM,
      duplicate_action: 'merge',
    });

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.merged.length, 1);
    assert.deepEqual(
      getTaskPlanningAssignments('merge-assign-existing'),
      [personExisting, personShared, personDuplicate].sort((a, b) => a - b),
    );
    assert.deepEqual(getTaskPlanningAssignments('merge-assign-dup'), []);
    assert.notEqual(getTask('merge-assign-dup').deleted_at, null);
  });

  it('transfère les affectations multi-personnel lors de la fusion manuelle', async () => {
    const personSource = insertPerson('David', 'Source');
    const personTarget = insertPerson('Emma', 'Cible');

    insertTask('manual-merge-source', {
      date: '2099-05-10',
      section: 'courses',
      title: 'Tâche source',
      person_id: personSource,
    });
    insertTask('manual-merge-target', {
      date: '2099-05-10',
      section: 'courses',
      title: 'Tâche cible',
      person_id: personTarget,
    });
    addPlanningAssignment('manual-merge-source', personSource);
    addPlanningAssignment('manual-merge-target', personTarget);

    const { status, body } = await mergeTask('manual-merge-source', 'manual-merge-target');

    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.deepEqual(
      getTaskPlanningAssignments('manual-merge-source'),
      [personSource, personTarget].sort((a, b) => a - b),
    );
    assert.deepEqual(getTaskPlanningAssignments('manual-merge-target'), []);
    assert.notEqual(getTask('manual-merge-target').deleted_at, null);
  });

  it('vide les coordonnées quand l’association change ou remplit le lieu', async () => {
    insertTask('coord-change', {
      date: '2099-05-08',
      section: 'courses',
      title: 'Lieu à changer',
      location_address: 'Ancien lieu',
      location_lat: 45.123,
      location_lng: 4.456,
    });
    insertTask('coord-fill', {
      date: '2099-05-08',
      section: 'manual',
      title: 'Lieu à remplir',
      location_address: null,
      location_lat: 44.1,
      location_lng: 3.2,
    });
    insertTask('coord-keep', {
      date: '2099-05-08',
      section: 'chargement',
      title: 'Lieu conservé',
      location_address: 'Lieu conservé',
      location_lat: 46.5,
      location_lng: 5.5,
    });

    const changed = await associate({
      taskIds: ['coord-change'],
      affaire_num: AFFAIRE_NUM,
      location_address: 'Nouveau lieu',
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const changedRow = getTask('coord-change');
    assert.equal(changedRow.location_address, 'Nouveau lieu');
    assert.equal(changedRow.location_lat, null);
    assert.equal(changedRow.location_lng, null);

    const filled = await associate({
      taskIds: ['coord-fill'],
      affaire_num: AFFAIRE_NUM,
    });
    assert.equal(filled.status, 200, JSON.stringify(filled.body));
    const filledRow = getTask('coord-fill');
    assert.equal(filledRow.location_address, LOCATION_AFFAIRE);
    assert.equal(filledRow.location_lat, null);
    assert.equal(filledRow.location_lng, null);

    const kept = await associate({
      taskIds: ['coord-keep'],
      affaire_num: AFFAIRE_NUM,
    });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    const keptRow = getTask('coord-keep');
    assert.equal(keptRow.location_address, 'Lieu conservé');
    assert.equal(keptRow.location_lat, 46.5);
    assert.equal(keptRow.location_lng, 5.5);
  });
});
