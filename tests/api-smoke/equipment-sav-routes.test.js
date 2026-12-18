#!/usr/bin/env node
/**
 * Tests API — tickets SAV du parc matériel.
 *
 * Couvre les contrats HTTP extraits de equipmentRoutes.js :
 * - GET/POST/PUT/DELETE /api/sav-tickets et /stats, /request, /report ;
 * - GET /api/sav-tickets/unlinked, PUT /api/sav-tickets/:id/link ;
 * - DELETE /api/sav-tickets/duplicates ;
 * - GET /api/sav-tickets/report/pdf et /active/pdf.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupSavTicketsRoutes } = await import('../../apps/api/equipmentSavRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'sav-test@local', 'sav-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'sav-test', isAdmin: true, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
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
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

async function sendPdf(path) {
  const res = await fetch(`${baseUrl}${path}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buffer };
}

before(async () => {
  const equipment = db
    .prepare("INSERT INTO equipment (name, reference, status) VALUES (?, ?, 'available')")
    .run('Équipement SAV test', 'REF-SAV-TEST');
  equipmentId = equipment.lastInsertRowid;

  const app = express();
  app.use(express.json());
  setupSavTicketsRoutes(app, authenticateToken, passThrough, passThrough);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('equipment — tickets SAV', () => {
  it('crée des tickets, les liste avec pagination et met l’équipement en maintenance', async () => {
    const invalidRequest = await send('POST', '/api/sav-tickets/request', {});
    assert.equal(invalidRequest.status, 400);
    assert.deepEqual(invalidRequest.body, {
      success: false,
      error: 'Équipement et titre requis',
    });

    const request = await send('POST', '/api/sav-tickets/request', {
      equipment_id: equipmentId,
      title: 'Demande SAV test',
    });
    assert.equal(request.status, 201);
    assert.equal(typeof request.body.id, 'number');

    const missingEquipment = await send('POST', '/api/sav-tickets', {
      equipment_id: 999999,
      title: 'Ticket fantôme',
    });
    assert.equal(missingEquipment.status, 400);
    assert.deepEqual(missingEquipment.body, {
      success: false,
      error: 'Équipement introuvable',
    });

    const created = await send('POST', '/api/sav-tickets', {
      equipment_id: equipmentId,
      title: 'Fuite hydraulique',
      description: 'Fuite sur vérin',
      type: 'panne',
      priority: 'high',
    });
    assert.equal(created.status, 201);
    assert.equal(typeof created.body.id, 'number');

    const equipment = db.prepare('SELECT status FROM equipment WHERE id = ?').get(equipmentId);
    assert.equal(equipment.status, 'maintenance');

    const list = await send('GET', '/api/sav-tickets');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));
    const ticket = list.body.find((item) => item.id === created.body.id);
    assert.ok(ticket);
    assert.equal(ticket.title, 'Fuite hydraulique');
    assert.equal(ticket.equipment_name, 'Équipement SAV test');

    const filtered = await send('GET', '/api/sav-tickets?status=open&priority=high');
    assert.equal(filtered.status, 200);
    assert.ok(filtered.body.some((item) => item.id === created.body.id));

    const paginated = await send('GET', '/api/sav-tickets?page=1&limit=1');
    assert.equal(paginated.status, 200);
    assert.equal(paginated.body.data.length, 1);
    assert.equal(paginated.body.pagination.page, 1);
    assert.equal(paginated.body.pagination.limit, 1);
    assert.ok(paginated.body.pagination.total >= 2);

    const stats = await send('GET', '/api/sav-tickets/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.open, 2);
    assert.equal(typeof stats.body.total_cost, 'number');
  });

  it('met à jour un ticket avec transitions d’état puis le supprime', async () => {
    const missing = await send('PUT', '/api/sav-tickets/999999', { status: 'in_progress' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Ticket non trouvé' });

    const created = await send('POST', '/api/sav-tickets', {
      equipment_id: equipmentId,
      title: 'Panne électrique',
    });
    assert.equal(created.status, 201);
    const ticketId = created.body.id;

    const updated = await send('PUT', `/api/sav-tickets/${ticketId}`, {
      assigned_to: null,
      type: 'panne',
      priority: 'medium',
      status: 'in_progress',
      title: 'Panne électrique',
      description: 'Diagnostic en cours',
      resolution: null,
      cost: null,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.success, true);
    assert.equal(updated.body.status, 'in_progress');

    const invalidTransition = await send('PUT', `/api/sav-tickets/${ticketId}`, {
      assigned_to: null,
      type: 'panne',
      priority: 'medium',
      status: 'open',
      title: 'Panne électrique',
      description: 'Diagnostic en cours',
      resolution: null,
      cost: null,
    });
    assert.equal(invalidTransition.status, 400);
    assert.match(invalidTransition.body.error, /^Transition de statut invalide/);

    const removed = await send('DELETE', `/api/sav-tickets/${ticketId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });
    assert.equal(db.prepare('SELECT id FROM sav_tickets WHERE id = ?').get(ticketId), undefined);
  });

  it('liste les tickets non liés et les rattache à un équipement', async () => {
    const inserted = db
      .prepare(
        `INSERT INTO sav_tickets (equipment_id, title, status, type, priority)
         VALUES (NULL, 'Ticket importé test', 'open', 'panne', 'medium')`,
      )
      .run();
    const ticketId = inserted.lastInsertRowid;

    const unlinked = await send('GET', '/api/sav-tickets/unlinked');
    assert.equal(unlinked.status, 200);
    assert.ok(unlinked.body.some((item) => item.id === ticketId));

    const missingEquipmentId = await send('PUT', `/api/sav-tickets/${ticketId}/link`, {});
    assert.equal(missingEquipmentId.status, 400);
    assert.deepEqual(missingEquipmentId.body, { success: false, error: 'equipment_id requis' });

    const unknown = await send('PUT', '/api/sav-tickets/999999/link', {
      equipment_id: equipmentId,
    });
    assert.equal(unknown.status, 404);
    assert.deepEqual(unknown.body, { success: false, error: 'Ticket non trouvé' });

    const linked = await send('PUT', `/api/sav-tickets/${ticketId}/link`, {
      equipment_id: equipmentId,
    });
    assert.equal(linked.status, 200);
    assert.equal(linked.body.success, true);
    assert.equal(linked.body.equipment_id, equipmentId);
  });

  it('supprime les doublons de tickets', async () => {
    const insert = db.prepare(
      `INSERT INTO sav_tickets (equipment_id, title, status, type, priority)
       VALUES (?, 'Doublon SAV test', 'open', 'panne', 'medium')`,
    );
    insert.run(equipmentId);
    insert.run(equipmentId);

    const removed = await send('DELETE', '/api/sav-tickets/duplicates');
    assert.equal(removed.status, 200);
    assert.equal(removed.body.removed, 1);
    assert.equal(removed.body.message, '1 doublon(s) supprimé(s)');

    const remaining = db
      .prepare("SELECT COUNT(*) as c FROM sav_tickets WHERE title = 'Doublon SAV test'")
      .get();
    assert.equal(remaining.c, 1);
  });

  it('retourne le rapport, le PDF de rapport et le PDF des tickets actifs', async () => {
    const missingParams = await send('GET', '/api/sav-tickets/report');
    assert.equal(missingParams.status, 400);
    assert.deepEqual(missingParams.body, {
      success: false,
      error: 'Paramètres start et end requis',
    });

    const report = await send(
      'GET',
      '/api/sav-tickets/report?start=2000-01-01&end=2100-01-01&type=all',
    );
    assert.equal(report.status, 200);
    assert.ok(Array.isArray(report.body));
    assert.ok(report.body.some((item) => item.title === 'Fuite hydraulique'));

    const reportPdf = await sendPdf(
      '/api/sav-tickets/report/pdf?start=2000-01-01&end=2100-01-01&type=all',
    );
    assert.equal(reportPdf.status, 200);
    assert.equal(reportPdf.headers.get('content-type'), 'application/pdf');
    assert.match(reportPdf.headers.get('content-disposition'), /rapport-maintenance/);
    assert.equal(reportPdf.buffer.subarray(0, 4).toString(), '%PDF');

    const activePdf = await sendPdf('/api/sav-tickets/active/pdf');
    assert.equal(activePdf.status, 200);
    assert.equal(activePdf.headers.get('content-type'), 'application/pdf');
    assert.match(activePdf.headers.get('content-disposition'), /materiel-en-sav/);
    assert.equal(activePdf.buffer.subarray(0, 4).toString(), '%PDF');
  });
});
