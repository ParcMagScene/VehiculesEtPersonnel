#!/usr/bin/env node
/**
 * Tests — lectures `/api/affaires/:id/history` et `/api/affaires/dashboard`.
 *
 * Les deux requêtes joignaient `users` sur `u.username`, colonne inexistante
 * dans le schéma `users` (id, email, name, …) : SQLite levait
 * `no such column: u.username` et les deux endpoints répondaient 500. Elles
 * lisent désormais `u.name`, et `changed_by_name` porte le nom de l'auteur de
 * la transition.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupAffairesRoutes } from '../../apps/api/affairesRoutes.js';
import db from '../../apps/api/database.js';

const USER = { id: 231, name: 'affaires-lectures', isAdmin: false, permissions: {} };
const NUMERO_AFFAIRE = 'AF-READ-1';

let server;
let baseUrl;
let affaireId;

function authenticateToken(req, _res, next) {
  req.user = { ...USER };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function send(method, path, body) {
  const headers = {};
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
  // `created_by` / `changed_by` référencent users : le compte doit exister.
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(USER.id, 'lectures@affaires-test.local', USER.name, 'not-a-real-hash', 0, '{}');

  const app = express();
  app.use(express.json());
  setupAffairesRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const created = await send('POST', '/api/affaires', {
    numero_affaire: NUMERO_AFFAIRE,
    nom: 'Affaire lectures',
    type: 'Prestation',
  });
  assert.equal(created.status, 201, `création inattendue: ${created.status}`);
  affaireId = created.body.id;

  db.prepare(
    'INSERT INTO affaire_status_history (affaire_id, from_status, to_status, changed_by, notes) VALUES (?, ?, ?, ?, ?)',
  ).run(affaireId, 'brouillon', 'planifiee', USER.id, 'test lectures');
});

after(async () => {
  db.prepare('DELETE FROM affaire_status_history WHERE affaire_id = ?').run(affaireId);
  db.prepare('DELETE FROM planning_affaire_status WHERE numero_affaire = ?').run(NUMERO_AFFAIRE);
  db.prepare("DELETE FROM task_assignments WHERE affaire_num LIKE 'AF-READ-%'").run();
  db.prepare("DELETE FROM affaires WHERE numero_affaire LIKE 'AF-READ-%'").run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('affaires — lectures de l’historique et du tableau de bord', () => {
  it('GET /api/affaires/:id/history répond 200 avec le nom de l’auteur', async () => {
    const { status, body } = await send('GET', `/api/affaires/${affaireId}/history`);

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.ok(Array.isArray(body), 'tableau d’historique attendu');
    assert.equal(body.length, 1);
    assert.equal(body[0].to_status, 'planifiee');
    assert.equal(body[0].changed_by_name, USER.name);
  });

  it('GET /api/affaires/dashboard répond 200 avec les transitions récentes', async () => {
    const { status, body } = await send('GET', '/api/affaires/dashboard');

    assert.equal(status, 200, `statut inattendu: ${status}`);
    assert.equal(typeof body?.total, 'number');
    assert.ok(Array.isArray(body?.recentTransitions), 'recentTransitions attendu');

    const transition = body.recentTransitions.find((t) => t.affaire_id === affaireId);
    assert.ok(transition, 'la transition de test doit apparaître dans le tableau de bord');
    assert.equal(transition.numero_affaire, NUMERO_AFFAIRE);
    assert.equal(transition.changed_by_name, USER.name);
  });
});
