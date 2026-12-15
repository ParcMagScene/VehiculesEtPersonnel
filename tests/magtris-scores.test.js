#!/usr/bin/env node
/**
 * Tests — TetriMag : classement, bornes des scores et progression, remise à zéro.
 */

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import express from 'express';

import db from '../apps/api/database.js';
import { MAGTRIS_LEVELS, setupMagtrisRoutes } from '../apps/api/magtrisRoutes.js';

const USERS = {
  alice: { id: 9201, name: 'Alice Test' },
  bob: { id: 9202, name: 'Bob Test' },
  carol: { id: 9203, name: 'Carol Test' },
  dave: { id: 9204, name: 'Dave Test' },
  erin: { id: 9205, name: 'Erin Test' },
  frank: { id: 9206, name: 'Frank Test' },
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

const postScore = (as, payload) =>
  call('POST', '/api/magtris/scores', {
    as,
    body: {
      level: 'vl',
      rowsLoaded: 6,
      completed: true,
      mode: 'solo',
      durationMs: 40000,
      ...payload,
    },
  });

async function startMatch(host = 'alice', guest = 'bob') {
  const created = await call('POST', '/api/magtris/matches', {
    as: host,
    body: { opponentId: USERS[guest].id, level: 'vl' },
  });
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
    insertUser.run(user.id, `${key}@magtris-scores.test.local`, user.name, 'not-a-real-hash');
  }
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
  db.exec('DELETE FROM magtris_scores; DELETE FROM magtris_matches');
  db.prepare("UPDATE magtris_settings SET settings = '{}' WHERE id = 1").run();
});

beforeEach(() => {
  db.exec('DELETE FROM magtris_scores; DELETE FROM magtris_matches');
  db.prepare("UPDATE magtris_settings SET settings = '{}' WHERE id = 1").run();
});

describe('TetriMag — scores et classement', () => {
  it('refuse un score ou des lignes hors limites pour le vehicule', async () => {
    const level = MAGTRIS_LEVELS.find((item) => item.id === 'vl');
    const maxBaseScore = level.cols * level.rows * 5 + level.rows * 100;
    const maxScore = maxBaseScore * 2;

    for (const payload of [
      { score: maxScore + 1 },
      { score: -1 },
      { score: 'abc' },
      { rowsLoaded: level.rows + 1 },
      { rowsLoaded: -1 },
    ]) {
      const refused = await postScore('alice', payload);
      assert.equal(refused.status, 400, JSON.stringify(payload));
      assert.ok(refused.body?.error);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM magtris_scores').get().total, 0);

    const accepted = await postScore('alice', { score: maxScore, rowsLoaded: level.rows });
    assert.equal(accepted.status, 200);
    const stored = db.prepare('SELECT * FROM magtris_scores WHERE user_id = ?').get(USERS.alice.id);
    assert.equal(stored.score, maxScore);
    assert.equal(stored.rows_loaded, level.target);
    assert.equal(stored.completed, 1);
  });

  it('garde un seul meilleur score par joueur dans le classement', async () => {
    await postScore('alice', { score: 300 });
    await postScore('alice', { score: 700 });
    await postScore('alice', { score: 500 });
    await postScore('bob', { score: 600 });
    await postScore('carol', { score: 400 });
    await postScore('dave', { score: 250, rowsLoaded: 4, completed: false });
    await postScore('erin', { score: 200, rowsLoaded: 3, completed: false });
    await postScore('frank', { score: 150, rowsLoaded: 2, completed: false });

    const result = await call('GET', '/api/magtris/leaderboard?mode=solo', { as: 'alice' });
    assert.equal(result.status, 200);
    const rows = result.body.leaderboard.vl;
    assert.equal(rows.length, 5);
    assert.deepEqual(
      rows.map((row) => row.userId),
      [USERS.alice.id, USERS.bob.id, USERS.carol.id, USERS.dave.id, USERS.erin.id],
    );
    assert.deepEqual(
      rows.map((row) => row.score),
      [700, 600, 400, 250, 200],
    );
    assert.equal(rows[0].name, 'Alice Test');
    assert.equal(new Set(rows.map((row) => row.userId)).size, rows.length);
  });
});

describe('TetriMag — progression en duel', () => {
  it('refuse une progression trop rapide ou hors limites', async () => {
    const id = await startMatch('alice', 'bob');
    const level = MAGTRIS_LEVELS.find((item) => item.id === 'vl');

    const tooFast = await call('POST', `/api/magtris/matches/${id}/progress`, {
      as: 'alice',
      body: { rowsLoaded: level.target },
    });
    assert.equal(tooFast.status, 400);

    const outOfRange = await call('POST', `/api/magtris/matches/${id}/progress`, {
      as: 'alice',
      body: { rowsLoaded: level.rows + 1 },
    });
    assert.equal(outOfRange.status, 400);

    const match = db.prepare('SELECT * FROM magtris_matches WHERE id = ?').get(id);
    assert.equal(match.status, 'playing');
    assert.equal(match.host_rows, 0);
    assert.equal(match.winner_id, null);
  });

  it('accepte la progression quand le temps de jeu ecoule est suffisant', async () => {
    const id = await startMatch('alice', 'bob');
    const level = MAGTRIS_LEVELS.find((item) => item.id === 'vl');

    const early = await call('POST', `/api/magtris/matches/${id}/progress`, {
      as: 'alice',
      body: { rowsLoaded: 1 },
    });
    assert.equal(early.status, 200);
    assert.equal(early.body.match.hostRows, 1);

    db.prepare(
      "UPDATE magtris_matches SET started_at = datetime('now', '-10 seconds') WHERE id = ?",
    ).run(id);
    const win = await call('POST', `/api/magtris/matches/${id}/progress`, {
      as: 'alice',
      body: { rowsLoaded: level.target },
    });
    assert.equal(win.status, 200);
    assert.equal(win.body.match.status, 'finished');
    assert.equal(win.body.match.winnerId, USERS.alice.id);
  });
});

describe('TetriMag — remise a zero', () => {
  it('efface scores, classements et duels sans toucher aux reglages', async () => {
    const settings = {
      phrases: ['Phrase test'],
      replies: ['Réponse test'],
      options: { gravityMs: 750, extraSeconds: 15, publicAccess: false },
    };
    db.prepare('UPDATE magtris_settings SET settings = ? WHERE id = 1').run(
      JSON.stringify(settings),
    );

    await postScore('alice', { score: 300 });
    await postScore('bob', { score: 450 });
    const created = await call('POST', '/api/magtris/matches', {
      as: 'alice',
      body: { opponentId: USERS.bob.id, level: 'vl' },
    });
    assert.equal(created.status, 201);

    const reset = await call('POST', '/api/magtris/reset', { as: 'alice' });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.ok, true);
    assert.equal(reset.body.deleted, 2);
    assert.equal(reset.body.deletedMatches, 1);

    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM magtris_scores').get().total, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM magtris_matches').get().total, 0);

    const state = await call('GET', '/api/magtris/state', { as: 'alice' });
    assert.deepEqual(state.body.best, {});
    assert.deepEqual(state.body.completedIds, []);
    assert.deepEqual(state.body.unlocked, ['vl']);

    const board = await call('GET', '/api/magtris/leaderboard', { as: 'alice' });
    assert.deepEqual(board.body.leaderboard.vl, []);
    const history = await call('GET', '/api/magtris/matches/history', { as: 'alice' });
    assert.deepEqual(history.body.matches, []);

    const storedSettings = JSON.parse(
      db.prepare('SELECT settings FROM magtris_settings WHERE id = 1').get().settings,
    );
    assert.deepEqual(storedSettings, settings);
  });
});
