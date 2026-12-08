#!/usr/bin/env node
/**
 * Tests API — normalisation des périodes Planning.
 *
 * Le modal envoie `JOURNEE` pour une tâche sans horaire, alors que la colonne
 * `task_assignments.period` n'accepte que `AM`, `PM` ou `NULL`. Le contrat API
 * doit normaliser cette valeur sur toutes les écritures (création, report,
 * batch) et non seulement côté frontend.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupPlanningRoutes, stopPlanningRolloverCron } from '../../apps/api/planningRoutes.js';

const ADMIN = {
  id: 211,
  name: 'planning-period-admin',
  isAdmin: true,
  permissions: {},
};

const createdIds = new Set();
let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { ...ADMIN };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function send(method, path, body) {
  const headers = { 'x-test-user': 'admin' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    ADMIN.id,
    'planning-period@test.local',
    ADMIN.name,
    'not-a-real-hash',
    1,
    JSON.stringify(ADMIN.permissions),
  );

  const app = express();
  app.use(express.json());
  setupPlanningRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  const remove = db.prepare('DELETE FROM task_assignments WHERE id = ?');
  for (const id of createdIds) remove.run(id);
  stopPlanningRolloverCron();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — normalisation de la période JOURNEE', () => {
  it('crée une tâche JOURNEE en AM + all_day sans erreur SQLite', async () => {
    const { status, body } = await send('POST', '/api/planning/tasks', {
      date: '2099-02-01',
      section: 'manual',
      title: 'Test normalisation JOURNEE',
      period: 'JOURNEE',
      time: '09:00',
      end_time: '17:00',
      all_day: 0,
    });

    assert.equal(status, 201, body?.error);
    assert.ok(body?.id);
    createdIds.add(body.id);
    assert.equal(body.period, 'AM');
    assert.equal(body.all_day, 1);
    assert.equal(body.time, null);
    assert.equal(body.end_time, null);
  });

  it('reporte une tâche en JOURNEE en AM + all_day', async () => {
    const created = await send('POST', '/api/planning/tasks', {
      date: '2099-02-02',
      section: 'manual',
      title: 'Test report JOURNEE',
      period: 'AM',
    });
    assert.equal(created.status, 201, created.body?.error);
    createdIds.add(created.body.id);

    const updated = await send('PUT', `/api/planning/tasks/${created.body.id}`, {
      date: '2099-02-03',
      period: 'JOURNEE',
    });

    assert.equal(updated.status, 200, updated.body?.error);
    assert.equal(updated.body.period, 'AM');
    assert.equal(updated.body.all_day, 1);
    assert.equal(updated.body.time, null);
    assert.equal(updated.body.date, '2099-02-03');
  });
});
