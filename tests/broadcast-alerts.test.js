#!/usr/bin/env node
/**
 * Tests — diffusion de messages d'alerte aux utilisateurs (desktop admin).
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { setupBroadcastAlertRoutes } from '../apps/api/broadcastAlertRoutes.js';
import db from '../apps/api/database.js';

const USERS = {
  admin: { id: 9401, name: 'Admin Alertes', isAdmin: true },
  alice: { id: 9402, name: 'Alice Alertes', isAdmin: false },
  bob: { id: 9403, name: 'Bob Alertes', isAdmin: false },
};

let server;
let baseUrl;

function authenticateToken(req, res, next) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/, '');
  const user = USERS[token];
  if (!user) return res.status(401).json({ error: 'Token manquant' });
  req.user = { ...user, permissions: {} };
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ error: 'Admin requis' });
  return next();
}

async function call(method, path, { as, body } = {}) {
  const headers = {};
  if (as) headers.authorization = `Bearer ${as}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const insertUser = db.prepare(
    `INSERT OR REPLACE INTO users (id, email, name, password_hash, is_admin, permissions)
     VALUES (?, ?, ?, ?, ?, '{}')`,
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(user.id, `${key}@alertes.test.local`, user.name, 'not-a-real-hash', user.isAdmin ? 1 : 0);
  }
  const app = express();
  app.use(express.json());
  setupBroadcastAlertRoutes(app, authenticateToken, requireAdmin);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.exec('DELETE FROM broadcast_alert_recipients; DELETE FROM broadcast_alerts');
  const ids = Object.values(USERS)
    .map((user) => user.id)
    .join(',');
  db.exec(`DELETE FROM users WHERE id IN (${ids})`);
});

beforeEach(() => {
  db.exec('DELETE FROM broadcast_alert_recipients; DELETE FROM broadcast_alerts');
});

describe('broadcast alerts — diffusion', () => {
  it("refuse la diffusion aux non-admins", async () => {
    const res = await call('POST', '/api/broadcast-alerts', {
      as: 'alice',
      body: { message: 'Test', durationMinutes: 30, targetAll: true },
    });
    assert.equal(res.status, 403);
  });

  it('valide le message, la durée et les destinataires', async () => {
    const emptyMessage = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: { message: '   ', durationMinutes: 30, targetAll: true },
    });
    assert.equal(emptyMessage.status, 400);

    const badDuration = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: { message: 'Alerte', durationMinutes: 0, targetAll: true },
    });
    assert.equal(badDuration.status, 400);

    const noRecipient = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: { message: 'Alerte', durationMinutes: 30, targetAll: false, userIds: [] },
    });
    assert.equal(noRecipient.status, 400);
  });

  it('diffuse à tous les utilisateurs et permet l’annulation', async () => {
    const created = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: { message: 'Réunion importante à 14 h', durationMinutes: 30, targetAll: true },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.targetAll, true);
    assert.equal(created.body.message, 'Réunion importante à 14 h');
    assert.ok(new Date(created.body.expiresAt).getTime() > Date.now());

    const activeAlice = await call('GET', '/api/broadcast-alerts/active', { as: 'alice' });
    assert.equal(activeAlice.status, 200);
    assert.equal(activeAlice.body.length, 1);
    assert.equal(activeAlice.body[0].id, created.body.id);

    const activeBob = await call('GET', '/api/broadcast-alerts/active', { as: 'bob' });
    assert.equal(activeBob.body.length, 1);

    const cancelled = await call('DELETE', `/api/broadcast-alerts/${created.body.id}`, {
      as: 'admin',
    });
    assert.equal(cancelled.status, 200);

    const afterCancel = await call('GET', '/api/broadcast-alerts/active', { as: 'alice' });
    assert.equal(afterCancel.body.length, 0);
  });

  it('limite la diffusion ciblée aux destinataires choisis', async () => {
    const created = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: {
        message: 'Alerte ciblée',
        durationMinutes: 15,
        targetAll: false,
        userIds: [USERS.alice.id],
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.targetAll, false);
    assert.equal(created.body.recipientCount, 1);

    const activeAlice = await call('GET', '/api/broadcast-alerts/active', { as: 'alice' });
    assert.equal(activeAlice.body.length, 1);

    const activeBob = await call('GET', '/api/broadcast-alerts/active', { as: 'bob' });
    assert.equal(activeBob.body.length, 0);
  });

  it('masque les alertes expirées', async () => {
    const created = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: { message: 'Alerte expirée', durationMinutes: 5, targetAll: true },
    });
    assert.equal(created.status, 201);
    db.prepare('UPDATE broadcast_alerts SET expires_at = ? WHERE id = ?').run(
      new Date(Date.now() - 60_000).toISOString(),
      created.body.id,
    );
    const active = await call('GET', '/api/broadcast-alerts/active', { as: 'alice' });
    assert.equal(active.body.length, 0);
  });
});
