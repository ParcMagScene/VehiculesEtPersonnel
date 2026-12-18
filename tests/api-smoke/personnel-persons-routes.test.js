#!/usr/bin/env node
/**
 * Tests API — routes personnes du module personnel.
 *
 * Couvre les contrats HTTP extraits de personnelRoutes.js :
 * - GET/POST/PUT/DELETE /api/persons ;
 * - POST /api/persons/import-csv et /api/persons/bulk-delete ;
 * - masquage des champs sensibles pour les non-admins.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupPersonsRoutes } = await import('../../apps/api/personnelPersonsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

const USERS = {
  admin: { id: 777, name: 'persons-admin', role: 'admin', isAdmin: true, permissions: {} },
  user: { id: 778, name: 'persons-user', role: 'user', isAdmin: false, permissions: {} },
  readOnly: {
    id: 779,
    name: 'persons-readonly',
    role: 'user',
    isAdmin: false,
    permissions: { read_only: true },
  },
};

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'admin';
  req.user = { ...USERS[key] };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

let server;
let baseUrl;
const ids = {};

async function send(key, method, path, body) {
  const headers = { 'x-test-user': key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function startServer() {
  const app = express();
  app.use(express.json());
  setupPersonsRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  return app.listen(0, '127.0.0.1');
}

before(async () => {
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@persons.test`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }
  // La base de test en mémoire n'a pas les colonnes ajoutées en production.
  const personCols = db.pragma('table_info(persons)').map((c) => c.name);
  const extraCols = [
    ['address', 'TEXT'],
    ['country', 'TEXT'],
    ['phone_personal', 'TEXT'],
    ['personal_email', 'TEXT'],
    ['birth_date', 'TEXT'],
    ['emergency_contact_name', 'TEXT'],
    ['emergency_contact_phone', 'TEXT'],
    ['emergency_contact_relation', 'TEXT'],
    ['linkedin_url', 'TEXT'],
    ['social_security_number', 'TEXT'],
    ['iban', 'TEXT'],
    ['hr_notes', 'TEXT'],
    ['show_in_planning', 'INTEGER NOT NULL DEFAULT 1'],
  ];
  for (const [name, type] of extraCols) {
    if (!personCols.includes(name)) db.exec(`ALTER TABLE persons ADD COLUMN ${name} ${type}`);
  }

  db.prepare('DELETE FROM person_skills').run();
  db.prepare('DELETE FROM persons').run();
  db.prepare('DELETE FROM skills').run();
  ids.skill = Number(
    db.prepare("INSERT INTO skills (name, category) VALUES ('Soudure', 'technique')").run()
      .lastInsertRowid,
  );

  server = startServer();
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('personnel — personnes', () => {
  it('liste vide puis crée une personne admin avec compétences et champs sensibles', async () => {
    const empty = await send('admin', 'GET', '/api/persons');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);

    const invalid = await send('admin', 'POST', '/api/persons', { first_name: 'Jean' });
    assert.equal(invalid.status, 400);

    const created = await send('admin', 'POST', '/api/persons', {
      first_name: 'Jean',
      last_name: 'Dupont',
      code_libre: 'P-001',
      phone: '0611111111',
      skills: [{ skill_id: ids.skill, level: 'expert' }],
      social_security_number: '123456789012345',
      iban: 'FR00000000000000000000',
      hr_notes: 'Secret RH',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.first_name, 'Jean');
    assert.equal(created.body.hr_notes, 'Secret RH');
    assert.equal(created.body.iban, 'FR00000000000000000000');
    assert.equal(created.body.skills.length, 1);
    assert.equal(created.body.skills[0].name, 'Soudure');
    ids.adminPerson = created.body.id;

    const list = await send('admin', 'GET', '/api/persons');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].hr_notes, 'Secret RH');
    assert.equal(list.body[0].skills.length, 1);

    const detail = await send('admin', 'GET', `/api/persons/${ids.adminPerson}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.id, ids.adminPerson);
    assert.deepEqual(detail.body.availabilities, []);
    assert.deepEqual(detail.body.assignments, []);
  });

  it('masque les champs sensibles pour un non-admin et ignore leur écriture', async () => {
    const list = await send('user', 'GET', '/api/persons');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].hr_notes, undefined);
    assert.equal(list.body[0].iban, undefined);
    assert.equal(list.body[0].social_security_number, undefined);
    assert.equal(list.body[0].skills.length, 1);

    const detail = await send('user', 'GET', `/api/persons/${ids.adminPerson}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.hr_notes, undefined);

    const created = await send('user', 'POST', '/api/persons', {
      first_name: 'Claire',
      last_name: 'Martin',
      code_libre: 'P-002',
      hr_notes: 'Ne doit pas être stocké',
      iban: 'FR11111111111111111111',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.hr_notes, undefined);
    assert.equal(created.body.iban, undefined);
    const stored = db
      .prepare('SELECT hr_notes, iban FROM persons WHERE id = ?')
      .get(created.body.id);
    assert.equal(stored.hr_notes, null);
    assert.equal(stored.iban, null);
  });

  it('refuse les écritures en lecture seule', async () => {
    const res = await send('readOnly', 'POST', '/api/persons', {
      first_name: 'Refusé',
      last_name: 'Test',
    });
    assert.equal(res.status, 403);
  });

  it('renvoie 404 pour une personne inconnue et modifie une personne', async () => {
    const missing = await send('admin', 'GET', '/api/persons/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Personne non trouvée' });

    const invalidId = await send('admin', 'PUT', '/api/persons/abc', {
      first_name: 'X',
      last_name: 'Y',
    });
    assert.equal(invalidId.status, 400);

    const missingPut = await send('admin', 'PUT', '/api/persons/999999', {
      first_name: 'X',
      last_name: 'Y',
    });
    assert.equal(missingPut.status, 404);

    const updated = await send('admin', 'PUT', `/api/persons/${ids.adminPerson}`, {
      first_name: 'Jean',
      last_name: 'Dupont',
      phone: '0600000000',
      notes: 'Mis à jour',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.phone, '0600000000');
    assert.equal(updated.body.notes, 'Mis à jour');
    assert.equal(updated.body.hr_notes, 'Secret RH');
  });

  it('prévisualise puis importe un CSV personnel avec collisions', async () => {
    const invalid = await send('admin', 'POST', '/api/persons/import-csv', { data: [] });
    assert.equal(invalid.status, 400);

    // POST/PUT ne gèrent pas code_libre : on le pose directement en base.
    db.prepare('UPDATE persons SET code_libre = ? WHERE id = ?').run('P-001', ids.adminPerson);

    const rows = [
      {
        code_libre: 'P-001',
        nom: 'Dupont',
        prenom: 'Jean',
        portable: '0699999999',
        type_csv: 'salarié',
      },
      {
        code_libre: 'P-003',
        nom: 'Dupont',
        prenom: 'Jean',
        portable: '0688888888',
        type_csv: 'salarié',
      },
      {
        code_libre: 'P-900',
        nom: 'Bernard',
        prenom: 'Luc',
        cp: '69000',
        ville: 'Lyon',
        portable: '0677777777',
        type_csv: 'intermittent',
      },
      { nom: '', prenom: '' },
    ];

    const preview = await send('admin', 'POST', '/api/persons/import-csv', {
      mode: 'preview',
      data: rows,
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.totalRows, 4);
    assert.equal(preview.body.toCreate, 1);
    // P-003 (même nom/prénom que P-001 mais autre code) est compté en update ET en conflit.
    assert.equal(preview.body.toUpdate, 2);
    assert.equal(preview.body.conflicts, 1);
    assert.equal(preview.body.skipped, 1);
    assert.equal(preview.body.analysis[0].action, 'update');
    assert.equal(preview.body.analysis[1].action, 'conflict');
    assert.equal(preview.body.analysis[2].action, 'create');

    const imported = await send('admin', 'POST', '/api/persons/import-csv', {
      mode: 'import',
      data: rows,
    });
    assert.equal(imported.status, 200);
    assert.deepEqual(imported.body, { created: 1, updated: 1, skipped: 1 });

    const updated = db.prepare("SELECT phone FROM persons WHERE code_libre = 'P-001'").get();
    assert.equal(updated.phone, '0699999999');
    const created = db
      .prepare("SELECT type, contract_type, city FROM persons WHERE code_libre = 'P-900'")
      .get();
    assert.equal(created.type, 'contractuel');
    assert.equal(created.contract_type, 'intermittent');
    assert.equal(created.city, 'Lyon');
    const conflict = db.prepare("SELECT id FROM persons WHERE code_libre = 'P-003'").get();
    assert.equal(conflict, undefined);
  });

  it('supprime une personne et refuse un identifiant inconnu', async () => {
    const invalid = await send('admin', 'DELETE', '/api/persons/abc');
    assert.equal(invalid.status, 400);

    const missing = await send('admin', 'DELETE', '/api/persons/999999');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Personne non trouvée' });

    const removed = await send('admin', 'DELETE', `/api/persons/${ids.adminPerson}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const gone = db.prepare('SELECT id FROM persons WHERE id = ?').get(ids.adminPerson);
    assert.equal(gone, undefined);
  });

  it('supprime en masse et valide la liste d’ids', async () => {
    const invalid = await send('admin', 'POST', '/api/persons/bulk-delete', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, { success: false, error: "Liste d'ids requise" });

    const before = db
      .prepare('SELECT id FROM persons')
      .all()
      .map((p) => p.id);
    assert.ok(before.length >= 2);

    const res = await send('admin', 'POST', '/api/persons/bulk-delete', {
      ids: [...before, 999999],
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.deleted, before.length);

    const count = db.prepare('SELECT COUNT(*) as c FROM persons').get();
    assert.equal(count.c, 0);
  });
});
