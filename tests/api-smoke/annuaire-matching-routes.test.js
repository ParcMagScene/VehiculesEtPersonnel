#!/usr/bin/env node
/**
 * Tests API — matching et liaisons de l'annuaire.
 *
 * Couvre les contrats HTTP extraits de annuaireRoutes.js :
 * - GET /api/annuaire/matching-locations et POST /bulk-link-locations ;
 * - GET /api/annuaire/matching-entities, GET/POST/DELETE /entity-links ;
 * - POST /api/annuaire/bulk-link-entities ;
 * - GET /api/annuaire/matching-contact-entities et POST /bulk-link-contact-entities.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAnnuaireMatchingRoutes } = await import('../../apps/api/annuaireMatchingRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'matching-test', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

let server;
let baseUrl;
const ids = {};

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
  ).run(777, 'matching-test@test.local', 'matching-test', 'not-a-real-hash', '{}');
  db.prepare('DELETE FROM annuaire_contact_entity_links').run();
  db.prepare('DELETE FROM annuaire_contacts').run();
  db.prepare('DELETE FROM annuaire_entity_links').run();
  db.prepare('DELETE FROM clients').run();
  db.prepare('DELETE FROM suppliers').run();
  db.prepare('DELETE FROM prestataires').run();
  db.prepare('DELETE FROM locations').run();

  ids.location = Number(
    db
      .prepare('INSERT INTO locations (name, address, type) VALUES (?, ?, ?)')
      .run('Halle Test', '1 rue des Tests', 'Salle').lastInsertRowid,
  );
  ids.client = Number(
    db
      .prepare(
        'INSERT INTO clients (name, code_libre, address, city, email) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        'Dupont Électricité',
        'CLI-M1',
        '1 rue des Tests',
        'Grenoble',
        'contact@dupont-electricite.fr',
      ).lastInsertRowid,
  );
  ids.client2 = Number(
    db.prepare('INSERT INTO clients (name, code_libre) VALUES (?, ?)').run('Halle Test', 'CLI-M2')
      .lastInsertRowid,
  );
  ids.supplier = Number(
    db
      .prepare('INSERT INTO suppliers (name, code_libre, city) VALUES (?, ?, ?)')
      .run('DUPONT ELECTRICITE', 'SUP-M1', 'Grenoble').lastInsertRowid,
  );
  ids.prestataire = Number(
    db
      .prepare('INSERT INTO prestataires (name, code_libre) VALUES (?, ?)')
      .run('Prestataire Unique', 'PRE-M1').lastInsertRowid,
  );
  ids.contact = Number(
    db
      .prepare(
        'INSERT INTO annuaire_contacts (first_name, last_name, email, is_active) VALUES (?, ?, ?, 1)',
      )
      .run('Paul', 'Martin', 'paul@dupont-electricite.fr').lastInsertRowid,
  );

  const app = express();
  app.use(express.json());
  setupAnnuaireMatchingRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('annuaire — matching et liaisons', () => {
  it('propose des correspondances lieu ↔ entités par nom ou adresse', async () => {
    const res = await send('GET', '/api/annuaire/matching-locations');
    assert.equal(res.status, 200);
    const byName = res.body.matches.find((m) => m.entity_id === ids.client2);
    assert.ok(byName);
    assert.equal(byName.entity_type, 'client');
    assert.equal(byName.match_reason, 'name');
    assert.equal(byName.location_id, ids.location);

    const byAddr = res.body.matches.find((m) => m.entity_id === ids.client);
    assert.ok(byAddr);
    assert.equal(byAddr.match_reason, 'address');
  });

  it('lie en masse des entités à un lieu et invalide un corps vide', async () => {
    const invalid = await send('POST', '/api/annuaire/bulk-link-locations', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, {
      success: false,
      error: 'Le tableau links est requis',
    });

    const res = await send('POST', '/api/annuaire/bulk-link-locations', {
      links: [
        { entity_type: 'client', entity_id: ids.client2, location_id: ids.location },
        { entity_type: 'inconnu', entity_id: 1, location_id: ids.location },
        { entity_type: 'client', entity_id: ids.client, location_id: 999999 },
      ],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, linked: 1 });

    const linked = db.prepare('SELECT location_id FROM clients WHERE id = ?').get(ids.client2);
    assert.equal(linked.location_id, ids.location);

    const after = await send('GET', '/api/annuaire/matching-locations');
    assert.ok(!after.body.matches.some((m) => m.entity_id === ids.client2));
  });

  it('propose des correspondances entités par nom normalisé', async () => {
    const res = await send('GET', '/api/annuaire/matching-entities');
    assert.equal(res.status, 200);
    const match = res.body.matches.find(
      (m) =>
        (m.entity_a_id === ids.client && m.entity_b_id === ids.supplier) ||
        (m.entity_a_id === ids.supplier && m.entity_b_id === ids.client),
    );
    assert.ok(match);
    assert.equal(match.entity_a_type, 'client');
    assert.equal(match.entity_b_type, 'supplier');
    assert.equal(match.normalized_name, 'dupont electricite');
    assert.equal(match.match_reason, 'exact_name_and_city');
    assert.equal(match.confidence, 1);
  });

  it('crée une liaison entre entités, refuse les cas invalides et la met à jour', async () => {
    const badType = await send('POST', '/api/annuaire/entity-links', {
      entity_a_type: 'inconnu',
      entity_a_id: ids.client,
      entity_b_type: 'supplier',
      entity_b_id: ids.supplier,
    });
    assert.equal(badType.status, 400);
    assert.deepEqual(badType.body, { success: false, error: 'Type entité invalide' });

    const self = await send('POST', '/api/annuaire/entity-links', {
      entity_a_type: 'client',
      entity_a_id: ids.client,
      entity_b_type: 'client',
      entity_b_id: ids.client,
    });
    assert.equal(self.status, 400);
    assert.deepEqual(self.body, {
      success: false,
      error: 'Impossible de lier une entité à elle-même',
    });

    const missing = await send('POST', '/api/annuaire/entity-links', {
      entity_a_type: 'client',
      entity_a_id: ids.client,
      entity_b_type: 'supplier',
      entity_b_id: 999999,
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, {
      success: false,
      error: 'Une des entités est introuvable',
    });

    const created = await send('POST', '/api/annuaire/entity-links', {
      entity_a_type: 'supplier',
      entity_a_id: ids.supplier,
      entity_b_type: 'client',
      entity_b_id: ids.client,
      status: 'suggested',
      confidence: 0.5,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.link.entity_a_type, 'client');
    assert.equal(created.body.link.entity_b_type, 'supplier');
    assert.equal(created.body.link.status, 'suggested');
    assert.equal(created.body.link.confidence, 0.5);
    const linkId = created.body.link.id;

    const updated = await send('POST', '/api/annuaire/entity-links', {
      entity_a_type: 'client',
      entity_a_id: ids.client,
      entity_b_type: 'supplier',
      entity_b_id: ids.supplier,
      notes: 'Confirmé',
    });
    assert.equal(updated.status, 201);
    assert.equal(updated.body.link.id, linkId);
    assert.equal(updated.body.link.status, 'confirmed');
    assert.equal(updated.body.link.notes, 'Confirmé');

    const suggested = await send('GET', '/api/annuaire/entity-links?status=suggested');
    assert.equal(suggested.status, 200);
    assert.ok(Array.isArray(suggested.body.links));
    assert.ok(!suggested.body.links.some((l) => l.id === linkId));

    const all = await send('GET', '/api/annuaire/entity-links');
    assert.equal(all.status, 200);
    const row = all.body.links.find((l) => l.id === linkId);
    assert.ok(row);
    assert.equal(row.entity_a_name, 'Dupont Électricité');
    assert.equal(row.entity_b_name, 'DUPONT ELECTRICITE');
    assert.equal(row.entity_a_code_libre, 'CLI-M1');

    const matches = await send('GET', '/api/annuaire/matching-entities');
    const stillSuggested = matches.body.matches.find(
      (m) => m.entity_a_id === ids.client && m.entity_b_id === ids.supplier,
    );
    assert.ok(!stillSuggested);

    const removed = await send('DELETE', `/api/annuaire/entity-links/${linkId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const gone = await send('DELETE', `/api/annuaire/entity-links/${linkId}`);
    assert.equal(gone.status, 404);
    assert.deepEqual(gone.body, { success: false, error: 'Liaison introuvable' });
  });

  it('lie en masse des entités et ignore les liaisons invalides', async () => {
    const invalid = await send('POST', '/api/annuaire/bulk-link-entities', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, { success: false, error: 'Le tableau links est requis' });

    const res = await send('POST', '/api/annuaire/bulk-link-entities', {
      links: [
        {
          entity_a_type: 'client',
          entity_a_id: ids.client,
          entity_b_type: 'prestataire',
          entity_b_id: ids.prestataire,
        },
        {
          entity_a_type: 'client',
          entity_a_id: ids.client,
          entity_b_type: 'client',
          entity_b_id: ids.client,
        },
        { entity_a_type: 'inconnu', entity_a_id: 1, entity_b_type: 'client', entity_b_id: 1 },
      ],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, linked: 1 });

    const links = await send('GET', '/api/annuaire/entity-links');
    const row = links.body.links.find(
      (l) =>
        l.entity_a_type === 'client' &&
        l.entity_a_id === ids.client &&
        l.entity_b_type === 'prestataire' &&
        l.entity_b_id === ids.prestataire,
    );
    assert.ok(row);
    assert.equal(row.status, 'confirmed');
  });

  it('propose et crée des liaisons contact → entité par email', async () => {
    const matches = await send('GET', '/api/annuaire/matching-contact-entities');
    assert.equal(matches.status, 200);
    const match = matches.body.matches.find(
      (m) => m.contact_id === ids.contact && m.entity_type === 'client',
    );
    assert.ok(match);
    assert.equal(match.entity_id, ids.client);
    assert.equal(match.match_reason, 'email_domain_exact');
    assert.equal(match.confidence, 1);

    const invalid = await send('POST', '/api/annuaire/bulk-link-contact-entities', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, {
      success: false,
      error: 'Le tableau links est requis',
    });

    const res = await send('POST', '/api/annuaire/bulk-link-contact-entities', {
      links: [
        {
          contact_id: ids.contact,
          entity_type: 'client',
          entity_id: ids.client,
          confidence: 0.9,
          notes: 'Email',
        },
        { contact_id: ids.contact, entity_type: 'inconnu', entity_id: 1 },
        { contact_id: 999999, entity_type: 'client', entity_id: ids.client },
      ],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, linked: 1 });

    const link = db
      .prepare(
        'SELECT source, confidence, notes FROM annuaire_contact_entity_links WHERE contact_id = ? AND entity_type = ? AND entity_id = ?',
      )
      .get(ids.contact, 'client', ids.client);
    assert.equal(link.source, 'auto_email');
    assert.equal(link.confidence, 0.9);
    assert.equal(link.notes, 'Email');

    const contact = db
      .prepare('SELECT client_id FROM annuaire_contacts WHERE id = ?')
      .get(ids.contact);
    assert.equal(contact.client_id, ids.client);

    const after = await send('GET', '/api/annuaire/matching-contact-entities');
    assert.ok(
      !after.body.matches.some((m) => m.contact_id === ids.contact && m.entity_type === 'client'),
    );
  });
});
