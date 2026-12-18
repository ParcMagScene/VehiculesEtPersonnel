#!/usr/bin/env node
/**
 * Tests API — routes iCal (`icalRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupIcalRoutes, warmIcalSources } from '../../apps/api/planning/icalRoutes.js';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user = { id: 1, name: 'ical-smoke', isAdmin: true, permissions: {} };
  next();
}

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
  setupIcalRoutes(app, authenticateToken);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  db.prepare("DELETE FROM ical_calendars WHERE name LIKE 'Smoke%'").run();
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('planning — calendriers iCal', () => {
  it('crée, liste, modifie et supprime un calendrier', async () => {
    const list = await send('GET', '/api/planning/ical-calendars');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body.calendars));

    const created = await send('POST', '/api/planning/ical-calendars', {
      name: 'Smoke calendrier',
      url: 'https://example.invalid/smoke.ics',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.id;

    const updated = await send('PUT', `/api/planning/ical-calendars/${id}`, {
      name: 'Smoke calendrier modifié',
      url: 'https://example.invalid/smoke.ics',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.name, 'Smoke calendrier modifié');

    const deleted = await send('DELETE', `/api/planning/ical-calendars/${id}`);
    assert.equal(deleted.status, 200);
  });

  it('valide les paramètres de plage et expose le préchauffage', async () => {
    const missing = await send('GET', '/api/planning/ical-events');
    assert.equal(missing.status, 400);
    assert.equal(missing.body.success, false);
    assert.equal(typeof warmIcalSources, 'function');
  });
});
