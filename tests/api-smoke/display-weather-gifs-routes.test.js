#!/usr/bin/env node
/**
 * Tests API — météo et GIFs statiques du Dashboard TV.
 *
 * Couvre les contrats HTTP extraits de displayRoutes.js :
 * - GET /api/display/weather (proxy OpenWeatherMap) ;
 * - GET /api/display/gifs/:filename.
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

const root = await mkdtemp(join(tmpdir(), 'emag-display-weather-gifs-'));
const gifsDir = join(root, 'display-gifs');
fs.mkdirSync(gifsDir, { recursive: true });
await writeFile(join(gifsDir, 'logo-test.gif'), 'GIF89a-test', 'utf8');

const { default: db } = await import('../../apps/api/database.js');
const { setupDisplayWeatherGifsRoutes } =
  await import('../../apps/api/display/weatherGifsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function passThrough(_req, _res, next) {
  next();
}

let server;
let baseUrl;
const originalFetch = globalThis.fetch;
let fetchCalls = [];

function stubWeatherFetch(handler) {
  globalThis.fetch = async (url) => {
    fetchCalls.push(String(url));
    return handler(String(url));
  };
}

function setConfig(key, value) {
  db.prepare(
    `INSERT INTO display_config (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, JSON.stringify(value));
}

async function send(method, path) {
  const res = await originalFetch(`${baseUrl}${path}`, { method });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

before(async () => {
  const app = express();
  app.use(express.json());
  setupDisplayWeatherGifsRoutes(app, { optionalTvToken: passThrough, gifsDir });
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('display — météo et GIFs statiques', () => {
  it('répond 503 sans clé API météo', async () => {
    db.prepare("DELETE FROM display_config WHERE key = 'weatherApiKey'").run();
    const { status, body } = await send('GET', '/api/display/weather');
    assert.equal(status, 503);
    assert.deepEqual(body, { success: false, error: 'Clé API météo non configurée' });
  });

  it('relaie la réponse de l’API météo avec la ville et la clé configurées', async () => {
    setConfig('weatherApiKey', 'cle-test');
    setConfig('weatherCity', 'Saint-Pierre,RE,FR');
    fetchCalls = [];
    stubWeatherFetch(async () => ({
      ok: true,
      status: 200,
      async json() {
        return { weather: [{ description: 'ciel dégagé' }], main: { temp: 27.5 } };
      },
    }));

    const { status, body } = await send('GET', '/api/display/weather');
    assert.equal(status, 200);
    assert.equal(body.main.temp, 27.5);
    assert.equal(fetchCalls.length, 1);
    assert.ok(fetchCalls[0].startsWith('https://api.openweathermap.org/data/2.5/weather?'));
    assert.ok(fetchCalls[0].includes('q=Saint-Pierre%2CRE%2CFR'));
    assert.ok(fetchCalls[0].includes('appid=cle-test'));
    assert.ok(fetchCalls[0].includes('units=metric'));
    assert.ok(fetchCalls[0].includes('lang=fr'));
  });

  it('propage le statut et le corps d’une erreur de l’API météo', async () => {
    setConfig('weatherApiKey', 'cle-invalide');
    stubWeatherFetch(async () => ({
      ok: false,
      status: 401,
      async json() {
        return { cod: 401, message: 'Invalid API key' };
      },
    }));

    const { status, body } = await send('GET', '/api/display/weather');
    assert.equal(status, 401);
    assert.deepEqual(body, { cod: 401, message: 'Invalid API key' });
  });

  it('sert un GIF connu et répond 404 pour un GIF absent', async () => {
    globalThis.fetch = originalFetch;
    const known = await send('GET', '/api/display/gifs/logo-test.gif');
    assert.equal(known.status, 200);
    assert.equal(known.body, 'GIF89a-test');

    const missing = await send('GET', '/api/display/gifs/absent.gif');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Fichier introuvable' });
  });
});
