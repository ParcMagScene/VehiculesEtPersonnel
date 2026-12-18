#!/usr/bin/env node
/**
 * Tests API — import CSV et statistiques de l'annuaire.
 *
 * Couvre les contrats HTTP extraits de annuaireRoutes.js :
 * - POST /api/annuaire/import/clients-csv et /suppliers-csv ;
 * - POST /api/annuaire/import/contacts-csv (preview et import) ;
 * - GET /api/annuaire/stats.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAnnuaireImportRoutes } = await import('../../apps/api/annuaireImportRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'import-test', isAdmin: true, permissions: {} };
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
  db.prepare('DELETE FROM annuaire_contacts').run();
  db.prepare('DELETE FROM clients').run();
  db.prepare('DELETE FROM suppliers').run();

  const app = express();
  app.use(express.json());
  setupAnnuaireImportRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('annuaire — import CSV et stats', () => {
  it('renvoie 404 si le fichier CSV clients ou fournisseurs est absent', async () => {
    for (const path of ['/api/annuaire/import/clients-csv', '/api/annuaire/import/suppliers-csv']) {
      const res = await send('POST', path);
      if (res.status === 404) {
        assert.deepEqual(res.body, { success: false, error: 'Fichier CSV introuvable' });
      } else {
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
      }
    }
  });

  it('refuse un import contacts sans données', async () => {
    const missing = await send('POST', '/api/annuaire/import/contacts-csv', {});
    assert.equal(missing.status, 400);

    const empty = await send('POST', '/api/annuaire/import/contacts-csv', { data: [] });
    assert.equal(empty.status, 400);
  });

  it('prévisualise des contacts sans écrire en base', async () => {
    const res = await send('POST', '/api/annuaire/import/contacts-csv', {
      mode: 'preview',
      data: [
        { name: 'DUPONT Jean', phone: '6 12 34 56 78', mobile: '06 98 76 54 32' },
        { nom_prenom: 'Aline', email: 'ALICE@Example.com' },
        { name: 'wagogne sarah' },
      ],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.totalRows, 3);
    assert.equal(res.body.preview.length, 3);
    assert.deepEqual(res.body.preview[0], {
      code_libre: '',
      last_name: 'DUPONT',
      first_name: 'Jean',
      phone: '0612345678',
      phone2: '0698765432',
      email: null,
    });
    assert.equal(res.body.preview[1].last_name, 'ALINE');
    assert.equal(res.body.preview[1].first_name, '');
    assert.equal(res.body.preview[1].email, 'alice@example.com');
    assert.equal(res.body.preview[2].last_name, 'WAGOGNE');
    assert.equal(res.body.preview[2].first_name, 'sarah');

    const count = db.prepare('SELECT COUNT(*) as c FROM annuaire_contacts').get();
    assert.equal(count.c, 0);
  });

  it('importe des contacts, rattache au client et compte les mises à jour', async () => {
    db.prepare("INSERT INTO clients (code_libre, name) VALUES ('C-IMP', 'Client Import')").run();

    const first = await send('POST', '/api/annuaire/import/contacts-csv', {
      mode: 'import',
      data: [
        { codeFree: 'C-IMP', name: 'MARTIN Paul', phone: '6 12 34 56 78', email: 'PAUL@X.fr' },
        { name: '' },
        { name: 'Sans Code' },
      ],
    });
    assert.equal(first.status, 200);
    assert.equal(first.body.success, true);
    assert.equal(first.body.imported, 1);
    assert.equal(first.body.updated, 0);
    assert.equal(first.body.skipped, 1);
    assert.equal(first.body.errors, 1);
    assert.equal(first.body.total, 3);

    const linked = db
      .prepare(
        "SELECT last_name, first_name, phone, email, client_id FROM annuaire_contacts WHERE code_libre = 'C-IMP'",
      )
      .get();
    assert.equal(linked.last_name, 'MARTIN');
    assert.equal(linked.first_name, 'Paul');
    assert.equal(linked.phone, '0612345678');
    assert.equal(linked.email, 'paul@x.fr');
    const client = db.prepare("SELECT id FROM clients WHERE code_libre = 'C-IMP'").get();
    assert.equal(linked.client_id, client.id);

    const second = await send('POST', '/api/annuaire/import/contacts-csv', {
      mode: 'import',
      data: [{ codeFree: 'C-IMP', name: 'MARTIN Paul', mobile: '0698765432' }],
    });
    assert.equal(second.status, 200);
    assert.equal(second.body.updated, 1);
    assert.equal(second.body.imported, 0);

    const updated = db
      .prepare("SELECT phone2, phone FROM annuaire_contacts WHERE code_libre = 'C-IMP'")
      .get();
    assert.equal(updated.phone2, '0698765432');
    assert.equal(updated.phone, '0612345678');
  });

  it('renvoie les statistiques globales', async () => {
    db.prepare("INSERT INTO suppliers (name, is_active) VALUES ('Fournisseur Stats', 0)").run();

    const res = await send('GET', '/api/annuaire/stats');
    assert.equal(res.status, 200);
    assert.equal(res.body.clients.total, 1);
    assert.equal(res.body.clients.active, 1);
    assert.equal(res.body.suppliers.total, 1);
    assert.equal(res.body.suppliers.active, 0);
    assert.ok(typeof res.body.prestataires.total === 'number');
    assert.equal(res.body.contacts.total, 1);
    assert.ok(typeof res.body.locations.total === 'number');
  });
});
