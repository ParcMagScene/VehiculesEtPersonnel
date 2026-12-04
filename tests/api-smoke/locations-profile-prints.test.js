#!/usr/bin/env node
/**
 * Tests — `requireNotReadOnly` sur la création de lieu, et écritures libre-service
 * laissées ouvertes.
 *
 * - `POST /api/locations` : 403 pour un compte en lecture seule.
 * - `PATCH /api/users/me` (profil) : reste ouvert, il ne touche que la fiche du
 *   compte connecté.
 * - `POST /api/prints` : reste ouvert, c'est une ligne d'audit « document imprimé ».
 * - `POST /api/personal-actions/perform` : déjà refusé en lecture seule par un
 *   contrôle en ligne dépendant du compte *personnel* lié (non testé ici, il faut
 *   un compte Equipe et des identifiants personnels).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupLocationsRoutes } from '../../apps/api/locationsRoutes.js';
import { setupPrintJournalRoutes } from '../../apps/api/printJournalRoutes.js';
import { setupProfileRoutes } from '../../apps/api/profileRoutes.js';

const USERS = {
  admin: { id: 351, name: 'lieux-admin', isAdmin: true, permissions: {} },
  standard: { id: 352, name: 'lieux-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 353, name: 'lieux-lecture', isAdmin: false, permissions: { read_only: true } },
};

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'standard';
  req.user = { ...USERS[key] };
  next();
}

function passThrough(_req, _res, next) {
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
      `${key}@lieux-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupLocationsRoutes(app, authenticateToken, passThrough);
  setupProfileRoutes(app, authenticateToken, passThrough);
  setupPrintJournalRoutes(app, authenticateToken, passThrough);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('lieux — la création est refusée en lecture seule', () => {
  it('refuse POST /api/locations', async () => {
    const { status, body } = await send('readOnly', 'POST', '/api/locations', {
      name: 'Salle garde',
      type: 'Salle de spectacle',
    });

    assert.equal(status, 403, `statut inattendu: ${status}`);
    assert.match(body?.error || '', /lecture seule/i);
  });

  it('refuse PUT /api/locations/:id', async () => {
    const { status, body } = await send('readOnly', 'PUT', '/api/locations/1', {
      name: 'Salle garde',
      type: 'Salle de spectacle',
    });

    assert.equal(status, 403, `statut inattendu: ${status}`);
    assert.match(body?.error || '', /lecture seule/i);
  });

  it('laisse passer un compte standard (validation ensuite)', async () => {
    const { status, body } = await send('standard', 'POST', '/api/locations', {
      name: 'Salle standard',
      type: 'Salle de spectacle',
    });

    assert.notEqual(status, 401, 'le compte de test doit être authentifié');
    assert.doesNotMatch(String(body?.error || ''), /lecture seule/i);
  });

  it('laisse passer un compte standard sur PUT /api/locations/:id', async () => {
    const { status, body } = await send('standard', 'PUT', '/api/locations/1', {});

    assert.notEqual(status, 401, 'le compte de test doit être authentifié');
    assert.doesNotMatch(String(body?.error || ''), /lecture seule/i);
  });
});

describe('écritures libre-service — ouvertes en lecture seule', () => {
  it('autorise la mise à jour de son propre nom', async () => {
    const { status, body } = await send('readOnly', 'PATCH', '/api/users/me', {
      name: 'Compte lecture seule',
    });

    assert.notEqual(status, 403, 'régler son propre nom n’est pas une écriture métier');
    assert.doesNotMatch(String(body?.error || ''), /lecture seule/i);
  });

  it('autorise le journal d’impression (ligne d’audit)', async () => {
    const { status, body } = await send('readOnly', 'POST', '/api/prints', {
      documentType: 'affaire',
      title: 'Document test',
      filename: 'document-test.pdf',
      reference: 'TEST-1',
    });

    assert.notEqual(status, 403, 'journaliser une impression n’est pas une écriture métier');
    assert.doesNotMatch(String(body?.error || ''), /lecture seule/i);
  });
});
