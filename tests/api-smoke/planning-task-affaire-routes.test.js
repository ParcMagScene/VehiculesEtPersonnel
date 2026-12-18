#!/usr/bin/env node
/**
 * Tests API — routes d'association d'affaires aux tâches (`taskAffaireRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupTaskAffaireRoutes } from '../../apps/api/planning/taskAffaireRoutes.js';

const AFFAIRE_NUM = 'AF93001';
const TASK_ID = 'affaire-smoke-task';

let server;
let baseUrl;

function authenticateToken(req, res, next) {
  if (req.get('x-test-user') !== 'ok') return res.status(401).json({ error: 'Non authentifié' });
  req.user = { id: 1, name: 'affaire-smoke', isAdmin: true, permissions: {} };
  next();
}

async function send(method, path, body, user = 'ok') {
  const headers = {};
  if (user) headers['x-test-user'] = user;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function cleanup() {
  db.prepare('DELETE FROM task_assignments WHERE id = ?').run(TASK_ID);
  db.prepare('DELETE FROM affaires WHERE numero_affaire = ?').run(AFFAIRE_NUM);
}

before(async () => {
  cleanup();
  db.prepare("INSERT INTO affaires (numero_affaire, nom, client) VALUES (?, 'Smoke Affaire', 'Smoke Client')").run(
    AFFAIRE_NUM,
  );
  db.prepare(
    `INSERT INTO task_assignments (id, date, section, title, affaire_num, status)
     VALUES (?, '2099-06-05', 'manual', 'Tache smoke affaire', NULL, 'pending')`,
  ).run(TASK_ID);

  const app = express();
  app.use(express.json());
  setupTaskAffaireRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — association d’affaires aux tâches', () => {
  it('exige une session et un corps valide', async () => {
    const unauthorized = await send(
      'POST',
      '/api/planning/tasks/associate-affaire',
      { taskIds: [TASK_ID], affaire_num: AFFAIRE_NUM },
      '',
    );
    assert.equal(unauthorized.status, 401);

    const invalid = await send('POST', '/api/planning/tasks/associate-affaire/duplicates', {});
    assert.equal(invalid.status, 400);

    const missing = await send('POST', '/api/planning/tasks/associate-affaire', {
      taskIds: [TASK_ID],
      affaire_num: 'AF00000',
    });
    assert.equal(missing.status, 404);
  });

  it('détecte les doublons puis associe l’affaire', async () => {
    const duplicates = await send('POST', '/api/planning/tasks/associate-affaire/duplicates', {
      taskIds: [TASK_ID],
      affaire_num: AFFAIRE_NUM,
    });
    assert.equal(duplicates.status, 200);
    assert.deepEqual(duplicates.body.duplicates, []);

    const associated = await send('POST', '/api/planning/tasks/associate-affaire', {
      taskIds: [TASK_ID],
      affaire_num: AFFAIRE_NUM,
    });
    assert.equal(associated.status, 200, JSON.stringify(associated.body));
    assert.equal(associated.body.updated, 1);
    const row = db.prepare('SELECT affaire_num, client_name FROM task_assignments WHERE id = ?').get(TASK_ID);
    assert.equal(row.affaire_num, AFFAIRE_NUM);
    assert.equal(row.client_name, 'Smoke Client');
  });
});
