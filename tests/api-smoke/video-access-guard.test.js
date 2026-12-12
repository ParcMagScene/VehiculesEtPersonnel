#!/usr/bin/env node
/**
 * Tests — accès au module vidéo réservé aux administrateurs.
 *
 * Ce fichier monte les routes vidéo avec le VRAI middleware `requireAdmin`
 * (apps/api/middleware/authorize.js). Les autres suites passent un faux
 * `requireAdmin` pour se concentrer sur les gardes d'écriture : sans ce test,
 * rien ne protège le cloisonnement des flux, des captures et des presets.
 *
 * Routes couvertes : ouverture d'un flux (whep), capture instantanée,
 * enregistrements NVR, statut du proxy, fermeture de session, et cycle de vie
 * des presets (lecture, création, modification, suppression).
 */

// Garde : ce test monte les vraies routes, qui parlent au proxy MediaMTX.
import './mediamtx-test-guard.js';

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { requireAdmin } from '../../apps/api/middleware/authorize.js';
import { setupVideoRoutes } from '../../apps/api/videoRoutes.js';

const USERS = {
  admin: { id: 1, name: 'video-admin', isAdmin: true, permissions: {} },
  standard: { id: 2, name: 'video-standard', isAdmin: false, permissions: {} },
  readOnly: {
    id: 3,
    name: 'video-lecture',
    isAdmin: false,
    permissions: { read_only: true },
  },
};

const ROUTES = [
  ['POST', '/api/video/cameras/1/whep', { sdp: 'v=0' }],
  ['GET', '/api/video/cameras/1/snapshot', undefined],
  ['GET', '/api/video/cameras/1/recordings', undefined],
  ['GET', '/api/video/proxy-status', undefined],
  ['POST', '/api/video/sessions/jeton-de-test/close', undefined],
  ['GET', '/api/video/presets', undefined],
  ['POST', '/api/video/presets', {}],
  ['PUT', '/api/video/presets/999999', {}],
  ['DELETE', '/api/video/presets/999999', undefined],
];

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { ...USERS[req.get('x-test-user') || 'standard'] };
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
  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('vidéo — accès refusé aux comptes non administrateurs', () => {
  for (const key of ['standard', 'readOnly']) {
    for (const [method, path, body] of ROUTES) {
      it(`refuse ${method} ${path} au compte ${key}`, async () => {
        const { status, body: payload } = await send(key, method, path, body);

        assert.equal(status, 403, `statut inattendu: ${status}`);
        assert.match(payload?.error || '', /administrateur/i);
      });
    }
  }
});

describe('vidéo — accès autorisé aux administrateurs', () => {
  for (const [method, path, body] of ROUTES) {
    it(`ne refuse pas ${method} ${path} à un administrateur`, async () => {
      const { status } = await send('admin', method, path, body);

      assert.notEqual(
        status,
        403,
        `la garde d'accès ne doit pas refuser un administrateur (statut ${status})`,
      );
    });
  }
});
