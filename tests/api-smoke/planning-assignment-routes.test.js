#!/usr/bin/env node
/**
 * Tests API — routes des affectations multiples (`assignmentRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupAssignmentRoutes } from '../../apps/api/planning/assignmentRoutes.js';

const ENTITY_ID = 'AF92001';

let server;
let baseUrl;
let personId;

function authenticateToken(req, _res, next) {
  req.user = { id: 1, name: 'assignment-smoke', isAdmin: true, permissions: {} };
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
  personId = Number(
    db
      .prepare("INSERT INTO persons (first_name, last_name) VALUES ('Smoke', 'Affectation')")
      .run().lastInsertRowid,
  );
  const app = express();
  app.use(express.json());
  setupAssignmentRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.prepare('DELETE FROM planning_assignments WHERE entity_id = ?').run(ENTITY_ID);
  db.prepare('DELETE FROM persons WHERE id = ?').run(personId);
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — affectations du personnel', () => {
  it('liste, crée et supprime une affectation', async () => {
    const created = await send('POST', '/api/planning/planning-assignments', {
      entity_type: 'affaire',
      entity_id: ENTITY_ID,
      person_id: personId,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.length, 1);

    const list = await send(
      'GET',
      `/api/planning/planning-assignments?entity_type=affaire&entity_ids=${ENTITY_ID}`,
    );
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 1);

    const deleted = await send(
      'DELETE',
      `/api/planning/planning-assignments/${created.body[0].id}`,
    );
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body, []);
  });

  it('supprime toutes les affectations d’une entité', async () => {
    const created = await send('POST', '/api/planning/planning-assignments', {
      entity_type: 'affaire',
      entity_id: ENTITY_ID,
      person_id: personId,
    });
    assert.equal(created.status, 200);

    const cleared = await send(
      'DELETE',
      `/api/planning/planning-assignments/entity/affaire/${ENTITY_ID}`,
    );
    assert.equal(cleared.status, 200);
    assert.deepEqual(cleared.body, []);
  });
});
