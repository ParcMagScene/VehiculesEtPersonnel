#!/usr/bin/env node
/**
 * Tests API — montage de `planningRoutes.js` et de ses sous-modules sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupPlanningRoutes, stopPlanningRolloverCron } from '../../apps/api/planningRoutes.js';

let server;
let baseUrl;

function authenticateToken(req, res, next) {
  if (req.get('x-test-user') !== 'ok') return res.status(401).json({ error: 'Non authentifié' });
  req.user = { id: 1, name: 'mount-smoke', isAdmin: true, permissions: {} };
  next();
}

async function get(path, user = 'ok') {
  const headers = {};
  if (user) headers['x-test-user'] = user;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const app = express();
  app.use(express.json());
  setupPlanningRoutes(app, authenticateToken, (_req, _res, next) => next());
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  stopPlanningRolloverCron();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — montage des sous-modules', () => {
  it('expose les routes de chaque sous-module', async () => {
    const paths = [
      '/api/planning/display-events',
      '/api/planning/stats',
      '/api/planning/recurring-tasks',
      '/api/planning/ical-calendars',
      '/api/planning/planning-assignments',
      '/api/planning/tasks',
    ];
    for (const path of paths) {
      const { status } = await get(path);
      assert.equal(status, 200, `${path} → ${status}`);
    }
  });

  it('exige une session authentifiée', async () => {
    const { status } = await get('/api/planning/stats', '');
    assert.equal(status, 401);
  });
});
