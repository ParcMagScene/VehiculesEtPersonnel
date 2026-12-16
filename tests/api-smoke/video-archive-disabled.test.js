#!/usr/bin/env node
/**
 * Tests API — un seul environnement enregistre l'archive.
 *
 * DEV et PROD partagent un MediaMTX et les mêmes caméras : sans réglage, les
 * deux enregistrent le même sous-flux et le disque porte deux copies.
 * `VIDEO_ARCHIVE_ENABLED=false` coupe l'enregistrement de l'environnement qui
 * ne doit pas archiver, sans toucher aux fichiers déjà écrits.
 *
 * Le proxy est remplacé par un faux serveur local. Aucun accès réseau.
 */

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.VIDEO_STREAM_PREFIX = 'dev';
process.env.VIDEO_ARCHIVE_ENABLED = 'false';
delete process.env.MEDIAMTX_USER;
delete process.env.MEDIAMTX_PASSWORD;

const root = await mkdtemp(join(tmpdir(), 'emag-archive-off-'));
process.env.VIDEO_ARCHIVE_DIR = root;

// Chemins reçus par le faux proxy, dans l'ordre.
const written = [];
let server;
let archive;

before(async () => {
  server = http.createServer((req, res) => {
    const json = (value, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(value));
    };
    const match = /^\/v3\/config\/paths\/(get|add|patch)\/(.+)$/.exec(
      new URL(req.url, 'http://127.0.0.1').pathname,
    );
    if (!match) return json({ error: 'inconnu' }, 404);
    const [, action, name] = match;
    if (action === 'get') return json({ error: 'path configuration not found' }, 404);
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      written.push({ name, config: body ? JSON.parse(body) : {} });
      json({});
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.MEDIAMTX_API_URL = `http://127.0.0.1:${server.address().port}`;
  archive = await import('../../apps/api/videoArchiveService.js');
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('archiveRecordingEnabled — un seul environnement archive', () => {
  it('est coupé par défaut, s’active avec true', () => {
    assert.equal(archive.archiveRecordingEnabled(), false, 'VIDEO_ARCHIVE_ENABLED=false');

    delete process.env.VIDEO_ARCHIVE_ENABLED;
    assert.equal(archive.archiveRecordingEnabled(), false, 'sans réglage : enregistrement coupé');

    process.env.VIDEO_ARCHIVE_ENABLED = 'true';
    assert.equal(archive.archiveRecordingEnabled(), true, 'VIDEO_ARCHIVE_ENABLED=true');

    process.env.VIDEO_ARCHIVE_ENABLED = 'false';
  });

  it('déclare le chemin en lecture seule quand l’enregistrement est coupé', async () => {
    const ok = await archive.ensureArchivePath({ id: 3 }, 'rtsp://cam/3');

    assert.equal(ok, true);
    const path = written.find((w) => w.name === 'dev-cam-3-sub');
    assert.ok(path, 'chemin préfixé déclaré');
    assert.equal(path.config.record, false, 'aucun enregistrement dans cet environnement');
    assert.equal(
      path.config.sourceOnDemand,
      true,
      'source non tirée : la caméra n’est pas sollicitée pour rien',
    );
  });

  it('enregistre quand le réglage vaut true', async () => {
    process.env.VIDEO_ARCHIVE_ENABLED = 'true';

    await archive.ensureArchivePath({ id: 4 }, 'rtsp://cam/4');

    const path = written.find((w) => w.name === 'dev-cam-4-sub');
    assert.ok(path, 'chemin préfixé déclaré');
    assert.equal(path.config.record, true, 'environnement qui archive');
    assert.equal(path.config.sourceOnDemand, false, 'enregistrement continu');
    assert.match(String(path.config.recordDeleteAfter), /^\d+h$/, 'conservation conservee');

    process.env.VIDEO_ARCHIVE_ENABLED = 'false';
  });
});
