#!/usr/bin/env node
/**
 * Tests API — contenu du Dashboard (écrans, playlists, médias, messages,
 * templates, logs, stats).
 *
 * Couvre les contrats HTTP extraits de displayRoutes.js :
 * - GET/POST/PUT/DELETE /api/display/screens et PATCH .../heartbeat ;
 * - GET/POST/PUT/DELETE /api/display/playlists et PUT .../items ;
 * - GET /api/display/media ;
 * - GET/POST/PUT/DELETE /api/display/messages ;
 * - GET/POST/PUT/DELETE /api/display/templates ;
 * - GET /api/display/logs et /api/display/stats.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupDisplayRoutes } = await import('../../apps/api/displayRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'display-test@local', 'display-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'display-test', isAdmin: true, permissions: {} };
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
  setupDisplayRoutes(app, authenticateToken, requireAdmin);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('display — contenu du Dashboard', () => {
  it('gère les écrans : création, lecture, modification, heartbeat, suppression', async () => {
    const invalid = await send('POST', '/api/display/screens', {});
    assert.equal(invalid.status, 400);

    const created = await send('POST', '/api/display/screens', {
      name: 'Écran test A',
      location: 'Hall',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Écran test A');
    assert.equal(created.body.resolution, '1920x1080');
    assert.equal(typeof created.body.token, 'string');
    assert.equal(created.body.token.length, 64);
    const screenId = created.body.id;

    const list = await send('GET', '/api/display/screens');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body));
    assert.ok(list.body.some((item) => item.id === screenId));

    const detail = await send('GET', `/api/display/screens/${screenId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.name, 'Écran test A');

    const missing = await send('GET', '/api/display/screens/999999');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'Écran introuvable');

    const updated = await send('PUT', `/api/display/screens/${screenId}`, {
      name: 'Écran test A2',
      isActive: false,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Écran test A2');
    assert.equal(updated.body.is_active, 0);

    const heartbeat = await send('PATCH', `/api/display/screens/${screenId}/heartbeat`);
    assert.equal(heartbeat.status, 200);
    assert.deepEqual(heartbeat.body, { success: true });

    const ghostHeartbeat = await send('PATCH', '/api/display/screens/999999/heartbeat');
    assert.equal(ghostHeartbeat.status, 404);
    assert.equal(ghostHeartbeat.body.error, 'Écran non trouvé');

    const removed = await send('DELETE', `/api/display/screens/${screenId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });
  });

  it('gère les playlists et leurs items', async () => {
    const created = await send('POST', '/api/display/playlists', {
      name: 'Playlist test A',
      items: [{ itemType: 'url', url: 'https://example.test/x', duration: 5 }],
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Playlist test A');
    const playlistId = created.body.id;

    const list = await send('GET', '/api/display/playlists');
    assert.equal(list.status, 200);
    const summary = list.body.find((item) => item.id === playlistId);
    assert.ok(summary);
    assert.equal(summary.item_count, 1);

    const detail = await send('GET', `/api/display/playlists/${playlistId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.items.length, 1);
    assert.equal(detail.body.items[0].url, 'https://example.test/x');

    const updated = await send('PUT', `/api/display/playlists/${playlistId}`, {
      name: 'Playlist test A2',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Playlist test A2');

    const items = await send('PUT', `/api/display/playlists/${playlistId}/items`, {
      items: [
        { itemType: 'message', itemId: 123, duration: 8 },
        { itemType: 'url', url: 'https://example.test/y' },
      ],
    });
    assert.equal(items.status, 200);
    assert.equal(items.body.items.length, 2);

    const removed = await send('DELETE', `/api/display/playlists/${playlistId}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const missing = await send('GET', `/api/display/playlists/${playlistId}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'Playlist introuvable');

    const missingItems = await send('PUT', '/api/display/playlists/999999/items', { items: [] });
    assert.equal(missingItems.status, 404);
  });

  it('gère les messages et les templates', async () => {
    const created = await send('POST', '/api/display/messages', {
      title: 'Message test A',
      body: 'Contenu',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.title, 'Message test A');
    assert.equal(created.body.priority, 'normal');
    const messageId = created.body.id;

    const list = await send('GET', '/api/display/messages');
    assert.equal(list.status, 200);
    assert.ok(list.body.some((item) => item.id === messageId));

    const updated = await send('PUT', `/api/display/messages/${messageId}`, {
      title: 'Message test A2',
      isActive: false,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.title, 'Message test A2');
    assert.equal(updated.body.is_active, 0);

    const missingMessage = await send('PUT', '/api/display/messages/999999', { title: 'x' });
    assert.equal(missingMessage.status, 404);
    assert.equal(missingMessage.body.error, 'Message introuvable');

    const removedMessage = await send('DELETE', `/api/display/messages/${messageId}`);
    assert.equal(removedMessage.status, 200);
    assert.deepEqual(removedMessage.body, { success: true });
    const againMessage = await send('DELETE', `/api/display/messages/${messageId}`);
    assert.equal(againMessage.status, 404);

    const template = await send('POST', '/api/display/templates', {
      name: 'Template test A',
      layout: { rows: [] },
    });
    assert.equal(template.status, 201);
    assert.equal(template.body.name, 'Template test A');
    const templateId = template.body.id;

    const templates = await send('GET', '/api/display/templates');
    assert.equal(templates.status, 200);
    assert.ok(templates.body.some((item) => item.id === templateId));

    const updatedTemplate = await send('PUT', `/api/display/templates/${templateId}`, {
      name: 'Template test A2',
    });
    assert.equal(updatedTemplate.status, 200);
    assert.equal(updatedTemplate.body.name, 'Template test A2');

    const removedTemplate = await send('DELETE', `/api/display/templates/${templateId}`);
    assert.equal(removedTemplate.status, 200);
    const againTemplate = await send('DELETE', `/api/display/templates/${templateId}`);
    assert.equal(againTemplate.status, 404);
    assert.equal(againTemplate.body.error, 'Template introuvable');
  });

  it('sert les médias, les logs et les statistiques', async () => {
    const media = await send('GET', '/api/display/media');
    assert.equal(media.status, 200);
    assert.ok(Array.isArray(media.body));
    const videos = await send('GET', '/api/display/media?type=video');
    assert.equal(videos.status, 200);
    assert.ok(Array.isArray(videos.body));

    const logs = await send('GET', '/api/display/logs');
    assert.equal(logs.status, 200);
    assert.ok(Array.isArray(logs.body.logs));
    assert.equal(typeof logs.body.total, 'number');
    assert.ok(logs.body.logs.some((entry) => entry.action === 'screen_created'));
    assert.ok(logs.body.logs.some((entry) => entry.action === 'playlist_created'));

    const stats = await send('GET', '/api/display/stats');
    assert.equal(stats.status, 200);
    assert.equal(typeof stats.body.screens.total, 'number');
    assert.equal(typeof stats.body.screens.online, 'number');
    assert.equal(typeof stats.body.playlists.total, 'number');
    assert.equal(typeof stats.body.media.total, 'number');
    assert.equal(typeof stats.body.messages.total, 'number');
    assert.equal(typeof stats.body.templates.total, 'number');
  });
});
