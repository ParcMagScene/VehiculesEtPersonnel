#!/usr/bin/env node
/**
 * Tests — routes missions (`personnelMissionsRoutes.js`).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupMissionsRoutes } from '../../apps/api/personnelMissionsRoutes.js';

let server;
let baseUrl;
let personJean;
let personMarie;
const ids = {};

function authenticateToken(req, _res, next) {
  req.user = { id: 771, name: 'missions-test', role: 'admin' };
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
  db.prepare('DELETE FROM mission_assignments').run();
  db.prepare('DELETE FROM missions').run();
  db.prepare('DELETE FROM person_skills').run();
  db.prepare('DELETE FROM skills').run();
  db.prepare('DELETE FROM persons').run();
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(771, 'missions@test.local', 'missions-test', 'not-a-real-hash', 1, '{}');

  personJean = Number(
    db
      .prepare(
        "INSERT INTO persons (first_name, last_name, status) VALUES ('Jean', 'Dupont', 'active')",
      )
      .run().lastInsertRowid,
  );
  personMarie = Number(
    db
      .prepare(
        "INSERT INTO persons (first_name, last_name, status) VALUES ('Marie', 'Martin', 'active')",
      )
      .run().lastInsertRowid,
  );

  const app = express();
  app.use(express.json());
  setupMissionsRoutes(app, authenticateToken, requireAdmin);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('personnel — missions', () => {
  it('crée, liste, filtre, pagine et détaille les missions', async () => {
    const empty = await send('GET', '/api/missions');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);

    const invalid = await send('POST', '/api/missions', {});
    assert.equal(invalid.status, 400);

    const badReservation = await send('POST', '/api/missions', {
      title: 'Concert',
      start_date: '2026-06-01',
      end_date: '2026-06-03',
      reservation_id: 999999,
    });
    assert.equal(badReservation.status, 400);
    assert.deepEqual(badReservation.body, { success: false, error: 'Réservation non trouvée' });

    const created = await send('POST', '/api/missions', {
      title: 'Concert',
      affaire: 'AFF-1',
      client_name: 'Client',
      location_name: 'Lyon',
      start_date: '2026-06-01',
      end_date: '2026-06-03',
      required_skills: 'Rigging',
      notes: 'Note',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.title, 'Concert');
    assert.equal(created.body.status, 'draft');
    assert.equal(created.body.required_skills, 'Rigging');
    assert.deepEqual(created.body.assignments, []);
    ids.mission = created.body.id;

    const second = await send('POST', '/api/missions', {
      title: 'Salon',
      start_date: '2026-06-10',
      end_date: '2026-06-12',
      status: 'confirmed',
    });
    assert.equal(second.status, 201);
    assert.equal(second.body.status, 'confirmed');
    ids.secondMission = second.body.id;

    const list = await send('GET', '/api/missions');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 2);
    assert.equal(list.body[0].title, 'Concert');
    assert.deepEqual(list.body[0].assignments, []);

    const byStatus = await send('GET', '/api/missions?status=draft');
    assert.equal(byStatus.status, 200);
    assert.equal(byStatus.body.length, 1);
    assert.equal(byStatus.body[0].id, ids.mission);

    const byReservation = await send('GET', '/api/missions?reservation_id=999999');
    assert.equal(byReservation.status, 200);
    assert.deepEqual(byReservation.body, []);

    const byRange = await send('GET', '/api/missions?start_date=2026-06-09&end_date=2026-06-15');
    assert.equal(byRange.status, 200);
    assert.equal(byRange.body.length, 1);
    assert.equal(byRange.body[0].title, 'Salon');

    const paged = await send('GET', '/api/missions?page=1&limit=1');
    assert.equal(paged.status, 200);
    assert.equal(paged.body.data.length, 1);
    assert.equal(paged.body.pagination.total, 2);
    assert.equal(paged.body.pagination.totalPages, 2);

    const detail = await send('GET', `/api/missions/${ids.mission}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.title, 'Concert');
    assert.deepEqual(detail.body.assignments, []);
    assert.equal(detail.body.available_persons.length, 2);
    assert.equal(detail.body.available_persons[0].first_name, 'Jean');
    assert.equal(detail.body.available_persons[0].conflict_count, 0);

    const missing = await send('GET', '/api/missions/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Mission non trouvée' });
  });

  it('enrichit les affectations avec la personne et ses compétences', async () => {
    const skillId = Number(
      db.prepare("INSERT INTO skills (name, category) VALUES ('Rigging', 'plateau')").run()
        .lastInsertRowid,
    );
    db.prepare('INSERT INTO person_skills (person_id, skill_id, level) VALUES (?, ?, ?)').run(
      personJean,
      skillId,
      'expert',
    );
    db.prepare(
      "INSERT INTO mission_assignments (mission_id, person_id, status) VALUES (?, ?, 'confirmed')",
    ).run(ids.mission, personJean);

    const list = await send('GET', '/api/missions?status=draft');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].assignments.length, 1);
    assert.equal(list.body[0].assignments[0].first_name, 'Jean');
    assert.deepEqual(list.body[0].assignments[0].skills, ['Rigging']);

    const detail = await send('GET', `/api/missions/${ids.mission}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.assignments.length, 1);
    assert.equal(detail.body.assignments[0].person_id, personJean);
    assert.equal(detail.body.available_persons.length, 1);
    assert.equal(detail.body.available_persons[0].id, personMarie);
  });

  it('modifie puis supprime une mission', async () => {
    const missingPut = await send('PUT', '/api/missions/999999', { title: 'Inconnu' });
    assert.equal(missingPut.status, 404);

    const updated = await send('PUT', `/api/missions/${ids.mission}`, {
      title: 'Concert modifié',
      status: 'confirmed',
      required_skill_id: 'CACES',
      day_states: '{"2026-06-01":"ok"}',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.title, 'Concert modifié');
    assert.equal(updated.body.status, 'confirmed');
    assert.equal(updated.body.required_skills, 'CACES');
    assert.equal(updated.body.day_states, '{"2026-06-01":"ok"}');
    assert.equal(updated.body.assignments.length, 1);

    const partial = await send('PUT', `/api/missions/${ids.mission}`, { notes: 'Révisé' });
    assert.equal(partial.status, 200);
    assert.equal(partial.body.notes, 'Révisé');
    assert.equal(partial.body.title, 'Concert modifié');
    assert.equal(partial.body.start_date, '2026-06-01');

    const missingDelete = await send('DELETE', '/api/missions/999999');
    assert.equal(missingDelete.status, 404);

    const removed = await send('DELETE', `/api/missions/${ids.mission}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const gone = await send('GET', `/api/missions/${ids.mission}`);
    assert.equal(gone.status, 404);

    const remaining = await send('GET', '/api/missions');
    assert.equal(remaining.status, 200);
    assert.equal(remaining.body.length, 1);
    assert.equal(remaining.body[0].id, ids.secondMission);
  });
});
