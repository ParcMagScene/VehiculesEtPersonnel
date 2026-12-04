#!/usr/bin/env node
/**
 * Tests — garde d'écriture des réservations (`requireNotReadOnly`).
 *
 * Les écritures de réservation (affectation d'équipement, retrait d'équipement,
 * changement de statut) étaient ouvertes à tout compte authentifié : un compte
 * en lecture seule pouvait modifier les réservations. Elles sont désormais
 * refusées à ces comptes, sans changement pour les autres profils.
 *
 * Le catalogue fournisseur (`supplier-articles`, `catalog-imports`) est déjà
 * gardé par `requireCatalogAccess`, et les routes `catalog`/`flightcases`/
 * `trucks` de `catalogRoutes.js` ne sont pas montées : rien à garder là.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupReservationEquipmentRoutes } from '../../apps/api/catalogRoutes.js';
import db from '../../apps/api/database.js';
import { requireNotReadOnly } from '../../apps/api/middleware/authorize.js';
import { setupVehicleRoutes } from '../../apps/api/vehicleRoutes.js';

const USERS = {
  admin: { id: 281, name: 'reservations-admin', isAdmin: true, permissions: {} },
  standard: { id: 282, name: 'reservations-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 283,
    name: 'reservations-lecture',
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
      `${key}@reservations-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupReservationEquipmentRoutes(app, authenticateToken);
  setupVehicleRoutes(app, authenticateToken, passThrough, passThrough, requireNotReadOnly);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('réservations — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/reservations/1/equipment', { equipment_id: 1, quantity: 1 }],
    ['DELETE', '/api/reservations/1/equipment/1', undefined],
    ['PATCH', '/api/reservations/1/status', { status: 'active' }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('réservations — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/reservations/1/equipment', {}],
    ['DELETE', '/api/reservations/1/equipment/1', undefined],
    ['PATCH', '/api/reservations/1/status', { status: 'active' }],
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

describe('réservations — lectures toujours ouvertes en lecture seule', () => {
  it('autorise la lecture de la liste des réservations', async () => {
    const { status } = await send('readOnly', 'GET', '/api/reservations?limit=1');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
