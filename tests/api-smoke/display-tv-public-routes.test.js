#!/usr/bin/env node
/**
 * Tests API — endpoints publics du client TV standalone.
 *
 * Couvre les contrats HTTP extraits de displayRoutes.js :
 * - GET /api/display/tv-state public-state (tv-public-state) ;
 * - POST /api/display/tv/test-alarm ;
 * - GET /api/display/tv/completed-events ;
 * - POST /api/display/tv/complete-event et /uncomplete-event.
 *
 * Les fichiers JSON et le logo sont rangés dans des dossiers temporaires.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const root = await mkdtemp(join(tmpdir(), 'emag-display-tvpublic-'));
const dataDir = join(root, 'display-data');
const logoDir = join(root, 'display-logo');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(logoDir, { recursive: true });
await writeFile(join(logoDir, 'logo-test.png'), 'png', 'utf8');

const { default: db } = await import('../../apps/api/database.js');
const { setupDisplayTvPublicRoutes } = await import('../../apps/api/display/tvPublicRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function passThrough(_req, _res, next) {
  next();
}

function cleanTvTitle(task) {
  return task.title || '-';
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
  const app = express();
  app.use(express.json());
  setupDisplayTvPublicRoutes(app, {
    authenticateToken: passThrough,
    requireNotReadOnly: passThrough,
    optionalTvToken: passThrough,
    verifyTvToken: passThrough,
    tvWriteLimiter: passThrough,
    cleanTvTitle,
    displayDataDir: dataDir,
    logoDir,
  });
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('display — endpoints publics TV', () => {
  it('retourne l’état public TV avec les valeurs par défaut', async () => {
    const { status, headers, body } = await send('GET', '/api/display/tv-public-state');
    assert.equal(status, 200);
    assert.equal(headers.get('cache-control'), 'no-cache');
    assert.equal(body.config.primaryColor, '#00e1ff');
    assert.equal(body.config.secondaryColor, '#000000');
    assert.equal(body.config.eventTextColor, '#ffffff');
    assert.equal(body.config.autoScroll, true);
    assert.equal(body.welcomeMessage, 'Bienvenue !');
    assert.equal(body.logoUrl, '/display-logo/logo-test.png');
    assert.deepEqual(body.sneakyPhoto, { active: false });
    assert.ok(Array.isArray(body.events));
    assert.ok(Array.isArray(body.completedEvents));
    assert.ok(Array.isArray(body.activeAlerts));
    assert.equal(body.sonos.playing, false);
    assert.equal(body.alarmTest, 0);
  });

  it('marque puis démarque une tâche terminée', async () => {
    const invalid = await send('POST', '/api/display/tv/complete-event', {});
    assert.equal(invalid.status, 400);

    const completed = await send('POST', '/api/display/tv/complete-event', {
      eventId: 'evt-smoke-1',
    });
    assert.equal(completed.status, 200);
    assert.deepEqual(completed.body, { success: true, eventId: 'evt-smoke-1' });

    const list = await send('GET', '/api/display/tv/completed-events');
    assert.equal(list.status, 200);
    assert.ok(list.body.completed.includes('evt-smoke-1'));

    // L'alarme de test vide le cache court avant de relire l'état public.
    const alarm = await send('POST', '/api/display/tv/test-alarm');
    assert.equal(alarm.status, 200);

    const publicState = await send('GET', '/api/display/tv-public-state');
    assert.ok(publicState.body.completedEvents.includes('evt-smoke-1'));

    const uncompleted = await send('POST', '/api/display/tv/uncomplete-event', {
      eventId: 'evt-smoke-1',
    });
    assert.equal(uncompleted.status, 200);
    assert.deepEqual(uncompleted.body, { success: true, eventId: 'evt-smoke-1' });

    const listAfter = await send('GET', '/api/display/tv/completed-events');
    assert.ok(!listAfter.body.completed.includes('evt-smoke-1'));
  });

  it('déclenche l’alarme de test et vide le cache court', async () => {
    const alarm = await send('POST', '/api/display/tv/test-alarm');
    assert.equal(alarm.status, 200);
    assert.equal(alarm.body.success, true);
    assert.equal(typeof alarm.body.timestamp, 'number');

    const state = await send('GET', '/api/display/tv-public-state');
    assert.equal(state.status, 200);
    assert.equal(state.body.alarmTest, alarm.body.timestamp);
  });

  it('applique le message furtif et la photo furtive en priorité', async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    await writeFile(
      join(dataDir, 'sneaky-message.json'),
      JSON.stringify({ active: true, message: 'Message furtif TV public', expiresAt: future }),
      'utf8',
    );
    await writeFile(
      join(dataDir, 'sneaky-photo.json'),
      JSON.stringify({ active: true, path: '/display-sneaky/photo.jpg', expiresAt: future }),
      'utf8',
    );

    const alarm = await send('POST', '/api/display/tv/test-alarm');
    assert.equal(alarm.status, 200);

    const state = await send('GET', '/api/display/tv-public-state');
    assert.equal(state.status, 200);
    assert.equal(state.body.welcomeMessage, 'Message furtif TV public');
    assert.deepEqual(state.body.sneakyPhoto, {
      active: true,
      path: '/display-sneaky/photo.jpg',
      photos: ['/display-sneaky/photo.jpg'],
    });
  });
});
