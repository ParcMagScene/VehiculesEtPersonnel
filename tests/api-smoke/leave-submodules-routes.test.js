#!/usr/bin/env node
/**
 * Tests API — sous-modules congés extraits de leaveRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - catalog : GET /api/leaves/types ;
 * - requests : GET /api/leaves/mine ;
 * - workflow : PUT /api/leaves/:id/decision (validation) ;
 * - balances : GET /api/leaves/conflicts.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupLeaveBalanceRoutes } = await import('../../apps/api/leaveBalanceRoutes.js');
const { setupLeaveCatalogRoutes } = await import('../../apps/api/leaveCatalogRoutes.js');
const { setupLeaveRequestRoutes } = await import('../../apps/api/leaveRequestRoutes.js');
const { setupLeaveWorkflowRoutes } = await import('../../apps/api/leaveWorkflowRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'leave-test@local', 'leave-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'leave-test', isAdmin: true, permissions: {} };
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
  setupLeaveCatalogRoutes(app, authenticateToken, passThrough);
  setupLeaveWorkflowRoutes(app, authenticateToken);
  setupLeaveBalanceRoutes(app, authenticateToken, passThrough);
  setupLeaveRequestRoutes(app, authenticateToken, passThrough);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('congés — sous-modules', () => {
  it('expose les types et les jours fériés (catalogue)', async () => {
    const types = await send('GET', '/api/leaves/types');
    assert.equal(types.status, 200);
    assert.ok(types.body.leaveTypes.conge_paye);

    const holidays = await send('GET', '/api/leaves/holidays');
    assert.equal(holidays.status, 200);
  });

  it('renvoie les demandes de l’utilisateur sans profil lié (demandes)', async () => {
    const mine = await send('GET', '/api/leaves/mine');
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body, []);
  });

  it('valide la décision de congé (workflow)', async () => {
    const invalid = await send('PUT', '/api/leaves/999999/decision', {});
    assert.equal(invalid.status, 400);
  });

  it('renvoie les conflits de congés (soldes)', async () => {
    const conflicts = await send('GET', '/api/leaves/conflicts');
    assert.equal(conflicts.status, 200);
    assert.deepEqual(conflicts.body, []);
  });
});
