#!/usr/bin/env node
/**
 * Tests — authentification de l'acquittement d'alerte
 * POST /api/display/alerts/ack/:taskId.
 *
 * Le bug d'origine : `optionalTvToken || authenticateToken` évaluait à
 * `optionalTvToken` (premier opérande truthy), donc la route acceptait les
 * requêtes anonymes. Un jeton TV valide ou un JWT est désormais exigé.
 */

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import express from 'express';

import db from '../../apps/api/database.js';
import { setupTaskAlertRoutes } from '../../apps/api/taskAlertRoutes.js';

const TV_TOKEN = 'tv-token-0123456789abcdef';
const JWT = 'Bearer valid-token';
const USER_ID = 4242;

function authenticateToken(req, res, next) {
  if (req.headers.authorization === JWT) {
    req.user = { id: USER_ID, name: 'test', isAdmin: true, permissions: {} };
    return next();
  }
  return res.status(401).json({ error: 'Token manquant' });
}

function requireAdmin(_req, _res, next) {
  next();
}

async function ack(taskId, headers = {}) {
  const app = express();
  app.use(express.json());
  setupTaskAlertRoutes(app, authenticateToken, requireAdmin);
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/display/alerts/ack/${taskId}`, {
      method: 'POST',
      headers,
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const ackRow = (taskId) =>
  db.prepare('SELECT task_id, acked_by FROM task_alert_acks WHERE task_id = ?').get(taskId);

before(() => {
  db.exec(`CREATE TABLE IF NOT EXISTS task_alert_acks (
    task_id TEXT NOT NULL,
    event_date TEXT NOT NULL,
    acked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    acked_by INTEGER,
    PRIMARY KEY (task_id, event_date)
  )`);
  db.prepare('INSERT INTO display_screens (name, token, is_active) VALUES (?, ?, 1)').run(
    'Écran test',
    TV_TOKEN,
  );
});

describe('alerts/ack — authentification', () => {
  it('refuse une requête anonyme', async () => {
    const { status, body } = await ack('ack-anonyme');

    assert.equal(status, 401);
    assert.ok(body?.error);
    assert.equal(ackRow('ack-anonyme'), undefined);
  });

  it('refuse un jeton TV inconnu', async () => {
    const { status } = await ack('ack-jeton-inconnu', { 'x-tv-token': 'jeton-tv-inconnu-000000' });

    assert.equal(status, 403);
    assert.equal(ackRow('ack-jeton-inconnu'), undefined);
  });

  it('accepte un jeton TV valide sans acked_by', async () => {
    const { status, body } = await ack('ack-tv', { 'x-tv-token': TV_TOKEN });

    assert.equal(status, 200);
    assert.deepEqual(body, { success: true });
    const row = ackRow('ack-tv');
    assert.ok(row, 'acquittement enregistré');
    assert.equal(row.acked_by, null);
  });

  it('accepte un JWT et enregistre l’auteur', async () => {
    const { status } = await ack('ack-jwt', { authorization: JWT });

    assert.equal(status, 200);
    const row = ackRow('ack-jwt');
    assert.ok(row, 'acquittement enregistré');
    assert.equal(row.acked_by, USER_ID);
  });
});
