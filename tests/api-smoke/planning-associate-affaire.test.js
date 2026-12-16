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
    ...overrides,
  };
  db.prepare(
    `INSERT INTO task_assignments
       (id, date, section, title, affaire_num, operation_id, location_address, client_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    values.date,
    values.section,
    values.title,
    values.affaire_num,
    values.operation_id,
    values.location_address,
    values.client_name,
  );
}

function getTask(id) {
  return db.prepare('SELECT * FROM task_assignments WHERE id = ?').get(id);
}

async function associate(payload) {
  const res = await fetch(`${baseUrl}/api/planning/tasks/associate-affaire`, {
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
    insertTask('task-simple');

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
    insertTask('task-batch-1');
    insertTask('task-batch-2');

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

  it('ignore les tâches déjà liées à une affaire', async () => {
    insertTask('task-free');
    insertTask('task-linked', {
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
    assert.deepEqual(body.skipped, ['task-linked']);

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

  it('refuse une opération invalide sans modifier la tâche', async () => {
    insertTask('task-invalid-op');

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
});
