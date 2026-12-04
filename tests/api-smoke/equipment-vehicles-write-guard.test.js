#!/usr/bin/env node
/**
 * Tests — gardes d'écriture matériel & véhicules (`requireNotReadOnly`).
 *
 * Parc matériel : équipement (création, mise à jour, photo, temps d'utilisation),
 * assignations (création, retour), demande de ticket SAV, listes d'équipement
 * (création, suppression) et upload de photos d'équipement.
 * Véhicules : upload de photos et création de demande de réservation.
 *
 * Reste ouverte volontairement : `POST /api/equipment/report` (détails groupés
 * d'une sélection, aucune écriture).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import {
  setupEquipmentAssignmentsRoutes,
  setupEquipmentListsRoutes,
  setupEquipmentRoutes,
  setupSavTicketsRoutes,
} from '../../apps/api/equipmentRoutes.js';
import { requireNotReadOnly } from '../../apps/api/middleware/authorize.js';
import { setupVehicleRoutes } from '../../apps/api/vehicleRoutes.js';

const USERS = {
  admin: { id: 301, name: 'parc-admin', isAdmin: true, permissions: {} },
  standard: { id: 302, name: 'parc-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 303, name: 'parc-lecture', isAdmin: false, permissions: { read_only: true } },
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
      `${key}@parc-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupEquipmentRoutes(app, authenticateToken, passThrough);
  setupEquipmentAssignmentsRoutes(app, authenticateToken);
  setupSavTicketsRoutes(app, authenticateToken, passThrough, passThrough);
  setupEquipmentListsRoutes(app, authenticateToken, passThrough);
  setupVehicleRoutes(app, authenticateToken, passThrough, passThrough, requireNotReadOnly);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('matériel & véhicules — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/equipment', { name: 'Matériel garde' }],
    ['PUT', '/api/equipment/1', { name: 'Matériel garde' }],
    ['PATCH', '/api/equipment/1/photo', { photo: 'x.jpg' }],
    ['POST', '/api/equipment/1/usage-time', { hours: 2 }],
    ['POST', '/api/equipment-assignments', {}],
    ['PUT', '/api/equipment-assignments/1/return', {}],
    ['POST', '/api/sav-tickets/request', { equipment_id: 1, title: 'Panne' }],
    ['POST', '/api/equipment-lists', { equipment_id: 1, list_type: 'favorite' }],
    ['DELETE', '/api/equipment-lists', { equipment_id: 1, list_type: 'favorite' }],
    ['POST', '/api/equipment-photos/upload', {}],
    ['POST', '/api/vehicle-photos/upload', {}],
    ['POST', '/api/reservation-requests', { vehicle_id: 1 }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('matériel & véhicules — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/equipment', {}],
    ['PUT', '/api/equipment/1', {}],
    ['PATCH', '/api/equipment/1/photo', {}],
    ['POST', '/api/equipment/1/usage-time', {}],
    ['POST', '/api/equipment-assignments', {}],
    ['PUT', '/api/equipment-assignments/1/return', {}],
    ['POST', '/api/sav-tickets/request', {}],
    ['POST', '/api/equipment-lists', {}],
    ['DELETE', '/api/equipment-lists', {}],
    ['POST', '/api/equipment-photos/upload', {}],
    ['POST', '/api/vehicle-photos/upload', {}],
    ['POST', '/api/reservation-requests', {}],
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

describe('matériel — lectures toujours ouvertes en lecture seule', () => {
  it('autorise le rapport d’équipements (lecture)', async () => {
    const { status } = await send('readOnly', 'POST', '/api/equipment/report', {});

    assert.equal(status, 400, `statut inattendu: ${status} (sélection manquante attendue)`);
  });

  it('autorise la lecture de la liste du matériel', async () => {
    const { status } = await send('readOnly', 'GET', '/api/equipment');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
