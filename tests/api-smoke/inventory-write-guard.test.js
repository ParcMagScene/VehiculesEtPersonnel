#!/usr/bin/env node
/**
 * Tests — garde d'écriture du module inventaire (`requireNotReadOnly`).
 *
 * Emplacements, prix, moteur de prix, anomalies, comptages, cache de stats et
 * classification ABC étaient modifiables par tout compte authentifié, y compris
 * en lecture seule. Les 11 écritures sont désormais refusées à ces comptes, sans
 * changement pour les autres profils. Les lectures restent ouvertes.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupInventoryRoutes } from '../../apps/api/inventoryRoutes.js';

const USERS = {
  admin: { id: 271, name: 'inventaire-admin', isAdmin: true, permissions: {} },
  standard: { id: 272, name: 'inventaire-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 273,
    name: 'inventaire-lecture',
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
      `${key}@inventaire-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupInventoryRoutes(app, authenticateToken);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('inventaire — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/inventory/locations', { name: 'Dépôt garde' }],
    ['PUT', '/api/inventory/locations/1', { name: 'Dépôt garde' }],
    ['DELETE', '/api/inventory/locations/1', undefined],
    ['POST', '/api/inventory/prices', {}],
    ['POST', '/api/inventory/price-engine/batch', { item_ids: [1] }],
    ['POST', '/api/inventory/price-engine/fusion', { stock_item_id: 1, prices: [] }],
    ['PUT', '/api/inventory/anomalies/1', { status: 'resolved' }],
    ['POST', '/api/inventory/anomalies/detect', {}],
    ['POST', '/api/inventory/count', { items: [] }],
    ['POST', '/api/inventory/stats/refresh', {}],
    ['POST', '/api/inventory/abc-classify', {}],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('inventaire — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/inventory/locations', { name: 'Dépôt garde', code: 'GARDE-1' }],
    ['PUT', '/api/inventory/locations/1', { name: 'Dépôt garde' }],
    ['DELETE', '/api/inventory/locations/1', undefined],
    ['POST', '/api/inventory/prices', {}],
    ['POST', '/api/inventory/price-engine/batch', {}],
    ['POST', '/api/inventory/price-engine/fusion', {}],
    ['PUT', '/api/inventory/anomalies/1', {}],
    ['POST', '/api/inventory/anomalies/detect', {}],
    ['POST', '/api/inventory/count', {}],
    ['POST', '/api/inventory/stats/refresh', {}],
    ['POST', '/api/inventory/abc-classify', {}],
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

describe('inventaire — lectures toujours ouvertes en lecture seule', () => {
  it('autorise la liste des emplacements', async () => {
    const { status } = await send('readOnly', 'GET', '/api/inventory/locations');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
