#!/usr/bin/env node
/**
 * Tests API — routes fournisseurs de l'annuaire.
 *
 * Couvre les contrats HTTP extraits de annuaireRoutes.js :
 * - GET /api/annuaire/suppliers (recherche, pagination) et /:id ;
 * - POST/PUT/DELETE /api/annuaire/suppliers.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAnnuaireSuppliersRoutes } = await import('../../apps/api/annuaireSuppliersRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'suppliers-test', isAdmin: true, permissions: {} };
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
  ).run(777, 'suppliers-test@test.local', 'suppliers-test', 'not-a-real-hash', '{}');
  db.prepare('DELETE FROM annuaire_contacts').run();
  db.prepare('DELETE FROM suppliers').run();

  const app = express();
  app.use(express.json());
  setupAnnuaireSuppliersRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('annuaire — fournisseurs', () => {
  it('liste vide avec pagination par défaut', async () => {
    const res = await send('GET', '/api/annuaire/suppliers');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { data: [], total: 0, page: 1, limit: 50 });
  });

  it('refuse un nom vide et un SIRET ou une TVA invalides', async () => {
    const noName = await send('POST', '/api/annuaire/suppliers', {});
    assert.equal(noName.status, 400);

    const emptyName = await send('POST', '/api/annuaire/suppliers', { name: '' });
    assert.equal(emptyName.status, 400);
    assert.deepEqual(emptyName.body, { success: false, error: 'Le nom est requis' });

    const badSiret = await send('POST', '/api/annuaire/suppliers', {
      name: 'SIRET invalide',
      siret: '123',
    });
    assert.equal(badSiret.status, 400);
    assert.deepEqual(badSiret.body, {
      success: false,
      error: 'Le SIRET doit contenir 14 chiffres',
    });

    const badTva = await send('POST', '/api/annuaire/suppliers', {
      name: 'TVA invalide',
      tva_intra: 'XX',
    });
    assert.equal(badTva.status, 400);
    assert.match(badTva.body.error, /TVA intra/);
  });

  it('crée un fournisseur, normalise téléphone, SIRET et TVA, puis refuse un code libre en double', async () => {
    const created = await send('POST', '/api/annuaire/suppliers', {
      name: 'Fournisseur Test',
      code_libre: 'SUP-001',
      contact_name: 'Jean Dupont',
      phone: '6 12 34 56 78',
      phone2: '+33 6 98 76 54 32',
      siret: '732 829 320 00074',
      tva_intra: 'fr 12 345678901',
      city: 'Lyon',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Fournisseur Test');
    assert.equal(created.body.contact_name, 'Jean Dupont');
    assert.equal(created.body.phone, '0612345678');
    assert.equal(created.body.phone2, '0698765432');
    assert.equal(created.body.siret, '73282932000074');
    assert.equal(created.body.tva_intra, 'FR12345678901');
    assert.equal(created.body.type, 'fournisseur');
    assert.equal(created.body.is_active, 1);

    const duplicate = await send('POST', '/api/annuaire/suppliers', {
      name: 'Doublon',
      code_libre: 'SUP-001',
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, { success: false, error: 'Ce code libre existe déjà' });
  });

  it('recherche, pagine et renvoie le détail avec ses contacts', async () => {
    await send('POST', '/api/annuaire/suppliers', {
      name: 'Autre Fournisseur',
      code_libre: 'SUP-002',
      city: 'Paris',
    });

    const search = await send('GET', '/api/annuaire/suppliers?search=Fournisseur Test');
    assert.equal(search.status, 200);
    assert.equal(search.body.total, 1);
    assert.equal(search.body.data[0].name, 'Fournisseur Test');
    assert.equal(search.body.data[0].contact_count, 0);
    assert.equal(search.body.data[0].order_count, 0);

    const paged = await send('GET', '/api/annuaire/suppliers?limit=1&page=2&sort=name&order=DESC');
    assert.equal(paged.status, 200);
    assert.equal(paged.body.total, 2);
    assert.equal(paged.body.page, 2);
    assert.equal(paged.body.data.length, 1);

    const list = await send('GET', '/api/annuaire/suppliers');
    const target = list.body.data.find((s) => s.name === 'Fournisseur Test');
    assert.ok(target);

    db.prepare(
      'INSERT INTO annuaire_contacts (supplier_id, last_name, first_name, is_primary) VALUES (?, ?, ?, 1)',
    ).run(target.id, 'Martin', 'Paul');

    const detail = await send('GET', `/api/annuaire/suppliers/${target.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, target.id);
    assert.equal(detail.body.contacts.length, 1);
    assert.equal(detail.body.contacts[0].last_name, 'Martin');
    assert.deepEqual(detail.body.orders, []);

    const missing = await send('GET', '/api/annuaire/suppliers/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Fournisseur non trouvé' });
  });

  it('modifie un fournisseur et refuse un identifiant inconnu ou invalide', async () => {
    const list = await send('GET', '/api/annuaire/suppliers?search=Fournisseur Test');
    const target = list.body.data[0];

    const invalidId = await send('PUT', '/api/annuaire/suppliers/abc', { name: 'X' });
    assert.equal(invalidId.status, 400);

    const missing = await send('PUT', '/api/annuaire/suppliers/999999', { name: 'Fantôme' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Fournisseur non trouvé' });

    const badSiret = await send('PUT', `/api/annuaire/suppliers/${target.id}`, {
      name: 'Fournisseur Test',
      siret: '999',
    });
    assert.equal(badSiret.status, 400);
    assert.deepEqual(badSiret.body, {
      success: false,
      error: 'Le SIRET doit contenir 14 chiffres',
    });

    const duplicate = await send('PUT', `/api/annuaire/suppliers/${target.id}`, {
      name: 'Fournisseur Test',
      code_libre: 'SUP-002',
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, { success: false, error: 'Ce code libre existe déjà' });

    const updated = await send('PUT', `/api/annuaire/suppliers/${target.id}`, {
      name: 'Fournisseur Modifié',
      code_libre: 'SUP-001',
      city: 'Grenoble',
      phone: '04 76 00 00 00',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Fournisseur Modifié');
    assert.equal(updated.body.city, 'Grenoble');
    assert.equal(updated.body.phone, '0476000000');
    assert.equal(updated.body.is_active, 1);
  });

  it('supprime un fournisseur sans lien, ou le désactive s’il a des contacts', async () => {
    const list = await send('GET', '/api/annuaire/suppliers');
    const withContact = list.body.data.find((s) => s.name === 'Fournisseur Modifié');
    const withoutContact = list.body.data.find((s) => s.name === 'Autre Fournisseur');
    assert.ok(withContact && withoutContact);

    const missing = await send('DELETE', '/api/annuaire/suppliers/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Fournisseur non trouvé' });

    const soft = await send('DELETE', `/api/annuaire/suppliers/${withContact.id}`);
    assert.equal(soft.status, 200);
    assert.deepEqual(soft.body, { success: true });
    const stillThere = db
      .prepare('SELECT is_active FROM suppliers WHERE id = ?')
      .get(withContact.id);
    assert.equal(stillThere.is_active, 0);

    const hard = await send('DELETE', `/api/annuaire/suppliers/${withoutContact.id}`);
    assert.equal(hard.status, 200);
    assert.deepEqual(hard.body, { success: true });
    const gone = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(withoutContact.id);
    assert.equal(gone, undefined);
  });
});
