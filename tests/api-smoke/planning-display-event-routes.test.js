#!/usr/bin/env node
/**
 * Tests API — routes d'affichage dynamique (`displayEventRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupDisplayEventRoutes } from '../../apps/api/planning/displayEventRoutes.js';

let server;
let baseUrl;
const createdIds = [];

function authenticateToken(req, res, next) {
  if (req.get('x-test-user') !== 'ok') return res.status(401).json({ error: 'Non authentifié' });
  req.user = { id: 1, name: 'display-smoke', isAdmin: true, permissions: {} };
  next();
}

async function send(method, path, body, user = 'ok') {
  const headers = {};
  if (user) headers['x-test-user'] = user;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  assert.equal(db.prepare('PRAGMA database_list').get()?.file, '');
  db.prepare(
    "INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (1, 'display-smoke@planning-test.local', 'display-smoke', 'x', 1, '{}')",
  ).run();
  const app = express();
  app.use(express.json());
  setupDisplayEventRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const id of createdIds) {
    db.prepare('DELETE FROM dynamic_display_events WHERE id = ?').run(id);
  }
  db.prepare('DELETE FROM users WHERE id = 1').run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — événements d’affichage', () => {
  it('exige une session authentifiée', async () => {
    const { status } = await send('GET', '/api/planning/display-events', undefined, '');
    assert.equal(status, 401);
  });

  it('refuse un corps invalide', async () => {
    const { status, body } = await send('POST', '/api/planning/display-events', {});
    assert.equal(status, 400);
    assert.equal(body.success, false);
  });

  it('crée, liste, modifie et supprime un événement', async () => {
    const created = await send('POST', '/api/planning/display-events', {
      type: 'livraison',
      category: 'vente',
      date: '2099-06-01',
      comment: 'smoke',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;
    createdIds.push(id);

    const list = await send('GET', '/api/planning/display-events?date=2099-06-01');
    assert.equal(list.status, 200);
    assert.ok(list.body.some((ev) => ev.id === id));

    const updated = await send('PUT', `/api/planning/display-events/${id}`, {
      comment: 'smoke-modifié',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.comment, 'smoke-modifié');

    const deleted = await send('DELETE', `/api/planning/display-events/${id}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.success, true);
    createdIds.pop();
  });
});
