#!/usr/bin/env node
/**
 * Tests API — sous-modules affaires extraits de affairesRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - operations : GET /api/affaires/:id/operations ;
 * - links : GET /api/affaires/:id/links ;
 * - workflow : PATCH /api/affaires/:id/status (validation).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupAffaireLinksRoutes } = await import('../../apps/api/affaireLinksRoutes.js');
const { setupAffaireOperationsRoutes } = await import('../../apps/api/affaireOperationsRoutes.js');
const { setupAffaireWorkflowRoutes } = await import('../../apps/api/affaireWorkflowRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'affaires-test@local', 'affaires-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'affaires-test', isAdmin: true, permissions: {} };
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
  const app = express();
  app.use(express.json());
  setupAffaireOperationsRoutes(app, authenticateToken);
  setupAffaireLinksRoutes(app, authenticateToken);
  setupAffaireWorkflowRoutes(app, authenticateToken);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('affaires — sous-modules', () => {
  it('renvoie les opérations d’une affaire sans opération', async () => {
    const operations = await send('GET', '/api/affaires/999999/operations');
    assert.equal(operations.status, 200);
    assert.deepEqual(operations.body, []);

    const invalid = await send('GET', '/api/affaires/abc/operations');
    assert.equal(invalid.status, 400);
  });

  it('renvoie les liaisons d’une affaire sans lien', async () => {
    const links = await send('GET', '/api/affaires/999999/links');
    assert.equal(links.status, 200);
    assert.ok(links.body);
  });

  it('exige un statut cible pour le workflow', async () => {
    const missing = await send('PATCH', '/api/affaires/999999/status', {});
    assert.equal(missing.status, 400);
    assert.deepEqual(missing.body, { success: false, error: 'Statut cible requis' });
  });
});
