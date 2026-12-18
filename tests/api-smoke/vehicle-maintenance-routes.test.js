#!/usr/bin/env node
/**
 * Tests API — maintenances (`vehicleMaintenanceRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupVehicleMaintenanceRoutes } from '../../apps/api/vehicleMaintenanceRoutes.js';

const VEHICLE_ID = 'V-SMOKE-M';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { id: 793, name: 'maint-admin', isAdmin: true, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
  next();
}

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

function cleanup() {
  db.prepare('DELETE FROM maintenances WHERE vehicle_id = ?').run(VEHICLE_ID);
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
}

before(async () => {
  cleanup();
  db.prepare(
    "INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (793, 'maint-admin@planning-test.local', 'maint-admin', 'x', 1, '{}')",
  ).run();
  db.prepare('INSERT OR IGNORE INTO vehicles (id, name, type) VALUES (?, ?, ?)').run(
    VEHICLE_ID,
    'Vehicule test maintenance',
    'truck',
  );
  const app = express();
  app.use(express.json());
  setupVehicleMaintenanceRoutes(app, authenticateToken, passThrough, passThrough);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  db.prepare('DELETE FROM users WHERE id = 793').run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('véhicules — maintenances', () => {
  it('liste et crée une maintenance', async () => {
    const list = await send('GET', '/api/maintenances');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));

    const invalid = await send('POST', '/api/maintenances', {});
    assert.equal(invalid.status, 400);

    const created = await send('POST', '/api/maintenances', {
      vehicle_id: VEHICLE_ID,
      type: 'vidange',
      status: 'scheduled',
      description: 'Maintenance smoke',
    });
    assert.ok([200, 201].includes(created.status), JSON.stringify(created.body));
  });

  it('renvoie 404 pour une suppression inconnue', async () => {
    const missing = await send('DELETE', '/api/maintenances/999999999');
    assert.equal(missing.status, 404);
  });
});
