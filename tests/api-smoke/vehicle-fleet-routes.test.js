#!/usr/bin/env node
/**
 * Tests — routes flotte véhicules (`vehicleFleetRoutes.js`).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupVehicleFleetRoutes } from '../../apps/api/vehicleFleetRoutes.js';

const VEHICLE_ID = 'V-TEST-1';
let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user =
    req.get('x-test-user') === 'admin'
      ? { id: 771, name: 'fleet-test', isAdmin: true, permissions: {} }
      : { id: 772, name: 'fleet-user', isAdmin: false, permissions: {} };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ success: false, error: 'Accès refusé' });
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
  return { status: res.status, body: await res.json().catch(() => null) };
}

function cleanup() {
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
}

before(async () => {
  cleanup();
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(771, 'fleet@test.local', 'fleet-test', 'not-a-real-hash', 1, '{}');

  const app = express();
  app.use(express.json());
  setupVehicleFleetRoutes(app, authenticateToken, requireAdmin);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('véhicules — flotte', () => {
  it('crée, liste et modifie un véhicule', async () => {
    const initial = await send('admin', 'GET', '/api/vehicles');
    assert.equal(initial.status, 200);
    assert.ok(Array.isArray(initial.body));
    assert.ok(!initial.body.some((v) => v.id === VEHICLE_ID));

    const invalid = await send('admin', 'POST', '/api/vehicles', {});
    assert.equal(invalid.status, 400);

    const forbidden = await send('user', 'POST', '/api/vehicles', {
      id: VEHICLE_ID,
      name: 'Camion test',
      type: 'truck',
    });
    assert.equal(forbidden.status, 403);

    const created = await send('admin', 'POST', '/api/vehicles', {
      id: VEHICLE_ID,
      name: 'Camion test',
      type: 'truck',
      category: 'utilitaire',
      registration: 'AB-123-CD',
      brand: 'Renault',
      model: 'Master',
      kilometrage: 1000,
      is_insured: true,
      is_location: true,
      daily_rate: 100,
      weekly_rate: 500,
      monthly_rate: 1500,
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.id, VEHICLE_ID);
    assert.equal(created.body.name, 'Camion test');
    assert.equal(created.body.kilometrage, 1000);
    assert.equal(created.body.is_location, 1);
    assert.equal(created.body.is_insured, 1);
    assert.equal(created.body.daily_rate, 100);

    const list = await send('admin', 'GET', '/api/vehicles');
    assert.equal(list.status, 200);
    const mapped = list.body.find((v) => v.id === VEHICLE_ID);
    assert.ok(mapped);
    assert.equal(mapped.name, 'Camion test');
    assert.equal(mapped.category, 'utilitaire');
    assert.equal(mapped.registration, 'AB-123-CD');
    assert.equal(mapped.kilometrage, 1000);
    assert.equal(mapped.isLocation, true);
    assert.equal(mapped.isInsured, 1);
    assert.equal(mapped.dailyRate, 100);
    assert.equal(mapped.weeklyRate, 500);
    assert.equal(mapped.monthlyRate, 1500);
    assert.equal(mapped.orderIndex, 0);

    const badKm = await send('admin', 'PUT', `/api/vehicles/${VEHICLE_ID}`, {
      name: 'Camion test',
      type: 'truck',
      kilometrage: 500,
    });
    assert.equal(badKm.status, 400);
    assert.match(badKm.body.error, /kilométrage actuel \(1000 km\)/);

    const updated = await send('admin', 'PUT', `/api/vehicles/${VEHICLE_ID}`, {
      name: 'Camion modifié',
      type: 'truck',
      category: 'utilitaire',
      registration: 'AB-123-CD',
      brand: 'Renault',
      model: 'Master 2',
      kilometrage: 1500,
      status: 'maintenance',
      is_location: true,
      daily_rate: 120,
      weekly_rate: 550,
      monthly_rate: 1600,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Camion modifié');
    assert.equal(updated.body.model, 'Master 2');
    assert.equal(updated.body.kilometrage, 1500);
    assert.equal(updated.body.status, 'maintenance');
    assert.equal(updated.body.daily_rate, 120);

    const afterUpdate = await send('admin', 'GET', '/api/vehicles');
    const refreshed = afterUpdate.body.find((v) => v.id === VEHICLE_ID);
    assert.ok(refreshed);
    assert.equal(refreshed.name, 'Camion modifié');
    assert.equal(refreshed.kilometrage, 1500);
    assert.equal(refreshed.status, 'maintenance');
    assert.equal(refreshed.dailyRate, 120);
  });

  it('supprime un véhicule et refuse un identifiant inconnu', async () => {
    const missing = await send('admin', 'DELETE', '/api/vehicles/V-INCONNU');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Véhicule non trouvé' });

    const removed = await send('admin', 'DELETE', `/api/vehicles/${VEHICLE_ID}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const list = await send('admin', 'GET', '/api/vehicles');
    assert.equal(list.status, 200);
    assert.ok(!list.body.some((v) => v.id === VEHICLE_ID));

    const again = await send('admin', 'DELETE', `/api/vehicles/${VEHICLE_ID}`);
    assert.equal(again.status, 404);
  });
});
