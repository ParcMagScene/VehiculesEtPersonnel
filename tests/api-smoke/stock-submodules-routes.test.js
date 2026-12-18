#!/usr/bin/env node
/**
 * Tests API — sous-modules stock extraits de stockRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - categories : GET /api/stock/categories ;
 * - items : GET /api/stock/items ;
 * - movements : GET /api/stock/movements ;
 * - import : GET /api/stock/import/category-map ;
 * - stats : GET /api/stock/stats.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:24123';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:24123';

const { default: db } = await import('../../apps/api/database.js');
const {
  setupStockCategoriesRoutes,
  setupStockImportRoutes,
  setupStockItemsRoutes,
  setupStockMovementsRoutes,
  setupStockStatsRoutes,
} = await import('../../apps/api/stockRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'stock-test', isAdmin: true, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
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
  const app = express();
  app.use(express.json());
  setupStockCategoriesRoutes(app, authenticateToken, passThrough);
  setupStockItemsRoutes(app, authenticateToken, passThrough);
  setupStockMovementsRoutes(app, authenticateToken, passThrough);
  setupStockImportRoutes(app, authenticateToken, passThrough);
  setupStockStatsRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('stock — sous-modules', () => {
  it('liste les catégories et les articles', async () => {
    const categories = await send('GET', '/api/stock/categories');
    assert.equal(categories.status, 200);
    assert.ok(Array.isArray(categories.body));

    const items = await send('GET', '/api/stock/items');
    assert.equal(items.status, 200);
    assert.ok(items.body);
  });

  it('liste les mouvements de stock', async () => {
    const movements = await send('GET', '/api/stock/movements');
    assert.equal(movements.status, 200);
    assert.ok(Array.isArray(movements.body.movements));
    assert.equal(typeof movements.body.total, 'number');
  });

  it('expose le mapping d’import et les statistiques', async () => {
    const mapping = await send('GET', '/api/stock/import/category-map');
    assert.equal(mapping.status, 200);
    assert.ok(mapping.body);

    const stats = await send('GET', '/api/stock/stats');
    assert.equal(stats.status, 200);
    assert.equal(typeof stats.body.totalItems, 'number');
  });
});
