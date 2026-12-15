#!/usr/bin/env node
/**
 * Tests — duels TetriMag : abandon/forfait et expiration serveur.
 *
 * Un duel en cours ou une invitation en attente ne doit jamais bloquer
 * les deux joueurs indéfiniment.
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import db from '../apps/api/database.js';
import {
  INVITE_TTL_MS,
  MAGTRIS_LEVELS,
  MATCH_TTL_MS,
  setupMagtrisRoutes,
} from '../apps/api/magtrisRoutes.js';

const USERS = {
  alice: { id: 9101, name: 'Alice Test' },
  bob: { id: 9102, name: 'Bob Test' },
};

let server;
let baseUrl;

function authenticateToken(req, res, next) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/, '');
  const user = USERS[token];
  if (!user) return res.status(401).json({ error: 'Token manquant' });
  req.user = { ...user, isAdmin: true, permissions: {} };
  return next();
}

function requireAdmin(_req, _res, next) {
  next();
}

async function call(method, path, { as, body } = {}) {
  const headers = {};
  if (as) headers.authorization = `Bearer ${as}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function createMatch(as, opponentId = USERS.bob.id, level = 'vl') {
  return call('POST', '/api/magtris/matches', { as, body: { opponentId, level } });
}

async function startMatch(host = 'alice', guest = 'bob') {
  const created = await createMatch(host, USERS[guest].id);
  assert.equal(created.status, 201);
  const accepted = await call('POST', `/api/magtris/matches/${created.body.match.id}/accept`, {
    as: guest,
  });
  assert.equal(accepted.status, 200);
  return created.body.match.id;
}

before(async () => {
  const insertUser = db.prepare(
    `INSERT OR REPLACE INTO users (id, email, name, password_hash, is_admin, permissions)
     VALUES (?, ?, ?, ?, 1, '{}')`,
  );
  for (const [key, user] of Object.entries(USERS)) {
    insertUser.run(user.id, `${key}@magtris.test.local`, user.name, 'not-a-real-hash');
  }
  db.exec('DELETE FROM magtris_matches');
  const app = express();
  app.use(express.json());
  setupMagtrisRoutes(app, authenticateToken, requireAdmin);
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.exec('DELETE FROM magtris_matches');
});

beforeEach(() => {
  db.exec('DELETE FROM magtris_matches');
});

describe('TetriMag — duels bloques', () => {
  it('donne la victoire a l adversaire quand un joueur abandonne un duel', async () => {
    const id = await startMatch('alice', 'bob');

    const cancelled = await call('POST', `/api/magtris/matches/${id}/cancel`, { as: 'alice' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.match.status, 'finished');
    assert.equal(cancelled.body.match.winnerId, USERS.bob.id);

    // Les deux joueurs sont liberes et peuvent relancer un duel.
    const next = await createMatch('bob', USERS.alice.id);
    assert.equal(next.status, 201);
    assert.equal(next.body.match.status, 'pending');
  });

  it('expire cote serveur un duel en cours sans activite', async () => {
    const id = await startMatch('alice', 'bob');
    const staleMinutes = Math.ceil(MATCH_TTL_MS / 60000) + 1;
    db.prepare("UPDATE magtris_matches SET updated_at = datetime('now', ?) WHERE id = ?").run(
      `-${staleMinutes} minutes`,
      id,
    );

    const polled = await call('GET', `/api/magtris/matches/${id}`, { as: 'alice' });
    assert.equal(polled.status, 200);
    assert.equal(polled.body.match.status, 'finished');
    assert.equal(polled.body.match.winnerId, null, 'un duel abandonne n a pas de vainqueur');

    const running = await call('GET', '/api/magtris/matches', { as: 'bob' });
    assert.deepEqual(running.body.matches, []);

    const next = await createMatch('alice', USERS.bob.id);
    assert.equal(next.status, 201);
  });

  it('l hote qui attend voit l invitation expiree et les joueurs sont liberes', async () => {
    const created = await createMatch('alice', USERS.bob.id);
    assert.equal(created.status, 201);
    const id = created.body.match.id;
    const staleMinutes = Math.ceil(INVITE_TTL_MS / 60000) + 1;
    db.prepare("UPDATE magtris_matches SET created_at = datetime('now', ?) WHERE id = ?").run(
      `-${staleMinutes} minutes`,
      id,
    );

    const polled = await call('GET', `/api/magtris/matches/${id}`, { as: 'alice' });
    assert.equal(polled.body.match.status, 'expired');

    const refused = await call('POST', `/api/magtris/matches/${id}/accept`, { as: 'bob' });
    assert.equal(refused.status, 409);

    const next = await createMatch('bob', USERS.alice.id);
    assert.equal(next.status, 201);
  });

  it('fixe une echeance serveur commune aux deux joueurs a l acceptation', async () => {
    const created = await createMatch('alice', USERS.bob.id);
    const id = created.body.match.id;
    assert.equal(created.body.match.deadlineAt, null);

    const accepted = await call('POST', `/api/magtris/matches/${id}/accept`, { as: 'bob' });
    assert.equal(accepted.status, 200);
    const level = MAGTRIS_LEVELS.find((item) => item.id === 'vl');
    assert.ok(accepted.body.match.startedAt, 'date de debut serveur');
    assert.ok(accepted.body.match.deadlineAt, 'echeance serveur');
    assert.ok(
      accepted.body.match.remainingMs > (level.timeLimit - 5) * 1000 &&
        accepted.body.match.remainingMs <= level.timeLimit * 1000,
      `remainingMs=${accepted.body.match.remainingMs}`,
    );

    const stored = db
      .prepare('SELECT started_at, deadline_at FROM magtris_matches WHERE id = ?')
      .get(id);
    assert.ok(stored.started_at);
    assert.ok(stored.deadline_at);

    const polled = await call('GET', `/api/magtris/matches/${id}`, { as: 'alice' });
    assert.equal(polled.body.match.deadlineAt, accepted.body.match.deadlineAt);
    assert.ok(polled.body.match.remainingMs > 0);
  });

  it('refuse la progression apres l echeance et ferme le duel', async () => {
    const id = await startMatch('alice', 'bob');
    db.prepare(
      "UPDATE magtris_matches SET deadline_at = datetime('now', '-1 second') WHERE id = ?",
    ).run(id);

    const refused = await call('POST', `/api/magtris/matches/${id}/progress`, {
      as: 'alice',
      body: { rowsLoaded: 2 },
    });
    assert.equal(refused.status, 409);

    const polled = await call('GET', `/api/magtris/matches/${id}`, { as: 'bob' });
    assert.equal(polled.body.match.status, 'finished');
    assert.equal(polled.body.match.winnerId, null);

    const history = await call('GET', '/api/magtris/matches/history', { as: 'alice' });
    assert.equal(history.body.matches[0].winnerId, null);

    const next = await createMatch('bob', USERS.alice.id);
    assert.equal(next.status, 201);
  });

  it('liste le statut pending puis playing pour la meme invitation', async () => {
    const created = await createMatch('alice', USERS.bob.id);
    const id = created.body.match.id;

    const pending = await call('GET', '/api/magtris/matches', { as: 'bob' });
    assert.equal(pending.status, 200);
    assert.ok(pending.body.matches.some((item) => item.id === id && item.status === 'pending'));

    const accepted = await call('POST', `/api/magtris/matches/${id}/accept`, { as: 'bob' });
    assert.equal(accepted.status, 200);

    const playing = await call('GET', '/api/magtris/matches', { as: 'bob' });
    assert.ok(playing.body.matches.some((item) => item.id === id && item.status === 'playing'));
  });

  it('annule une invitation en attente et libere les deux joueurs', async () => {
    const created = await createMatch('alice', USERS.bob.id);
    const id = created.body.match.id;

    const cancelled = await call('POST', `/api/magtris/matches/${id}/cancel`, { as: 'alice' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.match.status, 'finished');
    assert.equal(cancelled.body.match.winnerId, null);

    const next = await createMatch('bob', USERS.alice.id);
    assert.equal(next.status, 201);
  });
});
