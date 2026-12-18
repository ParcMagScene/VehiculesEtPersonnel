#!/usr/bin/env node
/**
 * Tests API — photo furtive et message furtif du Dashboard TV.
 *
 * Couvre les contrats HTTP extraits de displayRoutes.js :
 * - POST/GET/DELETE /api/display/sneaky-photo ;
 * - POST/GET/DELETE /api/display/sneaky-message.
 *
 * Les fichiers JSON sont rangés dans un dossier temporaire.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';

const root = await mkdtemp(join(tmpdir(), 'emag-display-sneaky-'));
const dataDir = join(root, 'display-data');
fs.mkdirSync(dataDir, { recursive: true });

const { setupDisplaySneakyRoutes } = await import('../../apps/api/display/sneakyRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

const actions = [];

function readJsonFile(filePath, fallback = {}) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    /* fichier illisible : repli */
  }
  return fallback;
}

function logAction(screenId, action, details, userId) {
  actions.push({ screenId, action, details, userId });
}

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'sneaky-test', isAdmin: true, permissions: {} };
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
  const app = express();
  app.use(express.json());
  setupDisplaySneakyRoutes(app, authenticateToken, requireAdmin, {
    logAction,
    displayDataDir: dataDir,
    readJsonFile,
  });
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

describe('display — photo furtive et message furtif', () => {
  it('demande une photo et un message valides', async () => {
    const noPhoto = await send('POST', '/api/display/sneaky-photo', {});
    assert.equal(noPhoto.status, 400);
    assert.equal(noPhoto.body.error, 'Photo requise');

    const invalidMessage = await send('POST', '/api/display/sneaky-message', {});
    assert.equal(invalidMessage.status, 400);
  });

  it('active, lit puis désactive un message furtif', async () => {
    const initial = await send('GET', '/api/display/sneaky-message/status');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, { active: false });

    const created = await send('POST', '/api/display/sneaky-message', {
      message: 'Message furtif test',
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.success, true);
    assert.equal(typeof created.body.expiresAt, 'string');

    const status = await send('GET', '/api/display/sneaky-message/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.active, true);
    assert.equal(status.body.message, 'Message furtif test');
    assert.equal(status.body.expiresAt, created.body.expiresAt);

    const removed = await send('DELETE', '/api/display/sneaky-message');
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const after = await send('GET', '/api/display/sneaky-message/status');
    assert.deepEqual(after.body, { active: false });
    assert.ok(actions.some((entry) => entry.action === 'sneaky_message_activated'));
    assert.ok(actions.some((entry) => entry.action === 'sneaky_message_disabled'));
  });

  it('lit le statut d’une photo active puis la désactive', async () => {
    const initial = await send('GET', '/api/display/sneaky-photo/status');
    assert.deepEqual(initial.body, { active: false });

    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    await writeFile(
      join(dataDir, 'sneaky-photo.json'),
      JSON.stringify({
        active: true,
        filename: 'absent-sneaky-test.jpg',
        path: '/display-sneaky/absent-sneaky-test.jpg',
        expiresAt,
      }),
      'utf8',
    );

    const status = await send('GET', '/api/display/sneaky-photo/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.active, true);
    assert.equal(status.body.expiresAt, expiresAt);
    assert.equal(status.body.path, '/display-sneaky/absent-sneaky-test.jpg');

    const removed = await send('DELETE', '/api/display/sneaky-photo');
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });
    assert.ok(actions.some((entry) => entry.action === 'sneaky_photo_disabled'));

    const after = await send('GET', '/api/display/sneaky-photo/status');
    assert.deepEqual(after.body, { active: false });
    const config = JSON.parse(
      await fs.promises.readFile(join(dataDir, 'sneaky-photo.json'), 'utf8'),
    );
    assert.deepEqual(config, { active: false });
  });
});
