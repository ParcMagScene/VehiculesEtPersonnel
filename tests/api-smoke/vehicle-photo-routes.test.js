#!/usr/bin/env node
/**
 * Tests API — photos véhicules (`vehiclePhotoRoutes.js`) sur base :memory:.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { setupVehiclePhotoRoutes } from '../../apps/api/vehiclePhotoRoutes.js';

let server;
let baseUrl;

function authenticateToken(req, _res, next) {
  req.user =
    req.get('x-test-user') === 'admin'
      ? { id: 795, name: 'photo-admin', isAdmin: true, permissions: {} }
      : { id: 796, name: 'photo-user', isAdmin: false, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
  next();
}

async function send(method, path, user = 'user') {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: { 'x-test-user': user } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const app = express();
  app.use(express.json());
  setupVehiclePhotoRoutes(app, authenticateToken, passThrough);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

describe('véhicules — photos', () => {
  it('liste les photos disponibles', async () => {
    const list = await send('GET', '/api/vehicle-photos');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.body.photos));
  });

  it('réserve la suppression aux administrateurs et valide le nom', async () => {
    const forbidden = await send('DELETE', '/api/vehicle-photos/photo-test.jpg', 'user');
    assert.equal(forbidden.status, 403);

    const invalid = await send('DELETE', '/api/vehicle-photos/photo..smoke.jpg', 'admin');
    assert.equal(invalid.status, 400);

    const missing = await send('DELETE', '/api/vehicle-photos/absent-smoke-xyz.jpg', 'admin');
    assert.equal(missing.status, 404);
  });
});
