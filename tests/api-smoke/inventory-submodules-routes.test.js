#!/usr/bin/env node
/**
 * Tests API — sous-modules inventaire extraits de inventoryRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - locations : GET /api/inventory/locations ;
 * - prices : GET /api/inventory/price-engine/:itemId ;
 * - anomalies : GET /api/inventory/anomalies ;
 * - stats : GET /api/inventory/alerts.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupInventoryAnomalyRoutes } = await import('../../apps/api/inventoryAnomalyRoutes.js');
const { setupInventoryLocationRoutes } = await import('../../apps/api/inventoryLocationRoutes.js');
const { setupInventoryPriceRoutes } = await import('../../apps/api/inventoryPriceRoutes.js');
const { setupInventoryRoutes } = await import('../../apps/api/inventoryRoutes.js');
const { setupInventoryStatsRoutes } = await import('../../apps/api/inventoryStatsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticate(req, _res, next) {
  req.user = { id: 777, name: 'inventory-test', isAdmin: true, permissions: {} };
  next();
}

let server;
let baseUrl;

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

before(async () => {
  assert.equal(typeof setupInventoryRoutes, 'function');
  const app = express();
  app.use(express.json());
  setupInventoryLocationRoutes(app, authenticate);
  setupInventoryPriceRoutes(app, authenticate);
  setupInventoryAnomalyRoutes(app, authenticate);
  setupInventoryStatsRoutes(app, authenticate);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('inventaire — sous-modules', () => {
  it('liste les emplacements', async () => {
    const locations = await send('GET', '/api/inventory/locations');
    assert.equal(locations.status, 200);
    assert.ok(Array.isArray(locations.body));
  });

  it('refuse le moteur de prix pour un article inconnu', async () => {
    const missing = await send('GET', '/api/inventory/price-engine/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Article non trouvé' });
  });

  it('liste les anomalies', async () => {
    const anomalies = await send('GET', '/api/inventory/anomalies');
    assert.equal(anomalies.status, 200);
    assert.ok(anomalies.body);
  });

  it('liste les alertes de stock bas', async () => {
    const alerts = await send('GET', '/api/inventory/alerts');
    assert.equal(alerts.status, 200);
    assert.ok(Array.isArray(alerts.body));
  });
});
