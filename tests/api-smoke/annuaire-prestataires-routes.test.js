#!/usr/bin/env node
/**
 * Tests API — routes prestataires de l'annuaire.
 *
 * Couvre les contrats HTTP extraits de annuaireRoutes.js :
 * - GET /api/annuaire/prestataires (recherche, pagination) et /:id ;
 * - POST/PUT/DELETE /api/annuaire/prestataires.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAnnuairePrestatairesRoutes } =
  await import('../../apps/api/annuairePrestatairesRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'prestataires-test', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

let server;
let baseUrl;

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
  ).run(777, 'prestataires-test@test.local', 'prestataires-test', 'not-a-real-hash', '{}');
  db.prepare('DELETE FROM annuaire_contacts').run();
  db.prepare('DELETE FROM prestataires').run();

  const app = express();
  app.use(express.json());
  setupAnnuairePrestatairesRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('annuaire — prestataires', () => {
  it('liste vide avec pagination par défaut', async () => {
    const res = await send('GET', '/api/annuaire/prestataires');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { data: [], total: 0, page: 1, limit: 50 });
  });

  it('refuse un nom vide et un SIRET ou une TVA invalides', async () => {
    const noName = await send('POST', '/api/annuaire/prestataires', {});
    assert.equal(noName.status, 400);

    const emptyName = await send('POST', '/api/annuaire/prestataires', { name: '' });
    assert.equal(emptyName.status, 400);
    assert.deepEqual(emptyName.body, { success: false, error: 'Le nom est requis' });

    const badSiret = await send('POST', '/api/annuaire/prestataires', {
      name: 'SIRET invalide',
      siret: '123',
    });
    assert.equal(badSiret.status, 400);
    assert.deepEqual(badSiret.body, {
      success: false,
      error: 'Le SIRET doit contenir 14 chiffres',
    });

    const badTva = await send('POST', '/api/annuaire/prestataires', {
      name: 'TVA invalide',
      tva_intra: 'XX',
    });
    assert.equal(badTva.status, 400);
    assert.match(badTva.body.error, /TVA intra/);
  });

  it('crée un prestataire, normalise téléphone, SIRET et TVA, puis refuse un code libre en double', async () => {
    const created = await send('POST', '/api/annuaire/prestataires', {
      name: 'Prestataire Test',
      code_libre: 'PRE-001',
      phone: '6 12 34 56 78',
      phone2: '+33 6 98 76 54 32',
      siret: '732 829 320 00074',
      tva_intra: 'fr 12 345678901',
      activity_sector: 'Transport',
      city: 'Lyon',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Prestataire Test');
    assert.equal(created.body.phone, '0612345678');
    assert.equal(created.body.phone2, '0698765432');
    assert.equal(created.body.siret, '73282932000074');
    assert.equal(created.body.tva_intra, 'FR12345678901');
    assert.equal(created.body.activity_sector, 'Transport');
    assert.equal(created.body.is_active, 1);

    const duplicate = await send('POST', '/api/annuaire/prestataires', {
      name: 'Doublon',
      code_libre: 'PRE-001',
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, { success: false, error: 'Ce code libre existe déjà' });
  });

  it('recherche, pagine et renvoie le détail avec ses contacts', async () => {
    await send('POST', '/api/annuaire/prestataires', {
      name: 'Autre Prestataire',
      code_libre: 'PRE-002',
      city: 'Paris',
    });

    const search = await send('GET', '/api/annuaire/prestataires?search=Prestataire Test');
    assert.equal(search.status, 200);
    assert.equal(search.body.total, 1);
    assert.equal(search.body.data[0].name, 'Prestataire Test');
    assert.equal(search.body.data[0].contact_count, 0);

    const paged = await send(
      'GET',
      '/api/annuaire/prestataires?limit=1&page=2&sort=name&order=DESC',
    );
    assert.equal(paged.status, 200);
    assert.equal(paged.body.total, 2);
    assert.equal(paged.body.page, 2);
    assert.equal(paged.body.data.length, 1);

    const list = await send('GET', '/api/annuaire/prestataires');
    const target = list.body.data.find((p) => p.name === 'Prestataire Test');
    assert.ok(target);

    db.prepare(
      'INSERT INTO annuaire_contacts (prestataire_id, last_name, first_name, is_primary) VALUES (?, ?, ?, 1)',
    ).run(target.id, 'Martin', 'Paul');

    const detail = await send('GET', `/api/annuaire/prestataires/${target.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, target.id);
    assert.equal(detail.body.contacts.length, 1);
    assert.equal(detail.body.contacts[0].last_name, 'Martin');

    const missing = await send('GET', '/api/annuaire/prestataires/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Prestataire non trouvé' });
  });

  it('modifie un prestataire et refuse un identifiant inconnu', async () => {
    const list = await send('GET', '/api/annuaire/prestataires?search=Prestataire Test');
    const target = list.body.data[0];

    const missing = await send('PUT', '/api/annuaire/prestataires/999999', { name: 'Fantôme' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Prestataire non trouvé' });

    const badSiret = await send('PUT', `/api/annuaire/prestataires/${target.id}`, {
      name: 'Prestataire Test',
      siret: '999',
    });
    assert.equal(badSiret.status, 400);
    assert.deepEqual(badSiret.body, {
      success: false,
      error: 'Le SIRET doit contenir 14 chiffres',
    });

    const duplicate = await send('PUT', `/api/annuaire/prestataires/${target.id}`, {
      name: 'Prestataire Test',
      code_libre: 'PRE-002',
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, { success: false, error: 'Ce code libre existe déjà' });

    const updated = await send('PUT', `/api/annuaire/prestataires/${target.id}`, {
      name: 'Prestataire Modifié',
      code_libre: 'PRE-001',
      city: 'Grenoble',
      phone: '04 76 00 00 00',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Prestataire Modifié');
    assert.equal(updated.body.city, 'Grenoble');
    assert.equal(updated.body.phone, '0476000000');
    assert.equal(updated.body.is_active, 1);
  });

  it('supprime un prestataire sans contact, ou le désactive s’il a des contacts', async () => {
    const list = await send('GET', '/api/annuaire/prestataires');
    const withContact = list.body.data.find((p) => p.name === 'Prestataire Modifié');
    const withoutContact = list.body.data.find((p) => p.name === 'Autre Prestataire');
    assert.ok(withContact && withoutContact);

    const missing = await send('DELETE', '/api/annuaire/prestataires/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Prestataire non trouvé' });

    const soft = await send('DELETE', `/api/annuaire/prestataires/${withContact.id}`);
    assert.equal(soft.status, 200);
    assert.deepEqual(soft.body, { success: true });
    const stillThere = db
      .prepare('SELECT is_active FROM prestataires WHERE id = ?')
      .get(withContact.id);
    assert.equal(stillThere.is_active, 0);

    const hard = await send('DELETE', `/api/annuaire/prestataires/${withoutContact.id}`);
    assert.equal(hard.status, 200);
    assert.deepEqual(hard.body, { success: true });
    const gone = db.prepare('SELECT id FROM prestataires WHERE id = ?').get(withoutContact.id);
    assert.equal(gone, undefined);
  });
});
