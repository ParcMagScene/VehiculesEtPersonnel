#!/usr/bin/env node
/**
 * Tests API — historique, prix et reporting location (`vehicleRentalRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupVehicleRentalRoutes } from '../../apps/api/vehicleRentalRoutes.js';

const VEHICLE_ID = 'V-SMOKE-R';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { id: 794, name: 'rental-admin', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function get(path) {
  const res = await fetch(`${baseUrl}${path}`);
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
  db.prepare(
    `INSERT INTO vehicles (id, name, type, is_location, daily_rate, weekly_rate, monthly_rate)
     VALUES (?, ?, ?, 1, 100, 500, 1500)`,
  ).run(VEHICLE_ID, 'Vehicule test location', 'van');
  const app = express();
  app.use(express.json());
  setupVehicleRentalRoutes(app, authenticateToken, requireAdmin);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('véhicules — location et historique', () => {
  it('expose l’historique et calcule un prix', async () => {
    const history = await get('/api/history/vehicle/V-SMOKE');
    assert.equal(history.status, 200);

    const missing = await get('/api/rental/calculate-price');
    assert.equal(missing.status, 400);

    const price = await get(
      `/api/rental/calculate-price?vehicleId=${VEHICLE_ID}&startDate=2099-07-01&startPeriod=AM&endDate=2099-07-03&endPeriod=PM`,
    );
    assert.equal(price.status, 200, JSON.stringify(price.body));
    assert.equal(typeof price.body.price, 'number');
    assert.equal(price.body.isLocation, true);
  });

  it('renvoie le reporting location', async () => {
    const report = await get('/api/rental/reporting');
    assert.equal(report.status, 200);
    assert.ok(report.body.totals);
  });
});
