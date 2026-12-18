#!/usr/bin/env node
/**
 * Tests API — export PDF des tâches (`planning/taskPdfRoutes.js`).
 *
 * Couvre les contrats HTTP extraits de planning/taskRoutes.js :
 * - GET /api/planning/tasks/export-pdf ;
 * - POST /api/planning/tasks/export-pdf ;
 * - validation de la date ou de la plage requise.
 *
 * Aucun rendu détaillé n'est vérifié ici : le PDF est seulement produit et
 * contrôlé par son type et sa signature. Le test planning-export-pdf.test.js
 * couvre le contenu et l'ordre des blocs.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';

const { default: db } = await import('../../apps/api/database.js');
const { setupTaskPdfRoutes } = await import('../../apps/api/planning/taskPdfRoutes.js');

const TASK_ID = 'planning-pdf-smoke-task';
const DATE = '2099-08-01';

let server;
let baseUrl;

function authenticateToken(req, res, next) {
  if (req.get('x-test-user') !== 'admin') {
    return res.status(401).json({ error: 'Non authentifié' });
  }
  req.user = { id: 1, name: 'pdf-smoke', isAdmin: true, permissions: {} };
  next();
}

async function send(method, path, body, user = 'admin') {
  const headers = {};
  if (user) headers['x-test-user'] = user;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res;
}

function cleanup() {
  db.prepare('DELETE FROM task_assignments WHERE id = ?').run(TASK_ID);
}

before(async () => {
  cleanup();
  db.prepare(
    `INSERT INTO task_assignments (id, date, section, title, affaire_num, time, status)
     VALUES (?, ?, 'courses', 'Tache PDF smoke', NULL, '08:00', 'pending')`,
  ).run(TASK_ID, DATE);

  const app = express();
  app.use(express.json());
  setupTaskPdfRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — export PDF des tâches', () => {
  it('exige une session authentifiée et une date ou une plage', async () => {
    const unauthorized = await send(
      'GET',
      `/api/planning/tasks/export-pdf?date=${DATE}`,
      undefined,
      '',
    );
    assert.equal(unauthorized.status, 401);

    const missingDate = await send('GET', '/api/planning/tasks/export-pdf');
    assert.equal(missingDate.status, 400);
    assert.deepEqual(await missingDate.json(), {
      success: false,
      error: 'La date ou la plage est requise',
    });
  });

  it('produit un PDF en GET sur une date et une plage', async () => {
    const day = await send('GET', `/api/planning/tasks/export-pdf?date=${DATE}`);
    assert.equal(day.status, 200);
    assert.match(day.headers.get('content-type') || '', /application\/pdf/);
    const dayBuffer = Buffer.from(await day.arrayBuffer());
    assert.ok(dayBuffer.subarray(0, 5).toString() === '%PDF-');

    const range = await send(
      'GET',
      `/api/planning/tasks/export-pdf?dateFrom=${DATE}&dateTo=2099-08-02`,
    );
    assert.equal(range.status, 200);
    assert.match(range.headers.get('content-type') || '', /application\/pdf/);
  });

  it('accepte un POST avec une sélection explicite de tâches', async () => {
    const res = await send('POST', `/api/planning/tasks/export-pdf?date=${DATE}`, {
      taskIds: [TASK_ID],
      eventIds: [],
      gcalEvents: [],
      affaireIds: [],
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/pdf/);
    const buffer = Buffer.from(await res.arrayBuffer());
    assert.ok(buffer.subarray(0, 5).toString() === '%PDF-');
  });
});
