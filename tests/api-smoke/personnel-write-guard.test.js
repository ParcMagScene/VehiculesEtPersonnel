#!/usr/bin/env node
/**
 * Tests — garde d'écriture du module personnel (`requireNotReadOnly`).
 *
 * Congés, personnes, disponibilités, missions et affectations étaient
 * modifiables par tout compte authentifié, y compris en lecture seule. Les 15
 * écritures de ces sous-modules sont désormais refusées aux comptes lecture
 * seule, sans changement pour les autres profils (les contrôles de propriété et
 * les routes `requireAdmin` restent inchangés).
 *
 * Restent ouvertes volontairement les deux routes de calcul de congés
 * (`POST /api/leaves/calculate`, `POST /api/v2/leaves/calculate`) : elles
 * n'écrivent rien en base.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupLeaveRoutes } from '../../apps/api/leaveRoutes.js';
import {
  setupAssignmentsRoutes,
  setupAvailabilitiesRoutes,
  setupMissionsRoutes,
  setupPersonsRoutes,
} from '../../apps/api/personnelRoutes.js';
import { setupLeavesV2Routes } from '../../apps/api/v2/leavesRoutes.js';

const USERS = {
  admin: { id: 261, name: 'personnel-admin', isAdmin: true, permissions: {} },
  standard: { id: 262, name: 'personnel-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 263,
    name: 'personnel-lecture',
    isAdmin: false,
    permissions: { read_only: true },
  },
};

let server;
let baseUrl;
let previousFlag;

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'standard';
  req.user = { ...USERS[key] };
  next();
}

function requireAdmin(_req, _res, next) {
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
  previousFlag = process.env.FEATURE_V2_LEAVES;
  process.env.FEATURE_V2_LEAVES = '1';

  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@personnel-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupLeaveRoutes(app, authenticateToken, requireAdmin);
  setupPersonsRoutes(app, authenticateToken, requireAdmin);
  setupAvailabilitiesRoutes(app, authenticateToken, requireAdmin);
  setupMissionsRoutes(app, authenticateToken, requireAdmin);
  setupAssignmentsRoutes(app, authenticateToken);
  setupLeavesV2Routes(app, authenticateToken);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (previousFlag === undefined) delete process.env.FEATURE_V2_LEAVES;
  else process.env.FEATURE_V2_LEAVES = previousFlag;
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('personnel — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/leaves', { personId: 1, leaveType: 'cp', startDate: '2026-12-10' }],
    ['PUT', '/api/leaves/1/decision', { decision: 'approved' }],
    ['PUT', '/api/leaves/1/sign', { signature: 'x', role: 'employee' }],
    ['PUT', '/api/leaves/1/cancel', {}],
    ['POST', '/api/leaves/1/justification', {}],
    ['POST', '/api/persons', { first_name: 'Test', last_name: 'Garde' }],
    ['PUT', '/api/persons/1', { first_name: 'Test', last_name: 'Garde' }],
    ['POST', '/api/availabilities', {}],
    ['PUT', '/api/availabilities/1', {}],
    ['DELETE', '/api/availabilities/1', undefined],
    ['POST', '/api/missions', {}],
    ['PUT', '/api/missions/1', {}],
    ['POST', '/api/assignments', {}],
    ['PUT', '/api/assignments/1', {}],
    ['DELETE', '/api/assignments/1', undefined],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('personnel — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/leaves', {}],
    ['PUT', '/api/leaves/1/decision', {}],
    ['PUT', '/api/leaves/1/sign', {}],
    ['PUT', '/api/leaves/1/cancel', {}],
    ['POST', '/api/leaves/1/justification', {}],
    ['POST', '/api/persons', {}],
    ['PUT', '/api/persons/1', {}],
    ['POST', '/api/availabilities', {}],
    ['PUT', '/api/availabilities/1', {}],
    ['DELETE', '/api/availabilities/1', undefined],
    ['POST', '/api/missions', {}],
    ['PUT', '/api/missions/1', {}],
    ['POST', '/api/assignments', {}],
    ['PUT', '/api/assignments/1', {}],
    ['DELETE', '/api/assignments/1', undefined],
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

describe('personnel — lectures et calculs toujours ouverts en lecture seule', () => {
  it('autorise le calcul de congé v1 (lecture)', async () => {
    // Le corps est validé : dates obligatoires, sinon 400 avant la garde.
    const { status } = await send('readOnly', 'POST', '/api/leaves/calculate', {
      startDate: '2026-01-05',
      endDate: '2026-01-09',
    });

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise le calcul de congé v2 (lecture)', async () => {
    const { status } = await send('readOnly', 'POST', '/api/v2/leaves/calculate', {});

    assert.notEqual(status, 403, 'le calcul de congé n’est pas une écriture');
  });

  it('autorise la lecture des disponibilités', async () => {
    const { status } = await send('readOnly', 'GET', '/api/availabilities');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
