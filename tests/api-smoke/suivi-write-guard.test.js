#!/usr/bin/env node
/**
 * Tests — garde d'écriture du module suivi (`requireNotReadOnly`).
 *
 * Les écritures Suivi (récurrences, fiches quotidiennes, entrées, reports,
 * tickets d'incidents) étaient ouvertes à tout compte authentifié : un compte
 * en lecture seule pouvait modifier les fiches. Elles sont désormais refusées à
 * ces comptes, sans changement pour les autres profils (les contrôles de
 * propriété par personne continuent de s'appliquer).
 *
 * Restent ouvertes volontairement : les exports PDF (`batch/pdf`,
 * `batch/print`, aucune écriture en base) et `personal-auth` (échange de PIN).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupSuiviRoutes } from '../../apps/api/suiviRoutes.js';

const USERS = {
  admin: { id: 251, name: 'suivi-admin', isAdmin: true, permissions: {} },
  standard: { id: 252, name: 'suivi-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 253, name: 'suivi-lecture', isAdmin: false, permissions: { read_only: true } },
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
    body: contentType.includes('application/json') ? await res.json().catch(() => null) : null,
  };
}

before(async () => {
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@suivi-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupSuiviRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('suivi — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/suivi/recurring/1', { title: 'Récurrence', period: 'AM', recurrence: 'daily' }],
    ['PUT', '/api/suivi/recurring/rec-1', { title: 'Récurrence modifiée' }],
    ['DELETE', '/api/suivi/recurring/rec-1', undefined],
    ['PATCH', '/api/suivi/tache/entry-1', { completed: 1 }],
    ['POST', '/api/suivi/incidents/tickets', { week_key: '2026-W49', affaire_num: 'AF1' }],
    ['DELETE', '/api/suivi/incidents/tickets/ticket-1', undefined],
    ['POST', '/api/suivi/entries/1/postpone', { target_date: '2026-12-05', target_period: 'AM' }],
    ['POST', '/api/suivi/1/2026-12-05', { entries: [] }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('suivi — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/suivi/recurring/1', {}],
    ['PUT', '/api/suivi/recurring/rec-1', { title: 'Récurrence modifiée' }],
    ['DELETE', '/api/suivi/recurring/rec-1', undefined],
    ['PATCH', '/api/suivi/tache/entry-1', { completed: 1 }],
    ['POST', '/api/suivi/incidents/tickets', {}],
    ['DELETE', '/api/suivi/incidents/tickets/ticket-1', undefined],
    ['POST', '/api/suivi/entries/1/postpone', { target_date: '2026-12-05', target_period: 'AM' }],
    ['POST', '/api/suivi/1/2026-12-05', { entries: [] }],
  ];

  for (const [method, path, body] of allowed) {
    it(`laisse passer un compte standard sur ${method} ${path}`, async () => {
      const { status, body: payload } = await send('standard', method, path, body);

      assert.notEqual(status, 401, 'le compte de test doit être authentifié');
      assert.doesNotMatch(
        String(payload?.error || ''),
        /lecture seule/i,
        `la garde d’écriture ne doit pas refuser un compte standard (statut ${status})`,
      );
    });
  }
});

describe('suivi — exports et lectures toujours ouverts en lecture seule', () => {
  it('autorise l’export PDF batch (lecture)', async () => {
    const { status } = await send('readOnly', 'POST', '/api/suivi/batch/pdf', {});

    assert.equal(status, 400, `statut inattendu: ${status} (sheetIds manquant attendu)`);
  });

  it('autorise l’export impression batch (lecture)', async () => {
    const { status } = await send('readOnly', 'POST', '/api/suivi/batch/print', {});

    assert.equal(status, 400, `statut inattendu: ${status} (sheetIds manquant attendu)`);
  });

  it('autorise l’échange de PIN personal-auth à un compte lecture seule', async () => {
    const { status } = await send('readOnly', 'POST', '/api/suivi/personal-auth', {});

    assert.notEqual(status, 403, 'personal-auth n’est pas une écriture métier');
  });

  it('autorise la lecture des récurrences d’une personne', async () => {
    const { status } = await send('readOnly', 'GET', '/api/suivi/recurring/1');

    assert.notEqual(status, 403, 'la lecture des récurrences reste ouverte');
  });
});
