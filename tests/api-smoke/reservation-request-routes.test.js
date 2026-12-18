#!/usr/bin/env node
/**
 * Tests API — demandes de réservation (`reservationRequestRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupReservationRequestRoutes } from '../../apps/api/reservationRequestRoutes.js';

const VEHICLE_ID = 'V-SMOKE-RR';
const REQUEST_ID = 'rr-smoke-1';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user =
    req.get('x-test-user') === 'admin'
      ? { id: 791, name: 'req-admin', isAdmin: true, permissions: {} }
      : { id: 792, name: 'req-user', isAdmin: false, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
  next();
}

async function send(method, path, body, user = 'user') {
  const headers = { 'x-test-user': user };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function cleanup() {
  db.prepare('DELETE FROM reservation_requests WHERE id = ?').run(REQUEST_ID);
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(VEHICLE_ID);
}

before(async () => {
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insertUser.run(791, 'req-admin@planning-test.local', 'req-admin', 'x', 1, '{}');
  insertUser.run(792, 'req-user@planning-test.local', 'req-user', 'x', 0, '{}');
  db.prepare('INSERT OR IGNORE INTO vehicles (id, name, type) VALUES (?, ?, ?)').run(
    VEHICLE_ID,
    'Vehicule test demandes',
    'truck',
  );
  const app = express();
  app.use(express.json());
  setupReservationRequestRoutes(app, authenticateToken, passThrough);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  cleanup();
  db.prepare('DELETE FROM users WHERE id IN (791, 792)').run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('véhicules — demandes de réservation', () => {
  it('liste, crée et valide les demandes', async () => {
    const list = await send('GET', '/api/reservation-requests');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));

    const invalid = await send('POST', '/api/reservation-requests', {});
    assert.equal(invalid.status, 400);

    const created = await send('POST', '/api/reservation-requests', {
      id: REQUEST_ID,
      vehicle_id: VEHICLE_ID,
      start_date: '2099-07-10',
      end_date: '2099-07-12',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.id, REQUEST_ID);
  });

  it('réserve approbation et refus aux administrateurs', async () => {
    const forbidden = await send(
      'PUT',
      '/api/reservation-requests/inconnue/reject',
      { reason: 'test' },
      'user',
    );
    assert.equal(forbidden.status, 403);

    const missing = await send('PUT', '/api/reservation-requests/inconnue/approve', {}, 'admin');
    assert.equal(missing.status, 404);
  });
});
