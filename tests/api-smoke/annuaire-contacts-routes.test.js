#!/usr/bin/env node
/**
 * Tests API — routes contacts de l'annuaire.
 *
 * Couvre les contrats HTTP extraits de annuaireRoutes.js :
 * - GET /api/annuaire/contacts (recherche, filtres, pagination) ;
 * - POST/PUT/DELETE /api/annuaire/contacts et synchronisation des liens.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAnnuaireContactsRoutes } = await import('../../apps/api/annuaireContactsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'contacts-test', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

let server;
let baseUrl;
let clientId;
let supplierId;
let prestataireId;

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
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, 1, ?)',
  ).run(777, 'contacts-test@test.local', 'contacts-test', 'not-a-real-hash', '{}');
  db.prepare('DELETE FROM annuaire_contact_entity_links').run();
  db.prepare('DELETE FROM annuaire_contacts').run();
  db.prepare('DELETE FROM clients').run();
  db.prepare('DELETE FROM suppliers').run();
  db.prepare('DELETE FROM prestataires').run();

  clientId = db
    .prepare('INSERT INTO clients (name) VALUES (?)')
    .run('Client Contact').lastInsertRowid;
  supplierId = db
    .prepare('INSERT INTO suppliers (name) VALUES (?)')
    .run('Fournisseur Contact').lastInsertRowid;
  prestataireId = db
    .prepare('INSERT INTO prestataires (name) VALUES (?)')
    .run('Prestataire Contact').lastInsertRowid;

  const app = express();
  app.use(express.json());
  setupAnnuaireContactsRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('annuaire — contacts', () => {
  it('liste vide avec pagination par défaut', async () => {
    const res = await send('GET', '/api/annuaire/contacts');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { data: [], total: 0, page: 1, limit: 50 });
  });

  it('refuse un corps invalide et un nom manquant', async () => {
    const invalid = await send('POST', '/api/annuaire/contacts', { last_name: 'Martin' });
    assert.equal(invalid.status, 400);

    const noLastName = await send('POST', '/api/annuaire/contacts', { name: 'Sans nom' });
    assert.equal(noLastName.status, 400);
    assert.deepEqual(noLastName.body, { success: false, error: 'Le nom est requis' });
  });

  it('crée un contact lié et synchronise ses liens primaires', async () => {
    const created = await send('POST', '/api/annuaire/contacts', {
      name: 'Paul Martin',
      client_id: clientId,
      supplier_id: supplierId,
      first_name: 'Paul',
      last_name: 'Martin',
      job_title: 'Acheteur',
      email: 'paul.martin@example.com',
      phone: '0612345678',
      is_primary: true,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.last_name, 'Martin');
    assert.equal(created.body.first_name, 'Paul');
    assert.equal(created.body.client_id, clientId);
    assert.equal(created.body.is_primary, 1);
    assert.equal(created.body.is_active, 1);

    const links = db
      .prepare(
        'SELECT entity_type, entity_id, source FROM annuaire_contact_entity_links WHERE contact_id = ? ORDER BY entity_type',
      )
      .all(created.body.id);
    assert.deepEqual(
      links.map((l) => ({ ...l })),
      [
        { entity_type: 'client', entity_id: clientId, source: 'manual_primary' },
        { entity_type: 'supplier', entity_id: supplierId, source: 'manual_primary' },
      ],
    );
  });

  it('filtre, recherche, pagine et renvoie les noms des entités liées', async () => {
    const demo = await send('POST', '/api/annuaire/contacts', {
      name: 'Alice Durand',
      prestataire_id: prestataireId,
      first_name: 'Alice',
      last_name: 'Durand',
      email: 'alice@example.com',
    });
    assert.equal(demo.status, 201);

    const search = await send('GET', '/api/annuaire/contacts?search=alice@example.com');
    assert.equal(search.status, 200);
    assert.equal(search.body.total, 1);
    assert.equal(search.body.data[0].last_name, 'Durand');
    assert.equal(search.body.data[0].prestataire_name, 'Prestataire Contact');
    assert.equal(search.body.data[0].client_name, '');

    const filtered = await send('GET', `/api/annuaire/contacts?client_id=${clientId}`);
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.total, 1);
    assert.equal(filtered.body.data[0].last_name, 'Martin');
    assert.equal(filtered.body.data[0].client_name, 'Client Contact');
    assert.equal(filtered.body.data[0].supplier_name, 'Fournisseur Contact');

    const paged = await send('GET', '/api/annuaire/contacts?limit=1&page=2');
    assert.equal(paged.status, 200);
    assert.equal(paged.body.total, 2);
    assert.equal(paged.body.page, 2);
    assert.equal(paged.body.limit, 1);
    assert.equal(paged.body.data.length, 1);
  });

  it('modifie un contact, remplace ses liens et refuse un identifiant inconnu', async () => {
    const list = await send('GET', '/api/annuaire/contacts?search=Martin');
    const target = list.body.data.find((c) => c.first_name === 'Paul');
    assert.ok(target);

    const missing = await send('PUT', '/api/annuaire/contacts/999999', {
      last_name: 'Fantôme',
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Contact non trouvé' });

    const updated = await send('PUT', `/api/annuaire/contacts/${target.id}`, {
      client_id: clientId,
      first_name: 'Paul',
      last_name: 'Martin Modifié',
      job_title: 'Responsable achats',
      is_primary: false,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.last_name, 'Martin Modifié');
    assert.equal(updated.body.job_title, 'Responsable achats');
    assert.equal(updated.body.supplier_id, null);
    assert.equal(updated.body.is_primary, 0);

    const links = db
      .prepare(
        'SELECT entity_type, entity_id FROM annuaire_contact_entity_links WHERE contact_id = ?',
      )
      .all(target.id);
    assert.equal(links.length, 1);
    assert.equal(links[0].entity_type, 'client');
    assert.equal(links[0].entity_id, clientId);
  });

  it('supprime un contact et refuse un identifiant inconnu ou invalide', async () => {
    const list = await send('GET', '/api/annuaire/contacts');
    const target = list.body.data.find((c) => c.last_name === 'Martin Modifié');
    assert.ok(target);

    const invalidId = await send('DELETE', '/api/annuaire/contacts/abc');
    assert.equal(invalidId.status, 400);

    const missing = await send('DELETE', '/api/annuaire/contacts/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Contact non trouvé' });

    const removed = await send('DELETE', `/api/annuaire/contacts/${target.id}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const gone = db.prepare('SELECT id FROM annuaire_contacts WHERE id = ?').get(target.id);
    assert.equal(gone, undefined);
  });
});
