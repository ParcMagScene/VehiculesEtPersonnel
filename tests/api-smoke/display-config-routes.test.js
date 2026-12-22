#!/usr/bin/env node
/**
 * Tests API — configuration TV du Dashboard.
 *
 * Couvre les contrats HTTP extraits de displayRoutes.js :
 * - GET/POST /api/display/appearance ;
 * - GET/POST /api/display/welcome-messages et GET /welcome-message ;
 * - GET/POST /api/display/sidebar-config ;
 * - GET/POST /api/display/color-rules ;
 * - GET/POST /api/display/location-icon-rules ;
 * - GET/POST/DELETE /api/display/location-gifs ;
 * - GET/POST /api/display/logo.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const root = await mkdtemp(join(tmpdir(), 'emag-display-config-'));
const dataDir = join(root, 'display-data');
fs.mkdirSync(dataDir, { recursive: true });

const { default: db } = await import('../../apps/api/database.js');
const { setupDisplayRoutes } = await import('../../apps/api/displayRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'display-config@local', 'display-config', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'display-config', isAdmin: true, permissions: {} };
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
  setupDisplayRoutes(app, authenticateToken, requireAdmin, { displayDataDir: dataDir });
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

describe('display — configuration TV', () => {
  it('lit et enregistre l’apparence', async () => {
    const initial = await send('GET', '/api/display/appearance');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.primaryColor, '#00e1ff');
    assert.equal(initial.body.secondaryColor, '#000000');
    assert.equal(initial.body.autoScroll, true);
    assert.equal(initial.body.weatherCity, 'Saint-Denis,RE,FR');

    const saved = await send('POST', '/api/display/appearance', {
      primaryColor: '#ff0000',
      showWeather: true,
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { success: true });

    const after = await send('GET', '/api/display/appearance');
    assert.equal(after.body.primaryColor, '#ff0000');
    assert.equal(after.body.showWeather, true);
  });

  it('lit et enregistre les messages d’accueil', async () => {
    const initial = await send('GET', '/api/display/welcome-messages');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, { welcomeMessages: {} });

    const saved = await send('POST', '/api/display/welcome-messages', {
      welcomeMessages: { lundi: { matin: 'Bonjour test' } },
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { success: true });

    const after = await send('GET', '/api/display/welcome-messages');
    assert.equal(after.body.welcomeMessages.lundi.matin, 'Bonjour test');

    const current = await send('GET', '/api/display/welcome-message');
    assert.equal(current.status, 200);
    assert.equal(typeof current.body.message, 'string');
    assert.equal(current.body.isSneaky, false);
  });

  it('gère la configuration du sidebar et les règles de couleurs', async () => {
    const initialSidebar = await send('GET', '/api/display/sidebar-config');
    assert.equal(initialSidebar.status, 200);
    assert.deepEqual(initialSidebar.body, { sections: null });

    const savedSidebar = await send('POST', '/api/display/sidebar-config', {
      sections: ['planning', 'affaires'],
    });
    assert.equal(savedSidebar.status, 200);
    assert.deepEqual(savedSidebar.body, { success: true });

    const afterSidebar = await send('GET', '/api/display/sidebar-config');
    assert.deepEqual(afterSidebar.body.sections, ['planning', 'affaires']);

    const initialRules = await send('GET', '/api/display/color-rules');
    assert.equal(initialRules.status, 200);
    assert.deepEqual(initialRules.body, { rules: [] });

    const savedRules = await send('POST', '/api/display/color-rules', {
      rules: [{ keyword: 'URGENT', color: '#ff0000', description: 'Rouge' }],
    });
    assert.equal(savedRules.status, 200);
    assert.deepEqual(savedRules.body, { success: true });

    const afterRules = await send('GET', '/api/display/color-rules');
    assert.equal(afterRules.body.rules.length, 1);
    assert.equal(afterRules.body.rules[0].keyword, 'URGENT');
    assert.equal(afterRules.body.rules[0].color, '#ff0000');
  });

  it('gère les règles d’icônes, les GIFs et le logo', async () => {
    const initialRules = await send('GET', '/api/display/location-icon-rules');
    assert.equal(initialRules.status, 200);
    assert.deepEqual(initialRules.body, { rules: [] });

    const savedRules = await send('POST', '/api/display/location-icon-rules', {
      rules: [{ keyword: 'Portail', gifFilename: 'portail.gif' }],
    });
    assert.equal(savedRules.status, 200);
    assert.deepEqual(savedRules.body, { success: true });

    const afterRules = await send('GET', '/api/display/location-icon-rules');
    assert.equal(afterRules.body.rules.length, 1);
    assert.equal(afterRules.body.rules[0].gif_filename, 'portail.gif');

    const gifs = await send('GET', '/api/display/location-gifs');
    assert.equal(gifs.status, 200);
    assert.ok(Array.isArray(gifs.body.gifs));

    const missingGif = await send('DELETE', '/api/display/location-gifs/absent-test.gif');
    assert.equal(missingGif.status, 404);
    assert.equal(missingGif.body.error, 'Fichier introuvable');

    const noGif = await send('POST', '/api/display/location-gifs', {});
    assert.equal(noGif.status, 400);
    assert.equal(noGif.body.error, 'Fichier requis');

    const logo = await send('GET', '/api/display/logo');
    assert.equal(logo.status, 200);
    assert.ok('path' in logo.body);

    const noLogo = await send('POST', '/api/display/logo', {});
    assert.equal(noLogo.status, 400);
    assert.equal(noLogo.body.error, 'Fichier requis');
  });
});
