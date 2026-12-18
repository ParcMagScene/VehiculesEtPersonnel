#!/usr/bin/env node
/**
 * Tests API — routes des tâches récurrentes (`recurringTaskRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupRecurringTaskRoutes } from '../../apps/api/planning/recurringTaskRoutes.js';

const DATE = '2099-06-03';
const NEXT_DATE = '2099-06-04';

let server;
let baseUrl;
const recurringIds = [];

function authenticateToken(req, _res, next) {
  req.user = { id: 1, name: 'recurring-smoke', isAdmin: true, permissions: {} };
  next();
}

async function send(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function cleanup() {
  db.prepare('DELETE FROM task_assignments WHERE date IN (?, ?)').run(DATE, NEXT_DATE);
  for (const id of recurringIds) {
    db.prepare('DELETE FROM recurring_tasks WHERE id = ?').run(id);
  }
}

before(async () => {
  cleanup();
  db.prepare(
    "INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (1, 'recurring-smoke@planning-test.local', 'recurring-smoke', 'x', 1, '{}')",
  ).run();
  db.prepare(
    `INSERT INTO task_assignments (id, date, section, title, status, visible)
     VALUES ('recurring-smoke-done', ?, 'manual', 'Tache terminee', 'done', 1),
            ('recurring-smoke-pending', ?, 'manual', 'Tache en attente', 'pending', 1)`,
  ).run(DATE, DATE);

  const app = express();
  app.use(express.json());
  setupRecurringTaskRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  db.prepare('DELETE FROM users WHERE id = 1').run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — tâches récurrentes', () => {
  it('crée, liste, modifie et supprime une tâche récurrente', async () => {
    const created = await send('POST', '/api/planning/recurring-tasks', {
      title: 'Récurrente smoke',
      section: 'manual',
      time: '08:00',
      recurrence: 'daily',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;
    recurringIds.push(id);

    const list = await send('GET', '/api/planning/recurring-tasks');
    assert.equal(list.status, 200);
    assert.ok(list.body.recurringTasks.some((rt) => rt.id === id));

    const updated = await send('PUT', `/api/planning/recurring-tasks/${id}`, {
      title: 'Récurrente smoke modifiée',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.title, 'Récurrente smoke modifiée');

    const deleted = await send('DELETE', `/api/planning/recurring-tasks/${id}`);
    assert.equal(deleted.status, 200);
    recurringIds.pop();
  });

  it('génère les récurrentes, nettoie les terminées et reporte les tâches', async () => {
    const created = await send('POST', '/api/planning/recurring-tasks', {
      title: 'Récurrente smoke génération',
      recurrence: 'daily',
    });
    assert.equal(created.status, 201);
    recurringIds.push(created.body.id);

    const generated = await send('POST', '/api/planning/recurring-tasks/generate', {
      date: DATE,
    });
    assert.equal(generated.status, 200);
    assert.ok(generated.body.generated >= 1);

    const cleared = await send('POST', '/api/planning/tasks/clear-completed', { date: DATE });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.cleared, 1);

    const rolled = await send('POST', '/api/planning/tasks/rollover', { fromDate: DATE });
    assert.equal(rolled.status, 200);
    assert.ok(rolled.body.rolled >= 1);
  });
});
