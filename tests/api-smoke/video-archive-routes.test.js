#!/usr/bin/env node
/**
 * Tests API — archive vidéo (segments sur le serveur).
 *
 * Couvre les contrats HTTP extraits de videoRoutes.js :
 * - GET  /api/video/archive/status ;
 * - POST /api/video/archive/sync ;
 * - GET  /api/video/cameras/:id/archive ;
 * - GET  /api/video/cameras/:id/archive/segment.
 *
 * Un faux MediaMTX local sert les réponses de lecture ; l'API d'écriture reste
 * injoignable pour ne toucher à aucun chemin réel.
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';

const TEST_USER_ID = 777;

// Faux serveur de lecture : /list et /get répondent selon le chemin demandé.
const playback = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathName = url.searchParams.get('path') || '';
  if (url.pathname === '/list') {
    if (pathName.includes('cam-43-sub')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'no recording segments found' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([{ start: '2026-12-18T08:00:00Z', duration: 60, url: '/list' }]));
    return;
  }
  if (url.pathname === '/get') {
    if (pathName.includes('cam-45-sub')) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('boom');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.end(Buffer.from('fmp4-segment'));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

await new Promise((resolve) => playback.listen(0, '127.0.0.1', resolve));
process.env.MEDIAMTX_PLAYBACK_URL = `http://127.0.0.1:${playback.address().port}`;
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: TEST_USER_ID, name: 'archive', isAdmin: true, permissions: {} };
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
  setupVideoRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => playback.close(resolve));
});

describe('vidéo — archive des segments', () => {
  it('lit l’état de l’archive', async () => {
    const res = await send('GET', '/api/video/archive/status');
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.dir, 'string');
    assert.equal(typeof res.body.retentionHours, 'number');
    assert.equal(typeof res.body.watch.expected, 'number');
    assert.equal(typeof res.body.watch.error, 'string');
    assert.ok(Array.isArray(res.body.paths));
  });

  it('synchronise les chemins d’archive', async () => {
    const res = await send('POST', '/api/video/archive/sync');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, cameras: 0 });
  });

  it('liste les segments d’une date et refuse les paramètres invalides', async () => {
    const noDate = await send('GET', '/api/video/cameras/42/archive');
    assert.equal(noDate.status, 400);
    assert.deepEqual(noDate.body, { success: false, error: 'Paramètres invalides' });

    const badId = await send('GET', '/api/video/cameras/abc/archive?date=2026-12-18');
    assert.equal(badId.status, 400);

    const list = await send('GET', '/api/video/cameras/42/archive?date=2026-12-18');
    assert.equal(list.status, 200);
    assert.equal(list.body.cameraId, 42);
    assert.equal(list.body.date, '2026-12-18');
    assert.equal(list.body.available, true);
    assert.equal(list.body.segments.length, 1);
    assert.equal(list.body.segments[0].duration, 60);
    assert.equal(typeof list.body.streamName, 'string');

    const empty = await send('GET', '/api/video/cameras/43/archive?date=2026-12-18');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.available, true);
    assert.deepEqual(empty.body.segments, []);
  });

  it('diffuse un segment et renvoie 502 si l’amont échoue', async () => {
    const missing = await send(
      'GET',
      '/api/video/cameras/42/archive/segment?start=2026-12-18T08:00:00Z',
    );
    assert.equal(missing.status, 400);

    const stream = await fetch(
      `${baseUrl}/api/video/cameras/42/archive/segment?start=2026-12-18T08:00:00Z&duration=60`,
    );
    assert.equal(stream.status, 200);
    assert.equal(stream.headers.get('content-type'), 'video/mp4');
    assert.equal(stream.headers.get('cache-control'), 'no-store');
    assert.equal(await stream.text(), 'fmp4-segment');

    const failed = await send(
      'GET',
      '/api/video/cameras/45/archive/segment?start=2026-12-18T08:00:00Z&duration=60',
    );
    assert.equal(failed.status, 502);
    assert.deepEqual(failed.body, {
      success: false,
      error: 'Archive: segment indisponible (500)',
    });
  });
});
