#!/usr/bin/env node
/**
 * Test API — GET /api/video/surveillance renvoie alerts.nextPurgeAt.
 *
 * L'écran Paramètres → Gestion → Surveillance vidéo affiche la date de la
 * prochaine purge avec `alerts.nextPurgeAt`. Si le champ disparaît de la
 * réponse, l'écran reste muet et rien ne le signale. Ce test le garde.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');
const { setNextPlatePurgeAt } = await import('../../apps/api/videoPlateRetention.js');

// En-têtes d'authentification simulés : on teste la forme de la réponse.
function authenticateToken(req, _res, next) {
  req.user = { id: 601, name: 'surveillance', isAdmin: true, permissions: {} };
  next();
}

function requireAdmin(_req, _res, next) {
  next();
}

describe('GET /api/video/surveillance', () => {
  let server;
  let baseUrl;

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
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('renvoie alerts.nextPurgeAt quand la purge est planifiée', async () => {
    const plannedAt = new Date('2026-12-20T03:00:00.000Z');
    setNextPlatePurgeAt(plannedAt);

    const response = await fetch(`${baseUrl}/api/video/surveillance`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    assert.ok(body.alerts, 'bloc alerts attendu');
    assert.ok('nextPurgeAt' in body.alerts, 'nextPurgeAt attendu par l’écran');
    assert.equal(body.alerts.nextPurgeAt, plannedAt.toISOString());
  });

  it('garde le champ à null quand aucune purge n’est planifiée', async () => {
    setNextPlatePurgeAt(null);

    const response = await fetch(`${baseUrl}/api/video/surveillance`);
    const body = await response.json();
    assert.ok('nextPurgeAt' in body.alerts, 'nextPurgeAt doit rester présent');
    assert.equal(body.alerts.nextPurgeAt, null);
  });

  it('garde les autres réglages attendus par l’écran', async () => {
    const response = await fetch(`${baseUrl}/api/video/surveillance`);
    const body = await response.json();
    for (const key of ['plateRetentionDays', 'unknownRules', 'watchWindows', 'unknownWindows']) {
      assert.ok(key in body.alerts, `${key} attendu dans alerts`);
    }
    assert.ok(Array.isArray(body.cameras), 'cameras attendu');
    assert.ok(body.watcher && 'enabled' in body.watcher, 'watcher.enabled attendu');
  });
});
