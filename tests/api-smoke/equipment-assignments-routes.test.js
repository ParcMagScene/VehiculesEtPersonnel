#!/usr/bin/env node
/**
 * Tests API — assignations du parc matériel.
 *
 * Couvre les contrats HTTP extraits de equipmentRoutes.js :
 * - GET/POST /api/equipment-assignments ;
 * - PUT /api/equipment-assignments/:id/return.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupEquipmentAssignmentsRoutes } =
  await import('../../apps/api/equipmentAssignmentsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'assignments-test@local', 'assignments-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'assignments-test', isAdmin: true, permissions: {} };
  next();
}

let server;
let baseUrl;
let equipmentId;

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
  const equipment = db
    .prepare("INSERT INTO equipment (name, reference, status) VALUES (?, ?, 'available')")
    .run('Équipement assignation test', 'REF-ASSIGN-TEST');
  equipmentId = equipment.lastInsertRowid;

  const app = express();
  app.use(express.json());
  setupEquipmentAssignmentsRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('equipment — assignations', () => {
  it('crée une assignation, la liste et passe l’équipement en service', async () => {
    const initial = await send('GET', '/api/equipment-assignments');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, []);

    const invalid = await send('POST', '/api/equipment-assignments', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, {
      success: false,
      error: 'Équipement et date de début requis',
    });

    const created = await send('POST', '/api/equipment-assignments', {
      equipment_id: equipmentId,
      assigned_to: null,
      start_date: '2026-12-18',
      notes: 'Prêt chantier',
    });
    assert.equal(created.status, 201);
    assert.equal(typeof created.body.id, 'number');

    const equipment = db.prepare('SELECT status FROM equipment WHERE id = ?').get(equipmentId);
    assert.equal(equipment.status, 'in_use');

    const list = await send('GET', '/api/equipment-assignments');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));
    const assignment = list.body.find((item) => item.id === created.body.id);
    assert.ok(assignment);
    assert.equal(assignment.equipment_name, 'Équipement assignation test');
    assert.equal(assignment.status, 'active');

    const filtered = await send(
      'GET',
      `/api/equipment-assignments?equipment_id=${equipmentId}&status=active`,
    );
    assert.equal(filtered.status, 200);
    assert.ok(filtered.body.some((item) => item.id === created.body.id));

    const paginated = await send('GET', '/api/equipment-assignments?page=1&limit=1');
    assert.equal(paginated.status, 200);
    assert.equal(paginated.body.data.length, 1);
    assert.equal(paginated.body.pagination.page, 1);
    assert.equal(paginated.body.pagination.limit, 1);
  });

  it('refuse une double affectation active', async () => {
    const conflict = await send('POST', '/api/equipment-assignments', {
      equipment_id: equipmentId,
      assigned_to: null,
      start_date: '2026-12-19',
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, 'Cet équipement est déjà affecté');
    assert.equal(typeof conflict.body.existing.id, 'number');
    assert.equal(conflict.body.existing.start_date, '2026-12-18');
  });

  it('retourne une assignation et remet l’équipement disponible', async () => {
    const list = await send('GET', `/api/equipment-assignments?equipment_id=${equipmentId}`);
    const assignment = list.body.find((item) => item.status === 'active');
    assert.ok(assignment);

    const missing = await send('PUT', '/api/equipment-assignments/999999/return');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Assignation non trouvée' });

    const returned = await send('PUT', `/api/equipment-assignments/${assignment.id}/return`);
    assert.equal(returned.status, 200);
    assert.equal(returned.body.success, true);
    assert.equal(returned.body.status, 'returned');
    assert.equal(typeof returned.body.end_date, 'string');

    const equipment = db.prepare('SELECT status FROM equipment WHERE id = ?').get(equipmentId);
    assert.equal(equipment.status, 'available');
  });
});
