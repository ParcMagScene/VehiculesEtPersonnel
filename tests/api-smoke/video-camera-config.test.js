#!/usr/bin/env node
/**
 * Tests API — configuration du mot de passe RTSP d'une caméra.
 *
 * Vérifie le flux utilisé par la fiche « Paramètres → Gestion → Caméras vidéo » :
 * - l'identifiant réel et les drapeaux sont renvoyés, jamais le secret ni l'URL ;
 * - un mot de passe vide conserve le secret existant ;
 * - un nouveau mot de passe remplace le précédent ;
 * - une URL/identifiant vides ne sont pas écrasés par le formulaire.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

// Ce fichier ouvre sa propre base : toujours en mémoire, jamais la base DEV.
process.env.NODE_ENV = 'test';
// Évite de toucher au MediaMTX de développement lors de la purge des paths.
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupVideoRoutes } = await import('../../apps/api/videoRoutes.js');
const { decryptPassword, encryptPassword } = await import('../../apps/api/videoProxyService.js');

const ADMIN = { id: 401, name: 'video-admin', isAdmin: true, permissions: {} };
const STANDARD = { id: 402, name: 'video-user', isAdmin: false, permissions: {} };

let server;
let baseUrl;
let cameraId;
const OLD_PASSWORD = 'ancien-secret';
const OLD_URL =
  'rtsp://888888:ancien-secret@192.168.205.10:554/cam/realmonitor?channel=1&subtype=0';

function authenticateToken(req, _res, next) {
  req.user = req.get('x-test-user') === 'admin' ? { ...ADMIN } : { ...STANDARD };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) {
    return res.status(403).json({ error: 'Accès refusé' });
  }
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
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const result = db
    .prepare(
      `INSERT INTO cameras
        (name, brand, ip, rtsp_url, username, password_encrypted, enabled, channel)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'NVR canal test',
      'Dahua',
      '192.168.205.10',
      OLD_URL,
      '888888',
      encryptPassword(OLD_PASSWORD),
      0,
      1,
    );
  cameraId = Number(result.lastInsertRowid);

  const app = express();
  app.use(express.json());
  setupVideoRoutes(app, authenticateToken, requireAdmin);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('configuration caméra — projection sans secret', () => {
  it('renvoie username et les drapeaux, sans URL ni mot de passe chiffré', async () => {
    const { status, body } = await send('admin', 'GET', '/api/video/cameras');
    assert.equal(status, 200);

    const camera = body.find((item) => item.id === cameraId);
    assert.ok(camera);
    assert.equal(camera.username, '888888');
    assert.equal(camera.has_password, true);
    assert.equal(camera.has_custom_rtsp_url, true);
    assert.equal(camera.rtsp_url, undefined);
    assert.equal(camera.password_encrypted, undefined);
  });

  it('réserve la fiche détaillée aux administrateurs', async () => {
    const { status } = await send('standard', 'GET', `/api/video/cameras/${cameraId}`);
    assert.equal(status, 403);
  });

  it('renvoie la fiche détaillée admin avec les drapeaux', async () => {
    const { status, body } = await send('admin', 'GET', `/api/video/cameras/${cameraId}`);
    assert.equal(status, 200);
    assert.equal(body.username, '888888');
    assert.equal(body.has_password, true);
    assert.equal(body.has_custom_rtsp_url, true);
    assert.equal(body.rtsp_url, undefined);
  });
});

describe('configuration caméra — mot de passe', () => {
  it('conserve le secret, l’identifiant et l’URL quand les champs sont vides', async () => {
    const { status, body } = await send('admin', 'PUT', `/api/video/cameras/${cameraId}`, {
      name: 'NVR canal test',
      ip: '192.168.205.10',
      username: '',
      password: '',
      rtsp_url: '',
    });
    assert.equal(status, 200);
    assert.equal(body.username, '888888');
    assert.equal(body.has_password, true);
    assert.equal(body.rtsp_url, undefined);

    const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(cameraId);
    assert.equal(row.username, '888888');
    assert.equal(row.rtsp_url, OLD_URL);
    assert.equal(decryptPassword(row.password_encrypted), OLD_PASSWORD);
  });

  it('chiffre et remplace le mot de passe fourni', async () => {
    const newPassword = 'Nouveau$ecret42';
    const { status, body } = await send('admin', 'PUT', `/api/video/cameras/${cameraId}`, {
      name: 'NVR canal test',
      ip: '192.168.205.10',
      password: newPassword,
    });
    assert.equal(status, 200);
    assert.equal(body.has_password, true);
    assert.equal(body.rtsp_url, undefined);

    const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(cameraId);
    assert.equal(row.username, '888888');
    assert.equal(row.rtsp_url, OLD_URL);
    assert.equal(decryptPassword(row.password_encrypted), newPassword);
    assert.notEqual(row.password_encrypted, newPassword);
  });
});
