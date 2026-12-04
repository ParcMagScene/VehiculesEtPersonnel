#!/usr/bin/env node
/**
 * Tests — gardes d'écriture messagerie, display et vidéo (`requireNotReadOnly`).
 *
 * Messagerie : conversations, messages (texte et fichier), participants,
 * édition et suppression de message.
 * Display : médias, messages et alarme de test (écrans, playlists, templates et
 * configuration restaient déjà réservés aux administrateurs).
 * Vidéo : presets de caméras.
 *
 * Restent ouverts volontairement : `POST /messaging/conversations/:id/read`
 * (marque la conversation lue pour soi), le heartbeat d'écran (télémétrie),
 * `POST /display/sonos-config` (route dépréciée, 410) et le cycle de vie d'un
 * flux vidéo (`whep` / `sessions/:token/close`, visionnage en lecture).
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupDisplayRoutes } from '../../apps/api/displayRoutes.js';
import { setupMessagingRoutes } from '../../apps/api/messagingRoutes.js';
import { setupVideoRoutes } from '../../apps/api/videoRoutes.js';

const USERS = {
  admin: { id: 291, name: 'media-admin', isAdmin: true, permissions: {} },
  standard: { id: 292, name: 'media-standard', isAdmin: false, permissions: {} },
  readOnly: { id: 293, name: 'media-lecture', isAdmin: false, permissions: { read_only: true } },
};

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  const key = req.get('x-test-user') || 'standard';
  req.user = { ...USERS[key] };
  next();
}

function passThrough(_req, _res, next) {
  next();
}

async function send(key, method, path, body) {
  const headers = { 'x-test-user': key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = res.headers.get('content-type') || '';

  return {
    status: res.status,
    body: contentType.includes('application/json') ? await res.json().catch(() => null) : null,
  };
}

before(async () => {
  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(
      user.id,
      `${key}@media-test.local`,
      user.name,
      'not-a-real-hash',
      user.isAdmin ? 1 : 0,
      JSON.stringify(user.permissions),
    );
  }

  const app = express();
  app.use(express.json());
  setupMessagingRoutes(app, authenticateToken);
  setupDisplayRoutes(app, authenticateToken, passThrough);
  setupVideoRoutes(app, authenticateToken, passThrough);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('messagerie — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/messaging/conversations', { type: 'direct', participantIds: [1] }],
    ['POST', '/api/messaging/conversations/1/messages', { content: 'bonjour' }],
    ['POST', '/api/messaging/conversations/1/messages/file', {}],
    ['POST', '/api/messaging/conversations/1/participants', { userIds: [1] }],
    ['PUT', '/api/messaging/messages/1', { content: 'modifié' }],
    ['DELETE', '/api/messaging/messages/1', undefined],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('display — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/display/media', {}],
    ['DELETE', '/api/display/media/1', undefined],
    ['POST', '/api/display/messages', { title: 'T', body: 'B' }],
    ['PUT', '/api/display/messages/1', { title: 'T' }],
    ['DELETE', '/api/display/messages/1', undefined],
    ['POST', '/api/display/tv/test-alarm', {}],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('vidéo — écritures refusées aux comptes lecture seule', () => {
  const refused = [
    ['POST', '/api/video/presets', { name: 'Preset', camera_ids: [1] }],
    ['PUT', '/api/video/presets/1', { name: 'Preset' }],
    ['DELETE', '/api/video/presets/1', undefined],
  ];

  for (const [method, path, body] of refused) {
    it(`refuse ${method} ${path}`, async () => {
      const { status, body: payload } = await send('readOnly', method, path, body);

      assert.equal(status, 403, `statut inattendu: ${status}`);
      assert.match(payload?.error || '', /lecture seule/i);
    });
  }
});

describe('écritures autorisées aux autres profils', () => {
  const allowed = [
    ['POST', '/api/messaging/conversations', {}],
    ['POST', '/api/messaging/conversations/1/messages', {}],
    ['POST', '/api/messaging/conversations/1/messages/file', {}],
    ['POST', '/api/messaging/conversations/1/participants', {}],
    ['PUT', '/api/messaging/messages/1', {}],
    ['DELETE', '/api/messaging/messages/1', undefined],
    ['POST', '/api/display/media', {}],
    ['DELETE', '/api/display/media/1', undefined],
    ['POST', '/api/display/messages', {}],
    ['PUT', '/api/display/messages/1', {}],
    ['DELETE', '/api/display/messages/1', undefined],
    ['POST', '/api/display/tv/test-alarm', {}],
    ['POST', '/api/video/presets', {}],
    ['PUT', '/api/video/presets/1', {}],
    ['DELETE', '/api/video/presets/1', undefined],
  ];

  for (const [method, path, body] of allowed) {
    it(`laisse passer un compte standard sur ${method} ${path}`, async () => {
      const { status, body: payload } = await send('standard', method, path, body);

      assert.notEqual(status, 401, 'le compte de test doit être authentifié');
      assert.doesNotMatch(
        String(payload?.error || ''),
        /lecture seule/i,
        `la garde d’écriture ne doit pas refuser un compte standard (statut ${status})`,
      );
    });
  }
});

describe('lectures et actions sans écriture restent ouvertes', () => {
  it('autorise le marquage lu d’une conversation', async () => {
    const { status, body } = await send('readOnly', 'POST', '/api/messaging/conversations/1/read');

    assert.notEqual(status, 403, 'marquer comme lu n’est pas une écriture métier');
    assert.equal(body?.success, true, `statut inattendu: ${status}`);
  });

  it('autorise le heartbeat d’écran (télémétrie)', async () => {
    const { status } = await send('readOnly', 'PATCH', '/api/display/screens/1/heartbeat');

    assert.notEqual(status, 403, 'le heartbeat est de la télémétrie');
  });

  it('autorise la lecture des conversations', async () => {
    const { status } = await send('readOnly', 'GET', '/api/messaging/conversations');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });

  it('autorise la lecture des caméras', async () => {
    const { status } = await send('readOnly', 'GET', '/api/video/cameras');

    assert.equal(status, 200, `statut inattendu: ${status}`);
  });
});
