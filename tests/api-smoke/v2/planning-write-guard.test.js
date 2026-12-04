#!/usr/bin/env node
/**
 * Tests — garde d'écriture du namespace Planning v2 (`requireNotReadOnly`).
 *
 * Les 6 écritures `/api/v2/planning/tasks*` (création, mise à jour,
 * suppression, batch, clear-completed, rollover) sont désormais refusées aux
 * comptes en lecture seule, comme leurs équivalents v1. Les lectures
 * (`GET /tasks`, `GET /tasks/:id`, `GET /events`, `GET /affaires`) restent
 * ouvertes à tout compte authentifié.
 *
 * Le feature flag `FEATURE_V2_PLANNING` est activé le temps du test : le
 * middleware le lit dans `process.env` à chaque requête.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../../apps/api/database.js';
import { setupPlanningV2Routes } from '../../../apps/api/v2/planningRoutes.js';

const USERS = {
  admin: { id: 211, name: 'v2-planning-admin', isAdmin: true, permissions: {} },
  standard: { id: 212, name: 'v2-planning-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 213,
    name: 'v2-planning-lecture',
    isAdmin: false,
    permissions: { read_only: true },
  },
};

let server;
let baseUrl;
let previousFlag;

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'standard';
  req.user = { ...USERS[key] };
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
  previousFlag = process.env.FEATURE_V2_PLANNING;
  process.env.FEATURE_V2_PLANNING = '1';

  // `created_by` référence users : les comptes de test doivent exister.
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@planning-v2-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupPlanningV2Routes(app, authenticateToken);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (previousFlag === undefined) delete process.env.FEATURE_V2_PLANNING;
  else process.env.FEATURE_V2_PLANNING = previousFlag;
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('v2/planning — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/v2/planning/tasks', { date: '2099-03-01' }],
    ['PUT', '/api/v2/planning/tasks/abc', { title: 'x' }],
    ['DELETE', '/api/v2/planning/tasks/abc', undefined],
    ['POST', '/api/v2/planning/tasks/batch', { items: [{ date: '2099-03-01' }] }],
    ['POST', '/api/v2/planning/tasks/clear-completed', { date: '2099-03-01' }],
    ['POST', '/api/v2/planning/tasks/rollover', { from_date: '2099-03-01' }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('v2/planning — écritures autorisées aux autres profils', () => {
  it('autorise un administrateur à créer, modifier puis supprimer une tâche', async () => {
    const created = await send('admin', 'POST', '/api/v2/planning/tasks', {
      date: '2099-03-02',
      section: 'manual',
      title: 'Tâche v2 garde',
      notes: 'planning-v2-write-guard',
    });
    assert.equal(created.status, 201, `création inattendue: ${created.status}`);
    const id = created.body?.data?.id;
    assert.ok(id, 'id attendu dans la réponse de création');

    const updated = await send('admin', 'PUT', `/api/v2/planning/tasks/${id}`, {
      title: 'Tâche v2 garde (modifiée)',
    });
    assert.equal(updated.status, 200, `mise à jour inattendue: ${updated.status}`);
    assert.equal(updated.body?.data?.title, 'Tâche v2 garde (modifiée)');

    const deleted = await send('admin', 'DELETE', `/api/v2/planning/tasks/${id}`);
    assert.equal(deleted.status, 200, `suppression inattendue: ${deleted.status}`);
    assert.equal(deleted.body?.data?.deleted, true);
  });

  it('autorise un compte standard non lecture seule (batch)', async () => {
    const { status, body } = await send('standard', 'POST', '/api/v2/planning/tasks/batch', {
      items: [{ date: '2099-03-03', section: 'manual', title: 'Lot v2 garde' }],
    });

    assert.equal(status, 201, `statut inattendu: ${status}`);
    assert.equal(body?.data?.created, 1);
  });

  it('autorise un compte standard non lecture seule (clear-completed)', async () => {
    const { status } = await send('standard', 'POST', '/api/v2/planning/tasks/clear-completed', {
      date: '2000-01-01',
    });

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise un compte standard non lecture seule (rollover)', async () => {
    const { status } = await send('standard', 'POST', '/api/v2/planning/tasks/rollover', {
      from_date: '2000-01-01',
    });

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});

describe('v2/planning — lectures toujours ouvertes en lecture seule', () => {
  it('autorise la liste des tâches', async () => {
    const { status, body } = await send('readOnly', 'GET', '/api/v2/planning/tasks?limit=1');

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.equal(body?.success, true);
  });

  it('autorise la liste des événements', async () => {
    const { status } = await send('readOnly', 'GET', '/api/v2/planning/events?limit=1');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise la liste des affaires planning', async () => {
    const { status } = await send('readOnly', 'GET', '/api/v2/planning/affaires?limit=1');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
