#!/usr/bin/env node
/**
 * Tests — création d'utilisateur et permissions granulaires.
 *
 * L'écran Utilisateurs envoie des clés camelCase (`canManageAnnuaire`) alors
 * que l'API stocke du snake_case : ce test vérifie que la conversion et la
 * liste blanche fonctionnent, et qu'un compte lecture seule ne reçoit pas de
 * permission supplémentaire.
 */

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import express from 'express';

import { setupAdminRoutes } from '../../apps/api/adminRoutes.js';
import { requireNotReadOnly } from '../../apps/api/middleware/authorize.js';
import db from '../../apps/api/database.js';

const JWT = 'Bearer admin-token';

function authenticateToken(req, res, next) {
  if (req.headers.authorization === JWT) {
    req.user = { id: 1, name: 'admin', isAdmin: true, permissions: {} };
    return next();
  }
  return res.status(401).json({ error: 'Token manquant' });
}

function requireAdmin(_req, _res, next) {
  next();
}

async function createUser(body) {
  const app = express();
  app.use(express.json());
  setupAdminRoutes(app, authenticateToken, requireAdmin, {
    JWT_SECRET: 'test-secret-test-secret-test-secret',
    JWT_EXPIRY_DAYS: 7,
  });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: JWT },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const permsOf = (email) => {
  const row = db.prepare('SELECT permissions FROM users WHERE email = ?').get(email);
  return row ? JSON.parse(row.permissions) : null;
};

before(() => {
  db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (1, ?, ?, ?, 1, ?)',
  ).run('admin@test.local', 'Admin test', 'not-a-real-hash', '{}');
});

describe('création d’utilisateur — permissions', () => {
  it('convertit canManageAnnuaire en can_manage_annuaire', async () => {
    const { status } = await createUser({
      email: 'annuaire@test.local',
      name: 'Gestion annuaire',
      password: 'MotDePasse123',
      permissions: { canManageAnnuaire: true },
    });

    assert.equal(status, 201);
    assert.deepEqual(permsOf('annuaire@test.local'), { can_manage_annuaire: true });
  });

  it('accepte la clé snake_case envoyée directement par l’API', async () => {
    const { status } = await createUser({
      email: 'annuaire-snake@test.local',
      name: 'Gestion annuaire snake',
      password: 'MotDePasse123',
      permissions: { can_manage_annuaire: true },
    });

    assert.equal(status, 201);
    assert.deepEqual(permsOf('annuaire-snake@test.local'), { can_manage_annuaire: true });
  });

  it('ignore les permissions granulaires d’un compte lecture seule', async () => {
    const { status } = await createUser({
      email: 'lecture@test.local',
      name: 'Lecture seule',
      password: 'MotDePasse123',
      readOnly: true,
      permissions: { canManageAnnuaire: true },
    });

    assert.equal(status, 201);
    assert.deepEqual(permsOf('lecture@test.local'), { read_only: true });
  });

  it('refuse une permission hors liste blanche', async () => {
    const { status } = await createUser({
      email: 'inconnue@test.local',
      name: 'Permission inconnue',
      password: 'MotDePasse123',
      permissions: { can_manage_affaires: true },
    });

    assert.equal(status, 201);
    assert.deepEqual(permsOf('inconnue@test.local'), {});
  });

});

describe('permissions — can_manage_video retirée', () => {
  it('ignore la clé can_manage_video lue en base et garde les clés valides', () => {
    db.prepare(
      'INSERT OR REPLACE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, 0, ?)',
    ).run(
      401,
      'video-perm@test.local',
      'Permission vidéo',
      'not-a-real-hash',
      JSON.stringify({ can_manage_video: true, canManageVideo: true, can_manage_catalog: true }),
    );

    const req = { user: { id: 401 } };
    const res = { status: () => ({ json: () => {} }) };
    let nextCalled = false;

    requireNotReadOnly(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true, 'le compte de test ne doit pas être refusé');
    assert.deepEqual(req.user.permissions, { can_manage_catalog: true });
  });
});
