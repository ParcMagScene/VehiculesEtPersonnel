#!/usr/bin/env node
/**
 * Tests API — catégories du parc matériel.
 *
 * Couvre les contrats HTTP extraits de equipmentRoutes.js :
 * - GET/POST/PUT/DELETE /api/equipment-categories ;
 * - GET /api/equipment-categories/tree.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { equipmentTreeCache } = await import('../../apps/api/cache.js');
const { default: db } = await import('../../apps/api/database.js');
const { setupEquipmentCategoriesRoutes } =
  await import('../../apps/api/equipmentCategoriesRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'categories-test', isAdmin: true, permissions: {} };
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
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

before(async () => {
  db.prepare('DELETE FROM equipment_categories').run();
  equipmentTreeCache.clear();
  const app = express();
  app.use(express.json());
  setupEquipmentCategoriesRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('equipment — catégories', () => {
  it('liste les catégories et l’arbre vide avec cache HTTP', async () => {
    const list = await send('GET', '/api/equipment-categories');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, []);
    assert.equal(list.headers.get('cache-control'), 'private, max-age=3600, must-revalidate');

    const tree = await send('GET', '/api/equipment-categories/tree');
    assert.equal(tree.status, 200);
    assert.deepEqual(tree.body, []);
    assert.equal(tree.headers.get('cache-control'), 'private, max-age=3600, must-revalidate');
  });

  it('crée des catégories et construit l’arbre famille → sous-famille → catégorie', async () => {
    const invalid = await send('POST', '/api/equipment-categories', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, { success: false, error: 'Nom requis' });

    const family = await send('POST', '/api/equipment-categories', {
      name: 'Famille Test',
      icon: '🏗️',
      level: 'family',
    });
    assert.equal(family.status, 201);
    assert.equal(family.body.name, 'Famille Test');

    const subfamily = await send('POST', '/api/equipment-categories', {
      name: 'Sous-famille Test',
      parent_id: family.body.id,
      level: 'subfamily',
    });
    assert.equal(subfamily.status, 201);

    const category = await send('POST', '/api/equipment-categories', {
      name: 'Catégorie Test',
      parent_id: subfamily.body.id,
      level: 'category',
    });
    assert.equal(category.status, 201);

    const tree = await send('GET', '/api/equipment-categories/tree');
    assert.equal(tree.status, 200);
    assert.equal(tree.body.length, 1);
    assert.equal(tree.body[0].name, 'Famille Test');
    assert.equal(tree.body[0].children.length, 1);
    assert.equal(tree.body[0].children[0].name, 'Sous-famille Test');
    assert.equal(tree.body[0].children[0].children.length, 1);
    assert.equal(tree.body[0].children[0].children[0].name, 'Catégorie Test');
  });

  it('modifie une catégorie et refuse un identifiant inconnu', async () => {
    const missing = await send('PUT', '/api/equipment-categories/999999', {
      name: 'Fantôme',
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Catégorie non trouvée' });

    const list = await send('GET', '/api/equipment-categories');
    const target = list.body.find((c) => c.name === 'Catégorie Test');
    assert.ok(target);

    const updated = await send('PUT', `/api/equipment-categories/${target.id}`, {
      name: 'Catégorie Modifiée',
      icon: '🔧',
      color: '#123456',
      level: 'category',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.success, true);
    assert.equal(updated.body.name, 'Catégorie Modifiée');
    assert.equal(updated.body.icon, '🔧');
    assert.equal(updated.body.color, '#123456');
  });

  it('refuse de supprimer une catégorie utilisée, puis la supprime une fois libre', async () => {
    const list = await send('GET', '/api/equipment-categories');
    const target = list.body.find((c) => c.name === 'Catégorie Modifiée');
    assert.ok(target);

    const equipment = db
      .prepare('INSERT INTO equipment (name, category_id) VALUES (?, ?)')
      .run('Équipement test', target.id);

    const blocked = await send('DELETE', `/api/equipment-categories/${target.id}`);
    assert.equal(blocked.status, 400);
    assert.deepEqual(blocked.body, {
      success: false,
      error: '1 équipement(s) utilisent cette catégorie',
    });

    db.prepare('DELETE FROM equipment WHERE id = ?').run(equipment.lastInsertRowid);

    const removed = await send('DELETE', `/api/equipment-categories/${target.id}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const ghost = await send('DELETE', '/api/equipment-categories/999999');
    assert.equal(ghost.status, 404);
    assert.deepEqual(ghost.body, { success: false, error: 'Catégorie non trouvée' });

    const after = await send('GET', '/api/equipment-categories');
    assert.ok(!after.body.some((c) => c.id === target.id));
  });
});
