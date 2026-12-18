#!/usr/bin/env node
/**
 * Tests API — recherche rapide de l'annuaire.
 *
 * Couvre le contrat HTTP extrait de annuaireRoutes.js :
 * - GET /api/annuaire/search (clients, fournisseurs, prestataires, contacts).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAnnuaireSearchRoutes } = await import('../../apps/api/annuaireSearchRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'search-test', isAdmin: true, permissions: {} };
  next();
}

let server;
let baseUrl;

async function search(query, params = {}) {
  const qs = new URLSearchParams(params);
  if (query !== undefined) qs.set('q', query);
  const res = await fetch(`${baseUrl}/api/annuaire/search?${qs}`);
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  db.prepare('DELETE FROM annuaire_contacts').run();
  db.prepare('DELETE FROM clients').run();
  db.prepare('DELETE FROM suppliers').run();
  db.prepare('DELETE FROM prestataires').run();

  const clientId = db
    .prepare('INSERT INTO clients (name, code_libre, phone, email, city) VALUES (?, ?, ?, ?, ?)')
    .run(
      'Transports Martin',
      'CLI-S1',
      '0476000001',
      'contact@martin.fr',
      'Grenoble',
    ).lastInsertRowid;
  db.prepare(
    'INSERT INTO suppliers (name, code_libre, phone, email, city) VALUES (?, ?, ?, ?, ?)',
  ).run('Fournitures Martin', 'SUP-S1', '0476000002', 'vente@fournitures.fr', 'Lyon');
  db.prepare(
    'INSERT INTO prestataires (name, code_libre, phone, email, city) VALUES (?, ?, ?, ?, ?)',
  ).run('Prestataire Martin', 'PRE-S1', '0476000003', 'info@prestataire.fr', 'Paris');
  db.prepare(
    'INSERT INTO annuaire_contacts (client_id, first_name, last_name, email, phone, job_title) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(clientId, 'Paul', 'Martin', 'paul.martin@martin.fr', '0612345678', 'Acheteur');

  const app = express();
  app.use(express.json());
  setupAnnuaireSearchRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('annuaire — recherche rapide', () => {
  it('renvoie des listes vides sans requête ou avec moins de 2 caractères', async () => {
    const emptyShape = { clients: [], suppliers: [], prestataires: [], contacts: [] };

    const noQuery = await search();
    assert.equal(noQuery.status, 200);
    assert.deepEqual(noQuery.body, emptyShape);

    const shortQuery = await search('M');
    assert.equal(shortQuery.status, 200);
    assert.deepEqual(shortQuery.body, emptyShape);
  });

  it('cherche dans toutes les entités et renvoie les types attendus', async () => {
    const res = await search('Martin');
    assert.equal(res.status, 200);
    assert.equal(res.body.clients.length, 1);
    assert.equal(res.body.clients[0].entity_type, 'client');
    assert.equal(res.body.suppliers.length, 1);
    assert.equal(res.body.suppliers[0].entity_type, 'supplier');
    assert.equal(res.body.prestataires.length, 1);
    assert.equal(res.body.prestataires[0].entity_type, 'prestataire');
    assert.equal(res.body.contacts.length, 1);
    assert.equal(res.body.contacts[0].entity_type, 'contact');
    assert.equal(res.body.contacts[0].last_name, 'Martin');
    assert.equal(res.body.contacts[0].parent_type, 'client');
    assert.equal(res.body.contacts[0].entity_name, 'Transports Martin');
  });

  it('respecte la limite demandée et la borne à 50', async () => {
    db.prepare('INSERT INTO clients (name, code_libre) VALUES (?, ?)').run('Martin Bis', 'CLI-S2');

    const limited = await search('Martin', { limit: '1' });
    assert.equal(limited.status, 200);
    assert.equal(limited.body.clients.length, 1);
    assert.equal(limited.body.contacts.length, 1);

    const capped = await search('Martin', { limit: '500' });
    assert.equal(capped.status, 200);
    assert.equal(capped.body.clients.length, 2);
  });

  it('trouve un contact sans entité liée avec un nom d’entité vide', async () => {
    db.prepare(
      "INSERT INTO annuaire_contacts (last_name, first_name) VALUES ('Orphelin', 'Zoé')",
    ).run();

    const res = await search('Orphelin');
    assert.equal(res.status, 200);
    assert.equal(res.body.contacts.length, 1);
    assert.equal(res.body.contacts[0].entity_name, '');
    assert.equal(res.body.contacts[0].parent_type, 'prestataire');
  });
});
