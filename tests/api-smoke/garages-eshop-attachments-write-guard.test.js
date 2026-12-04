#!/usr/bin/env node
/**
 * Tests — gardes d'écriture garages, e-shop et pièces jointes.
 *
 * `garagesRoutes.js` : création et mise à jour d'un garage.
 * `eshopRoutes.js` : produits externes (création, mise à jour) et fournisseurs de
 * produit (création, mise à jour, suppression).
 * `attachmentsRoutes.js` : création de dossier, upload de BL, upload de pièce jointe.
 *
 * Restent ouverts volontairement :
 * - `POST /api/external-products/quote-pdf` (production d'un PDF, aucune écriture) ;
 * - les générations d'étiquettes (`/api/labels/generate*`, `/lightburn/*`), qui ne
 *   font que lire l'équipement et produire un PDF ou un SVG ;
 * - `POST /api/brands/resolve` (normalisation de libellé) ;
 * - `POST /api/brands/:id/aliases`, déjà derrière `requireWriteAccess`.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupAttachmentsRoutes } from '../../apps/api/attachmentsRoutes.js';
import db from '../../apps/api/database.js';
import { setupEshopRoutes } from '../../apps/api/eshopRoutes.js';
import { setupGaragesRoutes } from '../../apps/api/garagesRoutes.js';

const USERS = {
  admin: { id: 341, name: 'eshop-admin', isAdmin: true, permissions: {} },
  standard: { id: 342, name: 'eshop-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 343, name: 'eshop-lecture', isAdmin: false, permissions: { read_only: true } },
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
      `${key}@eshop-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupGaragesRoutes(app, authenticateToken, passThrough);
  setupEshopRoutes(app, authenticateToken, passThrough);
  setupAttachmentsRoutes(app, authenticateToken, passThrough);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('garages, e-shop, pièces jointes — écritures refusées en lecture seule', () => {
  const refused = [
    ['POST', '/api/garages', { name: 'Garage garde' }],
    ['PUT', '/api/garages/1', { name: 'Garage garde' }],
    ['POST', '/api/external-products', { name: 'Produit garde' }],
    ['PUT', '/api/external-products/1', { name: 'Produit garde' }],
    ['POST', '/api/external-product-suppliers', { product_id: 1, supplier_id: 1 }],
    ['PUT', '/api/external-product-suppliers/1', { price: 10 }],
    ['DELETE', '/api/external-product-suppliers/1', undefined],
    ['POST', '/api/create-folder', { path: 'garde-test' }],
    ['POST', '/api/upload-bl', {}],
    ['POST', '/api/upload-attachment', {}],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('garages, e-shop, pièces jointes — écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/garages', {}],
    ['PUT', '/api/garages/1', {}],
    ['POST', '/api/external-products', {}],
    ['PUT', '/api/external-products/1', {}],
    ['POST', '/api/external-product-suppliers', {}],
    ['PUT', '/api/external-product-suppliers/1', {}],
    ['DELETE', '/api/external-product-suppliers/1', undefined],
    ['POST', '/api/create-folder', {}],
    ['POST', '/api/upload-bl', {}],
    ['POST', '/api/upload-attachment', {}],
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

describe('e-shop — le devis PDF reste ouvert', () => {
  it('autorise POST /api/external-products/quote-pdf en lecture seule', async () => {
    const { status, body } = await send('readOnly', 'POST', '/api/external-products/quote-pdf', {
      title: 'Devis test',
      items: [],
    });

    assert.notEqual(status, 403, 'produire un PDF n’est pas une écriture');
    assert.doesNotMatch(String(body?.error || ''), /lecture seule/i);
  });
});
