#!/usr/bin/env node
/**
 * Tests API — sous-modules admin extraits de adminRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - account : POST /api/admin/reset-password (validation) ;
 * - access : GET /api/authorized-emails ;
 * - users : GET /api/users/names ;
 * - system : GET /api/_perf/slow-sql.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAdminAccountRoutes } = await import('../../apps/api/adminAccountRoutes.js');
const { setupAdminAccessRoutes } = await import('../../apps/api/adminAccessRoutes.js');
const { setupAdminSystemRoutes } = await import('../../apps/api/adminSystemRoutes.js');
const { setupAdminUsersRoutes } = await import('../../apps/api/adminUsersRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, email: 'admin-test@local', name: 'admin-test', isAdmin: true };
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
  setupAdminAccountRoutes(app, authenticateToken, passThrough);
  setupAdminAccessRoutes(app, authenticateToken, passThrough);
  setupAdminUsersRoutes(app, authenticateToken, passThrough, {
    JWT_SECRET: 'test-secret',
    JWT_EXPIRY_DAYS: 7,
    COOKIE_NAME: 'auth_token',
    cookieOptions: { httpOnly: true },
  });
  setupAdminSystemRoutes(app, authenticateToken, passThrough);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('admin — sous-modules', () => {
  it('valide la politique de mot de passe (compte)', async () => {
    const weak = await send('POST', '/api/admin/reset-password', {
      userId: 999999,
      newPassword: 'x',
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.success, false);
  });

  it('liste les emails autorisés (accès)', async () => {
    const emails = await send('GET', '/api/authorized-emails');
    assert.equal(emails.status, 200);
    assert.ok(Array.isArray(emails.body));
  });

  it('liste les noms des utilisateurs (utilisateurs)', async () => {
    const names = await send('GET', '/api/users/names');
    assert.equal(names.status, 200);
    assert.ok(Array.isArray(names.body));
  });

  it('sert les statistiques SQL lentes (système)', async () => {
    const slow = await send('GET', '/api/_perf/slow-sql');
    assert.equal(slow.status, 200);
    assert.ok(slow.body.stats);
    assert.ok(Array.isArray(slow.body.items));
  });
});
