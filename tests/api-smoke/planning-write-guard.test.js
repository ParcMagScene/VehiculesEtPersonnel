#!/usr/bin/env node
/**
 * Tests — garde d'écriture du module planning (`requireNotReadOnly`).
 *
 * Les écritures planning (tâches, événements d'affichage, tâches récurrentes,
 * affectations, calendriers iCal, imports BL/BP) étaient ouvertes à tout compte
 * authentifié, y compris aux comptes en lecture seule. Elles sont désormais
 * refusées à ces derniers, sans changement pour les autres profils.
 *
 * Seul `POST /api/planning/tasks/export-pdf` reste ouvert : c'est un export en
 * lecture (le même handler est aussi exposé en GET).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupPlanningRoutes, stopPlanningRolloverCron } from '../../apps/api/planningRoutes.js';
import db from '../../apps/api/database.js';

const USERS = {
  admin: { id: 201, name: 'planning-admin', isAdmin: true, permissions: {} },
  standard: { id: 202, name: 'planning-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 203,
    name: 'planning-lecture',
    isAdmin: false,
    permissions: { read_only: true },
  },
};

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'standard';
  req.user = { ...USERS[key] };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function send(key, method, path, body) {
  const headers = { 'x-test-user': key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = res.headers.get('content-type') || '';

  return {
    status: res.status,
    contentType,
    body: contentType.includes('application/json') ? await res.json().catch(() => null) : null,
  };
}

before(async () => {
  // `created_by` référence users : les comptes de test doivent exister.
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@planning-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupPlanningRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  stopPlanningRolloverCron();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/planning/tasks', {}],
    ['POST', '/api/planning/tasks/batch', { tasks: [] }],
    [
      'POST',
      '/api/planning/tasks/associate-affaire',
      { taskIds: ['tache-1'], affaire_num: 'AF00001' },
    ],
    ['POST', '/api/planning/tasks/tache-1/merge', {}],
    ['PUT', '/api/planning/tasks/tache-1', {}],
    ['DELETE', '/api/planning/tasks/tache-1', undefined],
    ['PATCH', '/api/planning/tasks/tache-1/toggle-visible', undefined],
    ['POST', '/api/planning/display-events', {}],
    ['PUT', '/api/planning/display-events/evt-1', {}],
    ['DELETE', '/api/planning/display-events/evt-1', undefined],
    ['POST', '/api/planning/recurring-tasks', {}],
    ['DELETE', '/api/planning/recurring-tasks/rec-1', undefined],
    ['POST', '/api/planning/planning-assignments', {}],
    ['POST', '/api/planning/ical-calendars', {}],
    ['POST', '/api/planning/bl-imports', undefined],
    ['DELETE', '/api/planning/bl-imports/imp-1', undefined],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('planning — écritures autorisées aux autres profils', () => {
  it('autorise un compte standard non lecture seule (rollover)', async () => {
    const { status } = await send('standard', 'POST', '/api/planning/tasks/rollover', {
      fromDate: '2020-01-01',
    });

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise un administrateur (clear-completed)', async () => {
    const { status } = await send('admin', 'POST', '/api/planning/tasks/clear-completed', {
      date: '2020-01-01',
    });

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise un administrateur à créer une tâche récurrente', async () => {
    const { status, body } = await send('admin', 'POST', '/api/planning/recurring-tasks', {
      title: 'Tâche récurrente garde',
      section: 'atelier',
      time: '08:00',
      period: 'AM',
      recurrence: 'daily',
    });

    assert.ok([200, 201].includes(status), `statut inattendu: ${status} (${body?.error || ''})`);
    if (body?.id) {
      const { status: deleteStatus } = await send(
        'admin',
        'DELETE',
        `/api/planning/recurring-tasks/${body.id}`,
      );
      assert.equal(deleteStatus, 200, `nettoyage inattendu: ${deleteStatus}`);
    }
  });
});

describe('planning — lectures toujours ouvertes en lecture seule', () => {
  it('autorise la consultation des événements d’affichage', async () => {
    const { status } = await send('readOnly', 'GET', '/api/planning/display-events');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise l’export PDF des tâches (lecture)', async () => {
    const { status, contentType } = await send(
      'readOnly',
      'POST',
      '/api/planning/tasks/export-pdf?date=2020-01-01',
      {},
    );

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.match(contentType, /application\/pdf/);
  });
});
