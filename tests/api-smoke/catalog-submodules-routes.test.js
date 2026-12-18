#!/usr/bin/env node
/**
 * Tests API — sous-modules catalogue extraits de catalogRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - catalog : GET /api/catalog/equipment/:id ;
 * - flightcases : GET /api/flightcases ;
 * - trucks : GET /api/trucks/models ;
 * - reservation : GET /api/reservations/:id/equipment.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const {
  setupCatalogRoutes,
  setupFlightcasesRoutes,
  setupReservationEquipmentRoutes,
  setupTruckModelsRoutes,
} = await import('../../apps/api/catalogRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'catalog-test', isAdmin: true, permissions: {} };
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
  setupCatalogRoutes(app, authenticateToken, passThrough);
  setupFlightcasesRoutes(app, authenticateToken, passThrough);
  setupTruckModelsRoutes(app, authenticateToken, passThrough);
  setupReservationEquipmentRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('catalogue — sous-modules', () => {
  it('refuse un équipement catalogue inconnu', async () => {
    const missing = await send('GET', '/api/catalog/equipment/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, {
      success: false,
      error: 'Équipement catalogue non trouvé',
    });
  });

  it('liste les flight-cases et les modèles de camions', async () => {
    const flightcases = await send('GET', '/api/flightcases');
    assert.equal(flightcases.status, 200);
    assert.ok(Array.isArray(flightcases.body));

    const trucks = await send('GET', '/api/trucks/models');
    assert.equal(trucks.status, 200);
    assert.ok(Array.isArray(trucks.body));
  });

  it('renvoie les équipements d’une réservation inconnue', async () => {
    const equipment = await send('GET', '/api/reservations/999999/equipment');
    assert.equal(equipment.status, 200);
    assert.ok(equipment.body);
  });
});
