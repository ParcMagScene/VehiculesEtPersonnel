#!/usr/bin/env node
/**
 * Tests — gardes d'écriture des namespaces v2 restants (`requireNotReadOnly`).
 *
 * Couvre les écritures v2 du matériel (assignation, libération, localisation,
 * régénération d'UID), du SAV (pièces, statut de pièce, transition de ticket), des
 * commandes/devis (transitions, réceptions, conversion) et des affaires, toutes
 * refusées aux comptes en lecture seule en plus de leur feature flag.
 *
 * Reste ouverte volontairement : `POST /api/v2/conflicts/check`, qui ne fait que
 * calculer les conflits d'une personne (aucune écriture).
 *
 * Les flags `FEATURE_V2_*` sont activés le temps du test ; le middleware les lit
 * dans `process.env` à chaque requête.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupAffairesV2Routes } from '../../apps/api/v2/affairesRoutes.js';
import { setupConflictsV2Routes } from '../../apps/api/v2/conflictsRoutes.js';
import { setupEquipmentAssignmentsV2Routes } from '../../apps/api/v2/equipmentAssignmentsRoutes.js';
import { setupEquipmentUidV2Routes } from '../../apps/api/v2/equipmentUidRoutes.js';
import { setupLocationsV2Routes } from '../../apps/api/v2/locationsRoutes.js';
import { setupOrdersV2Routes } from '../../apps/api/v2/ordersRoutes.js';
import { setupSavV2Routes } from '../../apps/api/v2/savRoutes.js';

const FLAGS = [
  'FEATURE_V2_AFFAIRES',
  'FEATURE_V2_CONFLICTS',
  'FEATURE_V2_EQUIPMENT_ASSIGNMENTS',
  'FEATURE_V2_EQUIPMENT_UID',
  'FEATURE_V2_LOCATIONS',
  'FEATURE_V2_ORDERS',
  'FEATURE_V2_SAV',
];

const USERS = {
  admin: { id: 321, name: 'v2-admin', isAdmin: true, permissions: {} },
  standard: { id: 322, name: 'v2-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 323, name: 'v2-lecture', isAdmin: false, permissions: { read_only: true } },
};

let server;
let baseUrl;
const previousFlags = {};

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
  for (const flag of FLAGS) {
    previousFlags[flag] = process.env[flag];
    process.env[flag] = '1';
  }

  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@v2-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupEquipmentAssignmentsV2Routes(app, authenticateToken);
  setupLocationsV2Routes(app, authenticateToken, passThrough);
  setupEquipmentUidV2Routes(app, authenticateToken, passThrough);
  setupSavV2Routes(app, authenticateToken);
  setupOrdersV2Routes(app, authenticateToken);
  setupConflictsV2Routes(app, authenticateToken);
  setupAffairesV2Routes(app, authenticateToken);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const flag of FLAGS) {
    if (previousFlags[flag] === undefined) delete process.env[flag];
    else process.env[flag] = previousFlags[flag];
  }
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('v2 — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/v2/equipment/1/assignments', {}],
    ['POST', '/api/v2/equipment-assignments/1/release', {}],
    ['PATCH', '/api/v2/equipment/1/location', { location_depot: 'Dépôt' }],
    ['POST', '/api/v2/equipment/1/regenerate-uid', {}],
    ['POST', '/api/v2/sav/tickets/1/parts', { name: 'Pièce' }],
    ['PATCH', '/api/v2/sav/parts/1/status', { status: 'ordered' }],
    ['POST', '/api/v2/sav/tickets/1/transition', { status: 'closed' }],
    ['POST', '/api/v2/orders/1/transition', { status: 'sent' }],
    ['POST', '/api/v2/orders/1/receptions', { order_item_id: 1, received_qty: 1 }],
    ['POST', '/api/v2/quotes/1/transition', { status: 'sent' }],
    ['POST', '/api/v2/quotes/1/convert-to-order', {}],
    ['PATCH', '/api/v2/affaires/A-1', { client_name: 'Client' }],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('v2 — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/v2/equipment/1/assignments', {}],
    ['POST', '/api/v2/equipment-assignments/1/release', {}],
    ['PATCH', '/api/v2/equipment/1/location', {}],
    ['POST', '/api/v2/equipment/1/regenerate-uid', {}],
    ['POST', '/api/v2/sav/tickets/1/parts', {}],
    ['PATCH', '/api/v2/sav/parts/1/status', {}],
    ['POST', '/api/v2/sav/tickets/1/transition', {}],
    ['POST', '/api/v2/orders/1/transition', {}],
    ['POST', '/api/v2/orders/1/receptions', {}],
    ['POST', '/api/v2/quotes/1/transition', {}],
    ['POST', '/api/v2/quotes/1/convert-to-order', {}],
    ['PATCH', '/api/v2/affaires/A-1', {}],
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

describe('v2 — le calcul de conflits reste ouvert', () => {
  it('autorise POST /api/v2/conflicts/check en lecture seule', async () => {
    const { status, body } = await send('readOnly', 'POST', '/api/v2/conflicts/check', {
      person_id: 1,
      start_date: '2026-01-01',
      end_date: '2026-01-02',
    });

    assert.notEqual(status, 403, 'un calcul de conflits n’est pas une écriture');
    assert.doesNotMatch(String(body?.error || ''), /lecture seule/i);
  });
});
