#!/usr/bin/env node
/**
 * Tests — garde d'écriture de l'annuaire (requireAnnuaireWrite).
 *
 * Vérifie que les écritures clients/suppliers/prestataires/contacts ne sont
 * plus ouvertes à un compte en lecture seule, et que `can_manage_annuaire`
 * autorise l'écriture du module (y compris pour un compte lecture seule).
 */

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import express from 'express';

import { setupAnnuaireClientsRoutes } from '../../apps/api/annuaireRoutes.js';
import db from '../../apps/api/database.js';

const USERS = {
  admin: { id: 1, name: 'admin', isAdmin: true, permissions: {} },
  standard: { id: 2, name: 'standard', isAdmin: false, permissions: {} },
  readOnly: { id: 3, name: 'lecture', isAdmin: false, permissions: { read_only: true } },
  annuaire: {
    id: 4,
    name: 'annuaire',
    isAdmin: false,
    permissions: { read_only: true, can_manage_annuaire: true },
  },
};

function authenticateAs(key) {
  const user = USERS[key];
  return (req, _res, next) => {
    req.user = { ...user };
    next();
  };
}

function requireAdmin(_req, _res, next) {
  next();
}

async function send(key, method, path, body) {
  const app = express();
  app.use(express.json());
  setupAnnuaireClientsRoutes(app, authenticateAs(key), requireAdmin);
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

before(async () => {
  // `created_by` référence users : les comptes de test doivent exister.
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  // Un client existant pour tester l'écriture de mise à jour.
  await send('admin', 'POST', '/api/annuaire/clients', { name: 'Client verrou test' });
});

describe('annuaire — écriture réservée', () => {
  it('refuse la création à un compte lecture seule', async () => {
    const { status, body } = await send('readOnly', 'POST', '/api/annuaire/clients', {
      name: 'Refusé SARL',
    });

    assert.equal(status, 403);
    assert.match(body?.error || '', /lecture seule|annuaire/i);
  });

  it('refuse la mise à jour à un compte lecture seule', async () => {
    const created = await send('standard', 'POST', '/api/annuaire/clients', { name: 'À modifier' });
    assert.ok([200, 201].includes(created.status), `création inattendue: ${created.status}`);
    const id = created.body?.id ?? created.body?.success?.id;

    const { status } = await send('readOnly', 'PUT', `/api/annuaire/clients/${id}`, {
      name: 'Modifié',
    });

    assert.equal(status, 403);
  });

  it('autorise un compte standard non lecture seule', async () => {
    const { status } = await send('standard', 'POST', '/api/annuaire/clients', {
      name: 'Standard SARL',
    });

    assert.ok([200, 201].includes(status), `statut inattendu: ${status}`);
  });

  it('autorise un compte lecture seule portant can_manage_annuaire', async () => {
    const { status } = await send('annuaire', 'POST', '/api/annuaire/clients', {
      name: 'Annuaire SARL',
    });

    assert.ok([200, 201].includes(status), `statut inattendu: ${status}`);
  });

  it('autorise un administrateur', async () => {
    const { status } = await send('admin', 'POST', '/api/annuaire/clients', { name: 'Admin SARL' });

    assert.ok([200, 201].includes(status), `statut inattendu: ${status}`);
  });
});
