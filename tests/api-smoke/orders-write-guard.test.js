#!/usr/bin/env node
/**
 * Tests — gardes d'écriture du domaine commandes (`requireNotReadOnly`).
 *
 * Commandes, devis (dont conversion et génération depuis affaire/BL), fournisseurs
 * et demandes de matériel étaient modifiables par tout compte authentifié. Les 13
 * écritures sont désormais refusées aux comptes en lecture seule, sans changement
 * pour les autres profils ; les suppressions et validations restent `requireAdmin`.
 * Les lectures commandes, devis et fournisseurs exigent le droit catalogue
 * (`can_manage_catalog`) ou le rôle admin.
 *
 * Restent ouverts volontairement les deux marquages de lecture des alertes de
 * complétion (`PUT /api/completion-alerts/:id/read`, `mark-all-read`) : ils ne
 * touchent que l'état « lu » des alertes du compte courant.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupMaterialRequestsRoutes } from '../../apps/api/orders/materialRequestsRoutes.js';
import { setupOrdersRoutes } from '../../apps/api/orders/ordersCoreRoutes.js';
import { setupQuotesRoutes } from '../../apps/api/orders/quotesRoutes.js';
import { setupSupplierDocumentsRoutes } from '../../apps/api/orders/supplierDocumentsRoutes.js';
import { setupSuppliersRoutes } from '../../apps/api/orders/suppliersRoutes.js';

const USERS = {
  admin: { id: 311, name: 'commandes-admin', isAdmin: true, permissions: {} },
  standard: { id: 312, name: 'commandes-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 313,
    name: 'commandes-lecture',
    isAdmin: false,
    permissions: { read_only: true },
  },
  catalog: {
    id: 314,
    name: 'commandes-catalogue',
    isAdmin: false,
    permissions: { can_manage_catalog: true },
  },
};

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'standard';
  req.user = { ...USERS[key] };
  next();
}

function passThrough(_req, _res, next) {
  next();
}

async function send(key, method, path, body) {
  const headers = { 'x-test-user': key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = res.headers.get('content-type') || '';

  return {
    status: res.status,
    body: contentType.includes('application/json') ? await res.json().catch(() => null) : null,
  };
}

before(async () => {
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@commandes-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupOrdersRoutes(app, authenticateToken, passThrough);
  setupQuotesRoutes(app, authenticateToken, passThrough);
  setupSuppliersRoutes(app, authenticateToken, passThrough);
  setupMaterialRequestsRoutes(app, authenticateToken, passThrough);
  setupSupplierDocumentsRoutes(app, authenticateToken, passThrough);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('commandes — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/orders', { name: 'Commande garde' }],
    ['PUT', '/api/orders/1', { name: 'Commande garde' }],
    ['POST', '/api/orders/1/add-items', { items: [] }],
    ['POST', '/api/orders/prepare-from-affaire', { affaire_id: 1 }],
    ['POST', '/api/orders/generate-from-bl', { bl_import_id: 'bl-1' }],
    ['POST', '/api/quotes', { client_name: 'Client' }],
    ['PUT', '/api/quotes/1', { client_name: 'Client' }],
    ['POST', '/api/quotes/1/convert', {}],
    ['POST', '/api/suppliers', { name: 'Fournisseur garde' }],
    ['PUT', '/api/suppliers/1', { name: 'Fournisseur garde' }],
    ['POST', '/api/material-requests', { article: 'Article' }],
    ['PUT', '/api/material-requests/1', { article: 'Article' }],
    ['DELETE', '/api/material-requests/1', undefined],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('commandes — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/orders', {}],
    ['PUT', '/api/orders/1', {}],
    ['POST', '/api/orders/1/add-items', {}],
    ['POST', '/api/orders/prepare-from-affaire', {}],
    ['POST', '/api/orders/generate-from-bl', {}],
    ['POST', '/api/quotes', {}],
    ['PUT', '/api/quotes/1', {}],
    ['POST', '/api/quotes/1/convert', {}],
    ['POST', '/api/suppliers', {}],
    ['PUT', '/api/suppliers/1', {}],
    ['POST', '/api/material-requests', {}],
    ['PUT', '/api/material-requests/1', {}],
    ['DELETE', '/api/material-requests/1', undefined],
  ];

  for (const [method, path, body] of allowed) {
    it(`laisse passer un compte standard sur ${method} ${path}`, async () => {
      const { status, body: payload } = await send('standard', method, path, body);

      assert.notEqual(status, 401, 'le compte de test doit être authentifié');
      assert.doesNotMatch(
        String(payload?.error || ''),
        /lecture seule/i,
        `la garde d’écriture ne doit pas refuser un compte standard (statut ${status})`,
      );
    });
  }
});

describe('commandes — lectures réservées au droit catalogue, marquages personnels ouverts', () => {
  it('refuse les lectures sans droit catalogue', async () => {
    for (const path of ['/api/orders', '/api/quotes', '/api/suppliers']) {
      for (const key of ['standard', 'readOnly']) {
        const { status } = await send(key, 'GET', path);
        assert.equal(status, 403, `${key} GET ${path}: statut inattendu ${status}`);
      }
    }
  });

  it('autorise les lectures au droit catalogue et aux admins', async () => {
    for (const path of ['/api/orders', '/api/quotes', '/api/suppliers']) {
      for (const key of ['catalog', 'admin']) {
        const { status } = await send(key, 'GET', path);
        assert.equal(status, 200, `${key} GET ${path}: statut inattendu ${status}`);
      }
    }
  });

  it('autorise le marquage lu d’une alerte de complétion', async () => {
    const { status, body } = await send('readOnly', 'PUT', '/api/completion-alerts/1/read');

    assert.notEqual(status, 403, 'marquer une alerte comme lue n’est pas une écriture métier');
    assert.equal(body?.success, true, `statut inattendu: ${status}`);
  });

  it('autorise le marquage tout-lu des alertes de complétion', async () => {
    const { status, body } = await send('readOnly', 'PUT', '/api/completion-alerts/mark-all-read');

    assert.notEqual(status, 403, 'marquer ses alertes comme lues n’est pas une écriture métier');
    assert.equal(body?.success, true, `statut inattendu: ${status}`);
  });
});
