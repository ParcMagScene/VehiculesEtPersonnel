#!/usr/bin/env node
/**
 * Tests — lecture `GET /api/catalog-imports` (historique des imports catalogue).
 *
 * La requête joignait `users` sur `u.username`, colonne absente du schéma
 * (id, email, name, …) : SQLite levait `no such column: u.username` et la route
 * répondait 500. Elle lit désormais `u.name`, qui alimente `imported_by_name`.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupSupplierCatalogRoutes } from '../../apps/api/supplierCatalogRoutes.js';

const USER = { id: 241, name: 'catalogue-lectures', isAdmin: false, permissions: {} };
const FILENAME = 'import-test-gardes.pdf';

let server;
let baseUrl;
let importId;

function authenticateToken(req, _res, next) {
  req.user = { ...USER };
  next();
}

function requireWriteAccess(_req, _res, next) {
  next();
}

async function send(path) {
  const res = await fetch(`${baseUrl}${path}`);
  const contentType = res.headers.get('content-type') || '';

  return {
    status: res.status,
    body: contentType.includes('application/json') ? await res.json().catch(() => null) : null,
  };
}

before(async () => {
  // `imported_by` référence users : le compte doit exister.
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(USER.id, 'lectures@catalogue-test.local', USER.name, 'not-a-real-hash', 0, '{}');

  const result = db
    .prepare(
      `INSERT INTO catalog_imports (supplier_id, filename, file_size, page_count, items_count, status, imported_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(null, FILENAME, 1024, 2, 42, 'done', USER.id);
  importId = result.lastInsertRowid;

  const app = express();
  app.use(express.json());
  setupSupplierCatalogRoutes(app, authenticateToken, requireWriteAccess);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (importId) db.prepare('DELETE FROM catalog_imports WHERE id = ?').run(importId);
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('catalog-imports — lecture de l’historique', () => {
  it('GET /api/catalog-imports répond 200 avec le nom de l’importateur', async () => {
    const { status, body } = await send('/api/catalog-imports');

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.ok(Array.isArray(body), 'tableau d’imports attendu');

    const entry = body.find((row) => row.id === importId);
    assert.ok(entry, 'l’import de test doit être listé');
    assert.equal(entry.filename, FILENAME);
    assert.equal(entry.imported_by, USER.id);
    assert.equal(entry.imported_by_name, USER.name);
  });

  it('GET /api/catalog-imports?supplier_id= applique le filtre sans erreur', async () => {
    const { status, body } = await send('/api/catalog-imports?supplier_id=999999');

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.ok(Array.isArray(body), 'tableau d’imports attendu');
    assert.equal(body.length, 0, 'aucun import ne doit correspondre à ce fournisseur');
  });
});
