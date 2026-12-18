#!/usr/bin/env node
/**
 * Tests — routes compétences et postes (`personnelSkillsRoutes.js`).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupSkillsRoutes } from '../../apps/api/personnelSkillsRoutes.js';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { id: 771, name: 'skills-test', role: 'admin' };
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
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  db.prepare('DELETE FROM person_skills').run();
  db.prepare('DELETE FROM skills').run();
  db.prepare('DELETE FROM positions').run();

  const app = express();
  app.use(express.json());
  setupSkillsRoutes(app, authenticateToken, requireAdmin);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('personnel — compétences et postes', () => {
  it('gère les compétences (CRUD, validation, doublons)', async () => {
    const empty = await send('GET', '/api/skills');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);

    const invalid = await send('POST', '/api/skills', {});
    assert.equal(invalid.status, 400);

    const created = await send('POST', '/api/skills', {
      name: 'Soudure',
      category: 'technique',
      description: 'Soudure TIG',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Soudure');
    assert.equal(created.body.category, 'technique');
    const skillId = created.body.id;

    const duplicate = await send('POST', '/api/skills', { name: 'Soudure' });
    assert.equal(duplicate.status, 409);

    const other = await send('POST', '/api/skills', { name: 'Lumière', category: 'lumière' });
    assert.equal(other.status, 201);
    assert.equal(other.body.category, 'lumière');

    const list = await send('GET', '/api/skills');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 2);
    assert.equal(list.body[0].name, 'Lumière');

    const updated = await send('PUT', `/api/skills/${skillId}`, {
      name: 'Soudure',
      category: 'technique',
      description: 'Soudure MIG',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.description, 'Soudure MIG');

    const renameDuplicate = await send('PUT', `/api/skills/${other.body.id}`, {
      name: 'Soudure',
      category: 'lumière',
    });
    assert.equal(renameDuplicate.status, 409);

    const missingPut = await send('PUT', '/api/skills/999999', {
      name: 'Inconnu',
      category: 'autre',
    });
    assert.equal(missingPut.status, 404);

    const removed = await send('DELETE', `/api/skills/${skillId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const missingDelete = await send('DELETE', `/api/skills/${skillId}`);
    assert.equal(missingDelete.status, 404);
  });

  it('gère les postes (CRUD, validation, doublons)', async () => {
    const empty = await send('GET', '/api/positions');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, []);

    const invalid = await send('POST', '/api/positions', {});
    assert.equal(invalid.status, 400);

    const created = await send('POST', '/api/positions', {
      name: 'Régisseur',
      category: 'régie',
      is_common: true,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Régisseur');
    assert.equal(created.body.is_common, 1);
    const positionId = created.body.id;

    const duplicate = await send('POST', '/api/positions', { name: 'Régisseur' });
    assert.equal(duplicate.status, 409);

    const other = await send('POST', '/api/positions', { name: 'Ripper' });
    assert.equal(other.status, 201);
    assert.equal(other.body.category, 'autre');
    assert.equal(other.body.is_common, 0);

    const list = await send('GET', '/api/positions');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 2);

    const updated = await send('PUT', `/api/positions/${positionId}`, {
      name: 'Régisseur général',
      category: 'direction',
      is_common: false,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Régisseur général');
    assert.equal(updated.body.is_common, 0);

    const renameDuplicate = await send('PUT', `/api/positions/${other.body.id}`, {
      name: 'Régisseur général',
      category: 'autre',
    });
    assert.equal(renameDuplicate.status, 409);

    const missingPut = await send('PUT', '/api/positions/999999', {
      name: 'Inconnu',
      category: 'autre',
    });
    assert.equal(missingPut.status, 404);

    const removed = await send('DELETE', `/api/positions/${positionId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const missingDelete = await send('DELETE', `/api/positions/${positionId}`);
    assert.equal(missingDelete.status, 404);
  });
});
