#!/usr/bin/env node
/**
 * Tests API — sous-modules suivi extraits de suiviRoutes.js.
 *
 * Vérifie le montage de chaque sous-module :
 * - recurring : GET /api/suivi/personnel ;
 * - incidents : GET /api/suivi/incidents/affaire/:affaireNum/base ;
 * - synthese : GET /api/suivi/synthese/jour/:date et POST /api/suivi/batch/pdf ;
 * - fiche : PUT /api/suivi/:ficheId/validate.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { suiviPersonnelCache } = await import('../../apps/api/cache.js');
const { default: db } = await import('../../apps/api/database.js');
const { setupSuiviFicheRoutes } = await import('../../apps/api/suiviFicheRoutes.js');
const { setupSuiviIncidentRoutes } = await import('../../apps/api/suiviIncidentsRoutes.js');
const { setupSuiviRecurringRoutes } = await import('../../apps/api/suiviRecurringRoutes.js');
const { setupSuiviSyntheseRoutes } = await import('../../apps/api/suiviSyntheseRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'suivi-test', isAdmin: true, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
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
  suiviPersonnelCache.clear();
  const app = express();
  app.use(express.json());
  setupSuiviRecurringRoutes(app, authenticateToken);
  setupSuiviIncidentRoutes(app, authenticateToken);
  setupSuiviSyntheseRoutes(app, authenticateToken);
  setupSuiviFicheRoutes(app, authenticateToken, passThrough);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('suivi — sous-modules', () => {
  it('liste le personnel suivi (récurrences et personnel)', async () => {
    const personnel = await send('GET', '/api/suivi/personnel');
    assert.equal(personnel.status, 200);
    assert.ok(Array.isArray(personnel.body));
  });

  it('préremplit un ticket incident et valide la semaine', async () => {
    const base = await send('GET', '/api/suivi/incidents/affaire/AF-TEST/base');
    assert.equal(base.status, 200);
    assert.ok(base.body);

    const badWeek = await send('GET', '/api/suivi/incidents/tickets/2026-51');
    assert.equal(badWeek.status, 400);
  });

  it('renvoie une synthèse journalière et refuse une date invalide', async () => {
    const invalid = await send('GET', '/api/suivi/synthese/jour/18-12-2026');
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, { success: false, error: 'Format date invalide' });

    const batch = await send('POST', '/api/suivi/batch/pdf', {});
    assert.equal(batch.status, 400);
    assert.deepEqual(batch.body, { success: false, error: 'sheetIds requis (tableau non vide)' });
  });

  it('refuse la validation d’une fiche inconnue', async () => {
    const missing = await send('PUT', '/api/suivi/999999/validate');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { success: false, error: 'Fiche non trouvée' });
  });
});
