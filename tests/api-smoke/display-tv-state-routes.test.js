#!/usr/bin/env node
/**
 * Tests API — état complet pour l'aperçu TV dans l'admin.
 *
 * Couvre le contrat HTTP extrait de displayRoutes.js :
 * - GET /api/display/tv-state.
 *
 * Les fichiers JSON et le logo sont rangés dans des dossiers temporaires.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const root = await mkdtemp(join(tmpdir(), 'emag-display-tvstate-'));
const dataDir = join(root, 'display-data');
const logoDir = join(root, 'display-logo');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(logoDir, { recursive: true });
await writeFile(join(logoDir, 'logo-test.png'), 'png', 'utf8');

const { default: db } = await import('../../apps/api/database.js');
const { setupDisplayTvStateRoutes } = await import('../../apps/api/display/tvStateRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'tvstate-test', isAdmin: true, permissions: {} };
  next();
}

function cleanTvTitle(task) {
  return task.title || '-';
}

let server;
let baseUrl;

async function getTvState() {
  const res = await fetch(`${baseUrl}/api/display/tv-state`);
  return { status: res.status, body: await res.json().catch(() => null) };
}

function currentDaySlot() {
  const now = new Date();
  const days = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const day = days[now.getDay()];
  const hh = now.getHours();
  const mm = now.getMinutes();
  let slot = 'soir';
  if (hh >= 6 && (hh < 9 || (hh === 9 && mm < 30))) slot = 'matin';
  else if ((hh === 9 && mm >= 30) || (hh >= 10 && hh < 12)) slot = 'matinee';
  else if (hh >= 12 && hh < 13) slot = 'midi';
  else if (hh >= 13 && hh < 18) slot = 'apres_midi';
  return { day, slot };
}

before(async () => {
  const app = express();
  app.use(express.json());
  setupDisplayTvStateRoutes(app, authenticateToken, {
    cleanTvTitle,
    displayDataDir: dataDir,
    logoDir,
  });
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('display — état TV admin (tv-state)', () => {
  it('retourne la forme complète avec les valeurs par défaut', async () => {
    const { status, body } = await getTvState();
    assert.equal(status, 200);
    assert.equal(body.config.primaryColor, '#00e1ff');
    assert.equal(body.config.secondaryColor, '#000000');
    assert.equal(body.config.eventBgColor, '#000000');
    assert.equal(body.config.eventTextColor, '#ffffff');
    assert.equal(body.config.fontFamily, 'Arial, sans-serif');
    assert.equal(body.config.showWeather, false);
    assert.equal(body.config.autoScroll, true);
    assert.equal(body.welcomeMessage, 'Bienvenue !');
    assert.ok(Array.isArray(body.colorRules));
    assert.ok(Array.isArray(body.iconRules));
    assert.ok(Array.isArray(body.displayMessages));
    assert.ok(Array.isArray(body.events));
    assert.ok(Array.isArray(body.completedEvents));
    assert.equal(body.logoUrl, '/display-logo/logo-test.png');
    assert.deepEqual(body.sneakyPhoto, { active: false });
    assert.equal(typeof body.sonos, 'object');
    assert.equal(body.sonos.playing, false);
  });

  it('reflète apparence, message d’accueil, messages actifs et événements terminés', async () => {
    db.prepare(
      `INSERT INTO display_config (key, value) VALUES ('primaryColor', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(JSON.stringify('#123456'));
    db.prepare(
      `INSERT INTO display_config (key, value) VALUES ('showWeather', 'true')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run();

    const { day, slot } = currentDaySlot();
    db.prepare(
      `INSERT INTO display_welcome_messages (day, slot, message) VALUES (?, ?, ?)
       ON CONFLICT(day, slot) DO UPDATE SET message = excluded.message`,
    ).run(day, slot, 'Message accueil test');

    db.prepare(
      `INSERT INTO display_messages (title, body, priority, is_active)
       VALUES ('Annonce test tv-state', 'Corps', 'high', 1)`,
    ).run();

    const todayISO = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
    db.prepare(
      'INSERT OR IGNORE INTO display_completed_events (event_id, event_date) VALUES (?, ?)',
    ).run('evt-test-tv-state', todayISO);

    const { status, body } = await getTvState();
    assert.equal(status, 200);
    assert.equal(body.config.primaryColor, '#123456');
    assert.equal(body.config.showWeather, true);
    assert.equal(body.welcomeMessage, 'Message accueil test');
    assert.ok(
      body.displayMessages.some(
        (m) => m.title === 'Annonce test tv-state' && m.priority === 'high',
      ),
    );
    assert.ok(body.completedEvents.includes('evt-test-tv-state'));
  });

  it('applique le message furtif et la photo furtive en priorité', async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    await writeFile(
      join(dataDir, 'sneaky-message.json'),
      JSON.stringify({ active: true, message: 'Message furtif prioritaire', expiresAt: future }),
      'utf8',
    );
    await writeFile(
      join(dataDir, 'sneaky-photo.json'),
      JSON.stringify({
        active: true,
        path: '/display-sneaky/photo.jpg',
        expiresAt: future,
      }),
      'utf8',
    );

    const { status, body } = await getTvState();
    assert.equal(status, 200);
    assert.equal(body.welcomeMessage, 'Message furtif prioritaire');
    assert.deepEqual(body.sneakyPhoto, {
      active: true,
      path: '/display-sneaky/photo.jpg',
      photos: ['/display-sneaky/photo.jpg'],
    });
  });
});
