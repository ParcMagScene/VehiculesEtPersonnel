#!/usr/bin/env node
/**
 * Tests — notifications Web Push (VAPID, abonnements, envoi, déclencheurs).
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import { setupBroadcastAlertRoutes } from '../apps/api/broadcastAlertRoutes.js';
import db from '../apps/api/database.js';
import { setupPushRoutes } from '../apps/api/pushRoutes.js';
import {
  notifyNewMessage,
  notifyTaskAssigned,
  sendPushToUsers,
  setPushTransportForTests,
} from '../apps/api/pushService.js';
import { setupPlanningV2Routes } from '../apps/api/v2/planningRoutes.js';

const USERS = {
  admin: { id: 9501, name: 'Admin Push', isAdmin: true },
  alice: { id: 9502, name: 'Alice Push', isAdmin: false },
  bob: { id: 9503, name: 'Bob Push', isAdmin: false },
  blocked: { id: 9504, name: 'Bloqué Push', isAdmin: false },
};

const SUBSCRIPTION = {
  endpoint: 'https://push.example/alice-1',
  keys: { p256dh: 'alice-p256dh-key', auth: 'alice-auth-secret' },
};

let server;
let baseUrl;
let delivered = [];
let alicePersonId;
let previousPlanningFlag;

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

function countPushSubscriptions(userId = null) {
  if (userId == null) {
    return db.prepare('SELECT COUNT(*) AS total FROM push_subscriptions').get().total;
  }
  return db
    .prepare('SELECT COUNT(*) AS total FROM push_subscriptions WHERE user_id = ?')
    .get(userId).total;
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
  previousPlanningFlag = process.env.FEATURE_V2_PLANNING;
  process.env.FEATURE_V2_PLANNING = '1';
  const insertUser = db.prepare(
    `INSERT OR REPLACE INTO users (id, email, name, password_hash, is_admin, is_blocked, permissions)
     VALUES (?, ?, ?, ?, ?, ?, '{}')`,
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@push.test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      key === 'blocked' ? 1 : 0,
    );
  }
  const person = db
    .prepare("INSERT INTO persons (first_name, last_name, user_id) VALUES ('Alice', 'Push', ?)")
    .run(USERS.alice.id);
  alicePersonId = Number(person.lastInsertRowid);

  const app = express();
  app.use(express.json());
  setupPushRoutes(app, authenticateToken);
  setupBroadcastAlertRoutes(app, authenticateToken, requireAdmin);
  setupPlanningV2Routes(app, authenticateToken);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setPushTransportForTests(null);
  if (previousPlanningFlag === undefined) delete process.env.FEATURE_V2_PLANNING;
  else process.env.FEATURE_V2_PLANNING = previousPlanningFlag;
  await new Promise((resolve) => server.close(resolve));
  db.prepare('DELETE FROM task_assignments WHERE notes = ?').run('push-test-batch');
  db.exec(
    'DELETE FROM push_subscriptions; DELETE FROM broadcast_alert_recipients; DELETE FROM broadcast_alerts',
  );
  db.prepare('DELETE FROM persons WHERE id = ?').run(alicePersonId);
  const ids = Object.values(USERS)
    .map((user) => user.id)
    .join(',');
  db.exec(`DELETE FROM users WHERE id IN (${ids})`);
});

beforeEach(() => {
  delivered = [];
  setPushTransportForTests(async (subscription, body, options) => {
    delivered.push({ subscription, payload: JSON.parse(body), options });
  });
  db.exec(
    'DELETE FROM push_subscriptions; DELETE FROM broadcast_alert_recipients; DELETE FROM broadcast_alerts',
  );
  db.prepare('UPDATE users SET preferences = ? WHERE id IN (?, ?, ?, ?)').run(
    '{}',
    USERS.admin.id,
    USERS.alice.id,
    USERS.bob.id,
    USERS.blocked.id,
  );
});

describe('push — clés VAPID et abonnements', () => {
  it('expose une clé VAPID publique et la génère dans config au besoin', async () => {
    db.exec(
      "DELETE FROM config WHERE key IN ('push_vapid_public_key', 'push_vapid_private_key')",
    );
    const res = await call('GET', '/api/push/public-key', { as: 'alice' });
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.publicKey, 'string');
    assert.ok(res.body.publicKey.length > 80);
    const stored = db
      .prepare("SELECT value FROM config WHERE key = 'push_vapid_private_key'")
      .get();
    assert.ok(stored?.value);
  });

  it('valide, enregistre (upsert) et supprime un abonnement', async () => {
    const invalid = await call('POST', '/api/push/subscribe', {
      as: 'alice',
      body: { subscription: { endpoint: 'http://insecure.example/push', keys: SUBSCRIPTION.keys } },
    });
    assert.equal(invalid.status, 400);

    const created = await call('POST', '/api/push/subscribe', {
      as: 'alice',
      body: { subscription: SUBSCRIPTION },
    });
    assert.equal(created.status, 201);
    assert.equal(countPushSubscriptions(USERS.alice.id), 1);

    const updated = await call('POST', '/api/push/subscribe', {
      as: 'alice',
      body: {
        subscription: {
          endpoint: SUBSCRIPTION.endpoint,
          keys: { p256dh: 'new-p256dh', auth: 'new-auth' },
        },
      },
    });
    assert.equal(updated.status, 201);
    assert.equal(countPushSubscriptions(), 1);
    const row = db
      .prepare('SELECT p256dh, auth FROM push_subscriptions WHERE endpoint = ?')
      .get(SUBSCRIPTION.endpoint);
    assert.equal(row.p256dh, 'new-p256dh');

    const otherUser = await call('POST', '/api/push/unsubscribe', {
      as: 'bob',
      body: { endpoint: SUBSCRIPTION.endpoint },
    });
    assert.equal(otherUser.status, 200);
    assert.equal(countPushSubscriptions(), 1);

    const removed = await call('POST', '/api/push/unsubscribe', {
      as: 'alice',
      body: { endpoint: SUBSCRIPTION.endpoint },
    });
    assert.equal(removed.status, 200);
    assert.equal(countPushSubscriptions(), 0);
  });
});

describe('push — envoi et déclencheurs', () => {
  it('envoie les alertes diffusées aux abonnés actifs, pas aux bloqués', async () => {
    for (const [user, endpoint] of [
      [USERS.alice, 'https://push.example/alice-alert'],
      [USERS.bob, 'https://push.example/bob-alert'],
      [USERS.blocked, 'https://push.example/blocked-alert'],
    ]) {
      db.prepare(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
         VALUES (?, ?, 'p256dh', 'auth')`,
      ).run(user.id, endpoint);
    }

    const created = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: { message: 'Réunion à 14 h', durationMinutes: 30, targetAll: true },
    });
    assert.equal(created.status, 201);
    assert.equal(delivered.length, 2);
    const endpoints = delivered.map((item) => item.subscription.endpoint).sort();
    assert.deepEqual(endpoints, [
      'https://push.example/alice-alert',
      'https://push.example/bob-alert',
    ]);
    assert.equal(delivered[0].payload.title, 'Alerte eM@g');
    assert.equal(delivered[0].payload.body, 'Réunion à 14 h');
    assert.equal(delivered[0].payload.url, '/#/mobile');
    assert.equal(delivered[0].payload.kind, 'broadcast-alert');

    delivered = [];
    const targeted = await call('POST', '/api/broadcast-alerts', {
      as: 'admin',
      body: {
        message: 'Alerte ciblée',
        durationMinutes: 15,
        targetAll: false,
        userIds: [USERS.alice.id],
      },
    });
    assert.equal(targeted.status, 201);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].subscription.endpoint, 'https://push.example/alice-alert');
  });

  it('ne notifie pas un utilisateur qui a désactivé les notifications', async () => {
    db.prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES (?, 'https://push.example/alice-off', 'p256dh', 'auth')`,
    ).run(USERS.alice.id);
    db.prepare('UPDATE users SET preferences = ? WHERE id = ?').run(
      JSON.stringify({ notificationsEnabled: false }),
      USERS.alice.id,
    );

    const result = await sendPushToUsers([USERS.alice.id], {
      title: 'Test',
      body: 'Désactivé',
    });
    assert.equal(result.sent, 0);
    assert.equal(delivered.length, 0);
  });

  it('supprime un abonnement expiré (410)', async () => {
    db.prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES (?, 'https://push.example/expired', 'p256dh', 'auth')`,
    ).run(USERS.alice.id);
    setPushTransportForTests(async () => {
      const error = new Error('Gone');
      error.statusCode = 410;
      throw error;
    });
    const result = await sendPushToUsers([USERS.alice.id], { title: 'Test', body: 'Expiré' });
    assert.equal(result.removed, 1);
    assert.equal(countPushSubscriptions(USERS.alice.id), 0);
  });

  it('notifie l’assignation d’une tâche (sauf à soi-même)', async () => {
    db.prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES (?, 'https://push.example/alice-task', 'p256dh', 'auth')`,
    ).run(USERS.alice.id);
    const task = { id: 42, title: 'Ranger atelier', date: '2026-12-18' };

    const result = await notifyTaskAssigned({
      personId: alicePersonId,
      task,
      actorUserId: USERS.admin.id,
    });
    assert.equal(result.sent, 1);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].payload.title, 'Nouvelle tâche assignée');
    assert.match(delivered[0].payload.body, /Ranger atelier/);
    assert.equal(delivered[0].payload.url, '/#/mobile/tasks');

    delivered = [];
    const self = await notifyTaskAssigned({
      personId: alicePersonId,
      task,
      actorUserId: USERS.alice.id,
    });
    assert.equal(self.sent, 0);
    assert.equal(delivered.length, 0);
  });

  it('notifie les tâches assignées créées en lot via l’API v2', async () => {
    db.prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES (?, 'https://push.example/alice-batch', 'p256dh', 'auth')`,
    ).run(USERS.alice.id);

    const created = await call('POST', '/api/v2/planning/tasks/batch', {
      as: 'admin',
      body: {
        items: [
          {
            date: '2099-04-01',
            section: 'manual',
            title: 'Lot v2 un',
            notes: 'push-test-batch',
            person_id: alicePersonId,
          },
          {
            date: '2099-04-02',
            section: 'manual',
            title: 'Lot v2 deux',
            notes: 'push-test-batch',
            person_id: alicePersonId,
          },
          {
            date: '2099-04-03',
            section: 'manual',
            title: 'Lot v2 non assigné',
            notes: 'push-test-batch',
          },
        ],
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body?.data?.created, 3);
    assert.equal(delivered.length, 2);
    assert.ok(
      delivered.every((item) => item.subscription.endpoint === 'https://push.example/alice-batch'),
    );
    const bodies = delivered.map((item) => item.payload.body).sort();
    assert.deepEqual(bodies, ['Lot v2 deux — 2099-04-02', 'Lot v2 un — 2099-04-01']);
    assert.equal(delivered[0].payload.title, 'Nouvelle tâche assignée');
    assert.equal(delivered[0].payload.url, '/#/mobile/tasks');
  });

  it('notifie les autres participants d’un nouveau message', async () => {
    db.prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES (?, 'https://push.example/bob-msg', 'p256dh', 'auth')`,
    ).run(USERS.bob.id);

    const result = await notifyNewMessage({
      userIds: [USERS.bob.id, USERS.admin.id],
      senderName: 'Alice Push',
      content: 'Bonjour Bob',
      conversationId: 7,
      messageId: 99,
    });
    assert.equal(result.sent, 1);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].subscription.endpoint, 'https://push.example/bob-msg');
    assert.equal(delivered[0].payload.title, 'Message de Alice Push');
    assert.equal(delivered[0].payload.body, 'Bonjour Bob');
    assert.equal(delivered[0].payload.tag, 'emag-message-7');
    assert.equal(delivered[0].payload.url, '/#/mobile/messaging');
  });
});
