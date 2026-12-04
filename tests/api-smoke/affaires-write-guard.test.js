#!/usr/bin/env node
/**
 * Tests — garde d'écriture du module affaires (`requireNotReadOnly`).
 *
 * Les écritures `/api/affaires*` (affaires, opérations, liaisons entre
 * affaires, transitions de statut, templates d'étapes, synchro Google) étaient
 * ouvertes à tout compte authentifié. Elles sont désormais refusées aux
 * comptes en lecture seule, sans changement pour les autres profils.
 *
 * Deux exceptions volontaires :
 *   - `POST /api/affaires/:id/bp/annotate` n'écrit rien (agrégat en lecture
 *     pour l'écran d'annotation) et reste donc accessible en lecture seule ;
 *   - `DELETE /api/affaires/:id` reste réservé aux administrateurs
 *     (`requireAdmin`), il n'est pas concerné par cette garde.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupAffairesRoutes } from '../../apps/api/affairesRoutes.js';
import db from '../../apps/api/database.js';

const USERS = {
  admin: { id: 221, name: 'affaires-admin', isAdmin: true, permissions: {} },
  standard: { id: 222, name: 'affaires-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 223,
    name: 'affaires-lecture',
    isAdmin: false,
    permissions: { read_only: true },
  },
};

const AFFAIRE_1 = 'AF-GUARD-1';
const AFFAIRE_2 = 'AF-GUARD-2';

let server;
let baseUrl;
let affaire1Id;
let affaire2Id;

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

async function createAffaire(numeroAffaire) {
  const { status, body } = await send('standard', 'POST', '/api/affaires', {
    numero_affaire: numeroAffaire,
    nom: `Affaire ${numeroAffaire}`,
    type: 'Prestation',
  });
  assert.equal(status, 201, `création de ${numeroAffaire} inattendue: ${status}`);
  return body.id;
}

before(async () => {
  // `created_by` référence users : les comptes de test doivent exister.
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@affaires-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupAffairesRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  affaire1Id = await createAffaire(AFFAIRE_1);
  affaire2Id = await createAffaire(AFFAIRE_2);
});

after(async () => {
  db.prepare('DELETE FROM affaire_links WHERE parent_affaire_id IN (?, ?) OR child_affaire_id IN (?, ?)').run(
    affaire1Id,
    affaire2Id,
    affaire1Id,
    affaire2Id,
  );
  db.prepare('DELETE FROM affaire_operations WHERE affaire_id IN (?, ?)').run(
    affaire1Id,
    affaire2Id,
  );
  db.prepare("DELETE FROM task_assignments WHERE affaire_num LIKE 'AF-GUARD-%'").run();
  db.prepare("DELETE FROM affaires WHERE numero_affaire LIKE 'AF-GUARD-%'").run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('affaires — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/affaires', { numero_affaire: 'AF-GUARD-RO' }],
    ['PUT', '/api/affaires/1', { numero_affaire: 'AF-GUARD-RO' }],
    ['PATCH', '/api/affaires/1/status', { status: 'planifiee' }],
    ['POST', '/api/affaires/1/apply-template', {}],
    ['POST', '/api/affaires/1/operations', { name: 'Op' }],
    ['PUT', '/api/affaires/1/operations/1', { name: 'Op' }],
    ['DELETE', '/api/affaires/1/operations/1', undefined],
    ['POST', '/api/affaires/1/operations/from-bls', {}],
    ['POST', '/api/affaires/1/links', { childAffaireId: 2 }],
    ['DELETE', '/api/affaires/1/links/1', undefined],
    ['POST', '/api/affaires/sync-google-events', { events: [] }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('affaires — écritures autorisées aux autres profils', () => {
  it('autorise un compte standard à créer puis modifier une affaire', async () => {
    const updated = await send('standard', 'PUT', `/api/affaires/${affaire1Id}`, {
      numero_affaire: AFFAIRE_1,
      nom: 'Affaire garde (modifiée)',
      type: 'Prestation',
    });

    assert.equal(updated.status, 200, `mise à jour inattendue: ${updated.status}`);
    assert.equal(updated.body?.nom, 'Affaire garde (modifiée)');
  });

  it('autorise un compte standard à changer le statut', async () => {
    const { status } = await send('standard', 'PATCH', `/api/affaires/${affaire1Id}/status`, {
      status: 'planifiee',
    });

    assert.notEqual(status, 403, 'la garde d’écriture ne doit pas bloquer un compte standard');
  });

  it('autorise un compte standard à appliquer un template d’étapes', async () => {
    const { status } = await send(
      'standard',
      'POST',
      `/api/affaires/${affaire1Id}/apply-template`,
      {},
    );

    assert.notEqual(status, 403, 'la garde d’écriture ne doit pas bloquer un compte standard');
  });

  it('autorise un compte standard à créer, modifier puis supprimer une opération', async () => {
    const created = await send('standard', 'POST', `/api/affaires/${affaire1Id}/operations`, {
      name: 'Opération garde',
    });
    assert.equal(created.status, 201, `création inattendue: ${created.status}`);
    const operationId = created.body?.id;
    assert.ok(operationId, 'id d’opération attendu');

    const updated = await send(
      'standard',
      'PUT',
      `/api/affaires/${affaire1Id}/operations/${operationId}`,
      { name: 'Opération garde (modifiée)' },
    );
    assert.equal(updated.status, 200, `mise à jour inattendue: ${updated.status}`);

    const deleted = await send(
      'standard',
      'DELETE',
      `/api/affaires/${affaire1Id}/operations/${operationId}`,
    );
    assert.equal(deleted.status, 200, `suppression inattendue: ${deleted.status}`);
  });

  it('autorise un compte standard à créer des opérations depuis les BL', async () => {
    const { status } = await send(
      'standard',
      'POST',
      `/api/affaires/${affaire1Id}/operations/from-bls`,
      {},
    );

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise un compte standard à lier puis délier deux affaires', async () => {
    const created = await send('standard', 'POST', `/api/affaires/${affaire1Id}/links`, {
      childAffaireId: affaire2Id,
    });
    assert.equal(created.status, 201, `liaison inattendue: ${created.status}`);
    const linkId = created.body?.linkId;
    assert.ok(linkId, 'linkId attendu');

    const deleted = await send('standard', 'DELETE', `/api/affaires/${affaire1Id}/links/${linkId}`);
    assert.equal(deleted.status, 200, `déliaison inattendue: ${deleted.status}`);
  });

  it('autorise un administrateur à synchroniser des événements Google', async () => {
    const { status, body } = await send('admin', 'POST', '/api/affaires/sync-google-events', {
      events: [],
    });

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.equal(body?.created, 0);
  });
});

describe('affaires — lectures toujours ouvertes en lecture seule', () => {
  it('autorise la liste des affaires', async () => {
    const { status } = await send('readOnly', 'GET', '/api/affaires?limit=5');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise l’agrégat d’annotation BP (lecture)', async () => {
    const { status } = await send('readOnly', 'POST', `/api/affaires/${AFFAIRE_1}/bp/annotate`, {});

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise la lecture des opérations de l’affaire', async () => {
    const { status } = await send('readOnly', 'GET', `/api/affaires/${affaire1Id}/operations`);

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
