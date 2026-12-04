#!/usr/bin/env node
/**
 * Tests — gardes d'écriture `trip-details` et contrôles périodiques.
 *
 * `configRoutes.js` : création, mise à jour, suppression, lien et délie de
 * détails de trajet. `controlesPeriodiquesRoutes.js` : création et mise à jour
 * d'un contrôle, enregistrement d'une réalisation.
 *
 * Restent ouverts volontairement :
 * - `/api/config/*` (administrateurs) ;
 * - les écritures clients (`POST/PUT/DELETE /api/clients`), qui répondent
 *   désormais 410 Gone vers `/api/annuaire/clients` sans écrire en base ;
 * - les écritures Google OAuth utilisateur supprimées (même 410, Service
 *   Account à la place) ;
 * - le référentiel de types de contrôle, la suppression d'un contrôle et le
 *   recalcul global (administrateurs).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupClientsRoutes } from '../../apps/api/clientsRoutes.js';
import { setupConfigRoutes } from '../../apps/api/configRoutes.js';
import { setupControlesPeriodiquesRoutes } from '../../apps/api/controlesPeriodiquesRoutes.js';
import db from '../../apps/api/database.js';

const USERS = {
  admin: { id: 331, name: 'config-admin', isAdmin: true, permissions: {} },
  standard: { id: 332, name: 'config-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 333, name: 'config-lecture', isAdmin: false, permissions: { read_only: true } },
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
      `${key}@config-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupConfigRoutes(app, authenticateToken, passThrough);
  setupControlesPeriodiquesRoutes(app, authenticateToken, passThrough);
  setupClientsRoutes(app, authenticateToken, passThrough);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('trip-details & contrôles — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/trip-details', { affaire_id: 1, driver_id: 1 }],
    ['PUT', '/api/trip-details/1', { driver_id: 1 }],
    ['DELETE', '/api/trip-details/1', undefined],
    ['POST', '/api/trip-details/link', { affaire_id: 1, planning_task_id: 1 }],
    ['POST', '/api/trip-details/unlink', { affaire_id: 1 }],
    ['POST', '/api/controls', { equipment_id: 1 }],
    ['PUT', '/api/controls/1', { status: 'done' }],
    ['POST', '/api/controls/perform/1', { result: 'ok' }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('trip-details & contrôles — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/trip-details', {}],
    ['PUT', '/api/trip-details/1', {}],
    ['DELETE', '/api/trip-details/1', undefined],
    ['POST', '/api/trip-details/link', {}],
    ['POST', '/api/trip-details/unlink', {}],
    ['POST', '/api/controls', {}],
    ['PUT', '/api/controls/1', {}],
    ['POST', '/api/controls/perform/1', {}],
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

describe('écritures clients — redirection 410 quelle que soit la permission', () => {
  it('répond 410 Gone (et non 403) en lecture seule', async () => {
    const { status } = await send('readOnly', 'POST', '/api/clients', {});

    assert.equal(status, 410, `statut inattendu: ${status}`);
  });
});
