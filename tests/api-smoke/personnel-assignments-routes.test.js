#!/usr/bin/env node
/**
 * Tests — routes affectations (`personnelAssignmentsRoutes.js`).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupAssignmentsRoutes } from '../../apps/api/personnelAssignmentsRoutes.js';

let server;
let baseUrl;
let personJean;
let personInactive;
const ids = {};

function authenticateToken(req, _res, next) {
  req.user = { id: 771, name: 'assignments-test', role: 'admin' };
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

function insertMission(title, startDate, endDate, options = {}) {
  return Number(
    db
      .prepare(
        `INSERT INTO missions (title, start_date, end_date, status, position)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(title, startDate, endDate, options.status || 'draft', options.position || null)
      .lastInsertRowid,
  );
}

before(async () => {
  db.prepare('DELETE FROM mission_assignments').run();
  db.prepare('DELETE FROM availabilities').run();
  db.prepare('DELETE FROM missions').run();
  db.prepare('DELETE FROM persons').run();
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(771, 'assignments@test.local', 'assignments-test', 'not-a-real-hash', 1, '{}');

  personJean = Number(
    db
      .prepare(
        "INSERT INTO persons (first_name, last_name, status) VALUES ('Jean', 'Dupont', 'active')",
      )
      .run().lastInsertRowid,
  );
  personInactive = Number(
    db
      .prepare(
        "INSERT INTO persons (first_name, last_name, status) VALUES ('Paul', 'Inactif', 'inactive')",
      )
      .run().lastInsertRowid,
  );

  ids.missionA = insertMission('Concert', '2026-06-01', '2026-06-03', { position: 'Régie' });
  ids.missionB = insertMission('Salon', '2026-06-01', '2026-06-03');
  ids.missionC = insertMission('Atelier', '2026-05-01', '2026-05-02', { status: 'open' });

  const app = express();
  app.use(express.json());
  setupAssignmentsRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('personnel — affectations et planning', () => {
  it('crée une affectation avec validations et warnings', async () => {
    const empty = await send('GET', '/api/assignments');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);

    const invalid = await send('POST', '/api/assignments', {});
    assert.equal(invalid.status, 400);

    const badMission = await send('POST', '/api/assignments', {
      mission_id: 999999,
      person_id: personJean,
    });
    assert.equal(badMission.status, 404);
    assert.deepEqual(badMission.body, { success: false, error: 'Mission non trouvée' });

    const badPerson = await send('POST', '/api/assignments', {
      mission_id: ids.missionA,
      person_id: 999999,
    });
    assert.equal(badPerson.status, 404);
    assert.deepEqual(badPerson.body, { success: false, error: 'Personne non trouvée' });

    const inactive = await send('POST', '/api/assignments', {
      mission_id: ids.missionA,
      person_id: personInactive,
    });
    assert.equal(inactive.status, 400);
    assert.deepEqual(inactive.body, { success: false, error: 'Cette personne est inactive' });

    const created = await send('POST', '/api/assignments', {
      mission_id: ids.missionA,
      person_id: personJean,
      status: 'confirmed',
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.mission_id, ids.missionA);
    assert.equal(created.body.status, 'confirmed');
    assert.equal(created.body.first_name, 'Jean');
    assert.equal(created.body.position, 'Régie');
    assert.equal(created.body.warnings.conflicts, null);
    assert.equal(created.body.warnings.unavailabilities, null);

    const duplicate = await send('POST', '/api/assignments', {
      mission_id: ids.missionA,
      person_id: personJean,
    });
    assert.equal(duplicate.status, 409);

    db.prepare(
      `INSERT INTO availabilities (person_id, start_date, end_date, type, status, created_by)
       VALUES (?, '2026-06-01', '2026-06-03', 'unavailable', 'approved', 771)`,
    ).run(personJean);

    const warned = await send('POST', '/api/assignments', {
      mission_id: ids.missionB,
      person_id: personJean,
      status: 'proposed',
      position: 'Plateau',
      comment: 'Disponible',
    });
    assert.equal(warned.status, 200);
    assert.equal(warned.body.status, 'proposed');
    assert.equal(warned.body.position, 'Plateau');
    assert.equal(warned.body.warnings.conflicts.length, 1);
    assert.equal(warned.body.warnings.conflicts[0].title, 'Concert');
    assert.equal(warned.body.warnings.unavailabilities.length, 1);
    ids.assignmentB = warned.body.id;

    const byMission = await send('GET', `/api/assignments?mission_id=${ids.missionB}`);
    assert.equal(byMission.status, 200);
    assert.equal(byMission.body.length, 1);
    assert.equal(byMission.body[0].mission_title, 'Salon');

    const byPersonStatus = await send(
      'GET',
      `/api/assignments?person_id=${personJean}&status=proposed`,
    );
    assert.equal(byPersonStatus.status, 200);
    assert.equal(byPersonStatus.body.length, 1);
    assert.equal(byPersonStatus.body[0].id, ids.assignmentB);

    const paged = await send('GET', '/api/assignments?page=1&limit=1');
    assert.equal(paged.status, 200);
    assert.equal(paged.body.data.length, 1);
    assert.equal(paged.body.pagination.total, 2);
  });

  it('met à jour une affectation, passe la mission en staffed et supprime', async () => {
    const created = await send('POST', '/api/assignments', {
      mission_id: ids.missionC,
      person_id: personJean,
      status: 'proposed',
    });
    assert.equal(created.status, 200);
    ids.assignmentC = created.body.id;

    const missingPut = await send('PUT', '/api/assignments/999999', { status: 'confirmed' });
    assert.equal(missingPut.status, 404);
    assert.deepEqual(missingPut.body, { success: false, error: 'Affectation non trouvée' });

    const updated = await send('PUT', `/api/assignments/${ids.assignmentC}`, {
      status: 'confirmed',
      position: 'Régie plateau',
      comment: 'Validé',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.status, 'confirmed');
    assert.equal(updated.body.position, 'Régie plateau');
    assert.equal(updated.body.comment, 'Validé');
    assert.ok(updated.body.responded_at);

    const mission = db.prepare('SELECT status FROM missions WHERE id = ?').get(ids.missionC);
    assert.equal(mission.status, 'staffed');

    const missingDelete = await send('DELETE', '/api/assignments/999999');
    assert.equal(missingDelete.status, 404);

    const removed = await send('DELETE', `/api/assignments/${ids.assignmentC}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const gone = db.prepare('SELECT id FROM mission_assignments WHERE id = ?').get(ids.assignmentC);
    assert.equal(gone, undefined);

    const deleteAgain = await send('DELETE', `/api/assignments/${ids.assignmentC}`);
    assert.equal(deleteAgain.status, 404);
  });

  it('renvoie le planning global du personnel', async () => {
    const invalid = await send('GET', '/api/personnel/planning');
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, {
      success: false,
      error: 'start_date et end_date sont requis',
    });

    const planning = await send(
      'GET',
      '/api/personnel/planning?start_date=2026-05-01&end_date=2026-06-15',
    );
    assert.equal(planning.status, 200);
    assert.equal(planning.body.missions.length, 3);
    const missionA = planning.body.missions.find((m) => m.id === ids.missionA);
    assert.equal(missionA.assignments.length, 1);
    assert.equal(missionA.assignments[0].first_name, 'Jean');
    assert.equal(missionA.assignments[0].status, 'confirmed');
    assert.equal(planning.body.availabilities.length, 1);
    assert.deepEqual(planning.body.taskAssignments, []);

    const filtered = await send(
      'GET',
      `/api/personnel/planning?start_date=2026-05-01&end_date=2026-06-15&person_id=${personJean}`,
    );
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.missions.length, 2);
    assert.deepEqual(
      filtered.body.missions.map((m) => m.id),
      [ids.missionA, ids.missionB],
    );
    assert.equal(filtered.body.availabilities.length, 1);
  });
});
