#!/usr/bin/env node
/**
 * Tests API — routes du tableau de bord planning (`planningBoardRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupPlanningBoardRoutes } from '../../apps/api/planning/planningBoardRoutes.js';

const TASK_ID = 'board-smoke-task';
const EVENT_ID = 'board-smoke-event';
const AFFAIRE_NUM = 'AF91001';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { id: 1, name: 'board-smoke', isAdmin: true, permissions: {} };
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
  db.prepare('DELETE FROM task_assignments WHERE id = ?').run(TASK_ID);
  db.prepare('DELETE FROM dynamic_display_events WHERE id = ?').run(EVENT_ID);
  db.prepare('DELETE FROM planning_affaire_status WHERE numero_affaire = ?').run(AFFAIRE_NUM);
  db.prepare('DELETE FROM planning_hidden_affaires WHERE numero_affaire = ?').run(AFFAIRE_NUM);
}

before(async () => {
  cleanup();
  db.prepare(
    `INSERT INTO task_assignments (id, date, section, title, status, visible)
     VALUES (?, '2099-06-02', 'manual', 'Tache board smoke', 'pending', 1)`,
  ).run(TASK_ID);
  db.prepare(
    `INSERT INTO dynamic_display_events (id, type, category, date, visible, status)
     VALUES (?, 'livraison', 'vente', '2099-06-02', 1, 'pending')`,
  ).run(EVENT_ID);

  const app = express();
  app.use(express.json());
  setupPlanningBoardRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — tableau de bord', () => {
  it('renvoie les statistiques et les affaires planning', async () => {
    const stats = await send('GET', '/api/planning/stats');
    assert.equal(stats.status, 200);
    assert.equal(typeof stats.body.tasksToday, 'number');

    const affaires = await send('GET', '/api/planning/planning-affaires?date=2099-06-02');
    assert.equal(affaires.status, 200);
    assert.ok(Array.isArray(affaires.body));
  });

  it('gère statuts, masquage et visibilité', async () => {
    const cycle = await send(
      'PATCH',
      `/api/planning/planning-affaires/${AFFAIRE_NUM}/cycle-status`,
    );
    assert.equal(cycle.status, 200);
    assert.equal(cycle.body.status, 'in_progress');

    const hidden = await send('POST', `/api/planning/planning-hidden-affaires/${AFFAIRE_NUM}`);
    assert.equal(hidden.status, 200);
    const unhidden = await send('DELETE', `/api/planning/planning-hidden-affaires/${AFFAIRE_NUM}`);
    assert.equal(unhidden.status, 200);

    const statuses = await send('GET', '/api/planning/planning-event-statuses');
    assert.equal(statuses.status, 200);
    assert.ok(Array.isArray(statuses.body));

    const toggledTask = await send('PATCH', `/api/planning/tasks/${TASK_ID}/toggle-visible`);
    assert.equal(toggledTask.status, 200);
    assert.equal(toggledTask.body.visible, 0);

    const toggledEvent = await send(
      'PATCH',
      `/api/planning/display-events/${EVENT_ID}/toggle-visible`,
    );
    assert.equal(toggledEvent.status, 200);
    assert.equal(toggledEvent.body.visible, 0);
  });

  it('gère le cycle des événements et l’affectation', async () => {
    const cycle = await send(
      'PATCH',
      `/api/planning/planning-events/google_event/evt-smoke/cycle-status`,
    );
    assert.equal(cycle.status, 200);
    assert.equal(cycle.body.status, 'in_progress');
    db.prepare(
      "DELETE FROM planning_event_status WHERE event_type = 'google_event' AND event_id = 'evt-smoke'",
    ).run();

    const assign = await send('PUT', `/api/planning/display-events/${EVENT_ID}/assign`, {
      person_id: null,
    });
    assert.equal(assign.status, 200);
    assert.equal(assign.body.id, EVENT_ID);
  });
});
