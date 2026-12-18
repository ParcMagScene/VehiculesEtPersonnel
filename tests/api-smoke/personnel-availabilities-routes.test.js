#!/usr/bin/env node
/**
 * Tests — routes disponibilités (`personnelAvailabilitiesRoutes.js`).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupAvailabilitiesRoutes } from '../../apps/api/personnelAvailabilitiesRoutes.js';

let server;
let baseUrl;
let personId;
const ids = {};

function authenticateToken(req, _res, next) {
  req.user = { id: 771, name: 'dispo-test', role: 'admin' };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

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
  db.prepare('DELETE FROM leave_votes').run();
  db.prepare('DELETE FROM availabilities').run();
  db.prepare('DELETE FROM leave_balances').run();
  db.prepare('DELETE FROM persons').run();
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(771, 'dispo@test.local', 'dispo-test', 'not-a-real-hash', 1, '{}');

  personId = Number(
    db.prepare("INSERT INTO persons (first_name, last_name) VALUES ('Jean', 'Dupont')").run()
      .lastInsertRowid,
  );

  const app = express();
  app.use(express.json());
  setupAvailabilitiesRoutes(app, authenticateToken, requireAdmin);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('personnel — disponibilités', () => {
  it('crée, liste et filtre les disponibilités', async () => {
    const empty = await send('GET', '/api/availabilities');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);

    const invalid = await send('POST', '/api/availabilities', { person_id: personId });
    assert.equal(invalid.status, 400);

    const missingPerson = await send('POST', '/api/availabilities', {
      person_id: 999999,
      start_date: '2026-07-01',
      end_date: '2026-07-02',
    });
    assert.equal(missingPerson.status, 404);
    assert.deepEqual(missingPerson.body, { success: false, error: 'Personne non trouvée' });

    const created = await send('POST', '/api/availabilities', {
      person_id: personId,
      start_date: '2026-07-01',
      end_date: '2026-07-03',
      type: 'unavailable',
      reason: 'Congés été',
    });
    assert.equal(created.status, 201);
    // source absente → traitée comme une demande : statut pending.
    assert.equal(created.body.status, 'pending');
    assert.equal(created.body.type, 'unavailable');
    assert.equal(created.body.start_period, 'AM');
    assert.equal(created.body.end_period, 'PM');
    ids.adminAvail = created.body.id;

    const request = await send('POST', '/api/availabilities', {
      person_id: personId,
      start_date: '2026-08-10',
      end_date: '2026-08-12',
      type: 'conge_paye',
      source: 'request',
    });
    assert.equal(request.status, 201);
    assert.equal(request.body.status, 'pending');
    assert.equal(request.body.approved_by, null);
    ids.pendingLeave = request.body.id;

    const auto = await send('POST', '/api/availabilities', {
      person_id: personId,
      start_date: '2026-08-20',
      end_date: '2026-08-21',
      type: 'absence',
      source: 'request',
    });
    assert.equal(auto.status, 201);
    assert.equal(auto.body.status, 'approved');

    const list = await send('GET', '/api/availabilities');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 3);
    assert.equal(list.body[0].first_name, 'Jean');
    assert.equal(list.body[0].last_name, 'Dupont');

    const filtered = await send('GET', `/api/availabilities?person_id=${personId}&status=pending`);
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.length, 2);
    assert.deepEqual(
      filtered.body.map((a) => a.id),
      [ids.adminAvail, ids.pendingLeave],
    );

    const range = await send(
      'GET',
      `/api/availabilities?person_id=${personId}&start_date=2026-07-02&end_date=2026-07-10`,
    );
    assert.equal(range.status, 200);
    assert.equal(range.body.length, 1);
    assert.equal(range.body[0].id, ids.adminAvail);
  });

  it('bloque un congé qui chevauche un congé approuvé', async () => {
    const approved = await send('POST', '/api/availabilities', {
      person_id: personId,
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      type: 'conge_paye',
      source: 'admin',
    });
    assert.equal(approved.status, 201);
    assert.equal(approved.body.status, 'approved');

    const conflict = await send('POST', '/api/availabilities', {
      person_id: personId,
      start_date: '2026-09-02',
      end_date: '2026-09-04',
      type: 'conge_paye',
      source: 'request',
    });
    assert.equal(conflict.status, 409);
    assert.match(conflict.body.error, /Conflit avec une période existante/);
    assert.equal(conflict.body.conflicts.length, 1);
  });

  it('modifie, approuve, refuse et supprime une disponibilité', async () => {
    const updated = await send('PUT', `/api/availabilities/${ids.pendingLeave}`, {
      start_date: '2026-08-11',
      end_date: '2026-08-13',
      reason: 'Congés décalés',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.start_date, '2026-08-11');
    assert.equal(updated.body.reason, 'Congés décalés');

    const missingPut = await send('PUT', '/api/availabilities/999999', {
      reason: 'Inconnu',
    });
    assert.equal(missingPut.status, 404);

    const approved = await send('POST', `/api/availabilities/${ids.pendingLeave}/approve`, {});
    assert.equal(approved.status, 200);
    assert.equal(approved.body.status, 'approved');
    assert.equal(approved.body.approved_by_name, 'dispo-test');
    const balance = db
      .prepare("SELECT days_taken FROM leave_balances WHERE person_id = ? AND type = 'conge_paye'")
      .get(personId);
    assert.ok(balance.days_taken > 0);

    const approveAgain = await send('POST', `/api/availabilities/${ids.pendingLeave}/approve`, {});
    assert.equal(approveAgain.status, 400);

    const pending = await send('POST', '/api/availabilities', {
      person_id: personId,
      start_date: '2026-10-05',
      end_date: '2026-10-06',
      type: 'rtt',
      source: 'request',
    });
    assert.equal(pending.status, 201);
    assert.equal(pending.body.status, 'pending');

    const rejected = await send('POST', `/api/availabilities/${pending.body.id}/reject`, {
      reason: 'Trop chargé',
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.status, 'rejected');
    assert.equal(rejected.body.rejection_reason, 'Trop chargé');

    const rejectUnknown = await send('POST', '/api/availabilities/999999/reject', {});
    assert.equal(rejectUnknown.status, 404);

    const removed = await send('DELETE', `/api/availabilities/${ids.adminAvail}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const deleteMissing = await send('DELETE', `/api/availabilities/${ids.adminAvail}`);
    assert.equal(deleteMissing.status, 404);
    assert.deepEqual(deleteMissing.body, { success: false, error: 'Disponibilité non trouvée' });
  });
});
