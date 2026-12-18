#!/usr/bin/env node
/**
 * Tests API — tables de référence de l'annuaire (lookups).
 *
 * Couvre les contrats HTTP extraits de annuaireRoutes.js :
 * - GET /api/annuaire/ref/all ;
 * - GET/POST/PUT/DELETE /api/annuaire/ref/:slug.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { annuaireRefCache } = await import('../../apps/api/cache.js');
const { setupAnnuaireLookupsRoutes } = await import('../../apps/api/annuaireLookupsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'lookups-test', isAdmin: true, permissions: {} };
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
  annuaireRefCache.clear();
  const app = express();
  app.use(express.json());
  setupAnnuaireLookupsRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('annuaire — tables de référence', () => {
  it('renvoie toutes les tables actives avec des clés sans tiret', async () => {
    const res = await send('GET', '/api/annuaire/ref/all');
    assert.equal(res.status, 200);
    for (const key of [
      'legal_structures',
      'service_types',
      'activity_sectors',
      'contact_categories',
    ]) {
      assert.ok(Array.isArray(res.body[key]), `clé manquante: ${key}`);
      assert.ok(res.body[key].every((row) => row.is_active === 1));
    }
    assert.ok(res.body.legal_structures.some((row) => row.code === 'SARL'));
  });

  it('liste une table de référence, avec filtre active_only', async () => {
    const all = await send('GET', '/api/annuaire/ref/legal-structures');
    assert.equal(all.status, 200);
    assert.ok(all.body.some((row) => row.code === 'SARL'));

    const active = await send('GET', '/api/annuaire/ref/legal-structures?active_only=1');
    assert.equal(active.status, 200);
    assert.ok(active.body.every((row) => row.is_active === 1));
  });

  it('crée une entrée, refuse code/nom manquants et code en double', async () => {
    const invalid = await send('POST', '/api/annuaire/ref/legal-structures', { code: 'TEST' });
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, { success: false, error: 'Code et nom requis' });

    const created = await send('POST', '/api/annuaire/ref/legal-structures', {
      code: 'TEST-LS',
      name: 'Structure Test',
      sort_order: 5,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.code, 'TEST-LS');
    assert.equal(created.body.name, 'Structure Test');
    assert.equal(created.body.sort_order, 5);
    assert.equal(created.body.is_active, 1);

    const duplicate = await send('POST', '/api/annuaire/ref/legal-structures', {
      code: 'TEST-LS',
      name: 'Doublon',
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.body, { success: false, error: 'Ce code existe déjà' });

    // GET ref/all était en cache : la création doit l'avoir invalidé.
    const all = await send('GET', '/api/annuaire/ref/all');
    assert.ok(all.body.legal_structures.some((row) => row.code === 'TEST-LS'));
  });

  it('modifie une entrée et met à jour le cache de ref/all', async () => {
    const list = await send('GET', '/api/annuaire/ref/legal-structures');
    const target = list.body.find((row) => row.code === 'TEST-LS');
    assert.ok(target);

    const updated = await send('PUT', `/api/annuaire/ref/legal-structures/${target.id}`, {
      code: 'TEST-LS',
      name: 'Structure Modifiée',
      sort_order: 9,
      is_active: 0,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Structure Modifiée');
    assert.equal(updated.body.sort_order, 9);
    assert.equal(updated.body.is_active, 0);

    const all = await send('GET', '/api/annuaire/ref/all');
    assert.ok(!all.body.legal_structures.some((row) => row.code === 'TEST-LS'));

    const active = await send('GET', '/api/annuaire/ref/legal-structures?active_only=1');
    assert.ok(!active.body.some((row) => row.code === 'TEST-LS'));

    const full = await send('GET', '/api/annuaire/ref/legal-structures');
    const row = full.body.find((r) => r.code === 'TEST-LS');
    assert.ok(row);
    assert.equal(row.is_active, 0);
  });

  it('supprime une entrée et l’invalide dans ref/all', async () => {
    const list = await send('GET', '/api/annuaire/ref/legal-structures');
    const target = list.body.find((row) => row.code === 'TEST-LS');
    assert.ok(target);

    const removed = await send('DELETE', `/api/annuaire/ref/legal-structures/${target.id}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const full = await send('GET', '/api/annuaire/ref/legal-structures');
    assert.ok(!full.body.some((row) => row.code === 'TEST-LS'));

    const all = await send('GET', '/api/annuaire/ref/all');
    assert.ok(!all.body.legal_structures.some((row) => row.code === 'TEST-LS'));
  });
});
