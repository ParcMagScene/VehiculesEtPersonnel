#!/usr/bin/env node
/**
 * Tests API — archive des segments : chemin préfixé et ancien dossier.
 *
 * MediaMTX nomme le dossier d'enregistrement avec le nom du chemin, et exige
 * `%path` dans `recordPath`. Le chemin est donc préfixé comme les autres
 * (`dev-cam-<id>-sub`). Les segments écrits avant sont dans l'ancien dossier
 * `cam-<id>-sub` : un chemin sans enregistrement le rend lisible.
 *
 * Le proxy est remplacé par un faux serveur local. Aucun accès réseau externe,
 * aucune vidéo lue.
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.VIDEO_STREAM_PREFIX = 'dev';
delete process.env.MEDIAMTX_USER;
delete process.env.MEDIAMTX_PASSWORD;
// Enregistrement coupé par défaut : ce test active le chemin d'enregistrement.
process.env.VIDEO_ARCHIVE_ENABLED = 'true';

const root = await mkdtemp(join(tmpdir(), 'emag-archive-'));
process.env.VIDEO_ARCHIVE_DIR = root;

// Chemins déjà déclarés dans le faux proxy.
const configured = new Map();
// Segments rendus par le serveur de relecture, par nom de chemin.
const segments = new Map();
const added = [];
const deleted = [];

let server;
let archive;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (value, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(value));
    };

    if (url.pathname === '/list') {
      const name = url.searchParams.get('path');
      if (!configured.has(name)) return json({ error: `path '${name}' is not configured` }, 400);
      const list = segments.get(name) || [];
      // Comme MediaMTX : chemin déclaré, aucun segment dans la plage.
      if (!list.length) return json({ error: 'no recording segments found' }, 404);
      return json(list);
    }
    if (url.pathname === '/get') {
      if (!segments.has(url.searchParams.get('path'))) return json({ error: 'absent' }, 404);
      res.statusCode = 200;
      return res.end('segment');
    }
    const match = url.pathname.match(/^\/v3\/config\/paths\/(get|add|patch|delete)\/(.+)$/);
    if (!match) return json({ error: 'inconnu' }, 404);
    const [, action, name] = match;

    if (action === 'get') {
      if (!configured.has(name)) return json({ error: 'path configuration not found' }, 404);
      return json(configured.get(name));
    }
    if (action === 'delete') {
      deleted.push(name);
      configured.delete(name);
      return json({});
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const config = body ? JSON.parse(body) : {};
      added.push({ name, config });
      configured.set(name, { name, ...config });
      json({});
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  // Lues au chargement du module : à poser avant l'import.
  process.env.MEDIAMTX_API_URL = base;
  process.env.MEDIAMTX_PLAYBACK_URL = base;
  archive = await import('../../apps/api/videoArchiveService.js');
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('videoArchiveService — chemin d’enregistrement préfixé', () => {
  it('préfixe le chemin et garde l’ancien nom', () => {
    assert.equal(archive.archiveStreamName(7), 'dev-cam-7-sub');
    assert.equal(archive.legacyArchiveStreamName(7), 'cam-7-sub');
    assert.equal(archive.archiveDirForName('dev-cam-7-sub'), join(root, 'dev-cam-7-sub'));
  });

  it('enregistre sur le chemin préfixé et déclare l’ancien en lecture seule', async () => {
    // Ancien dossier présent sur le disque, chemin absent du proxy.
    await mkdir(join(root, 'cam-7-sub'), { recursive: true });
    await writeFile(join(root, 'cam-7-sub', '2026-12-12_10-00-00-000001.mp4'), 'ancien');

    const ok = await archive.ensureArchivePath({ id: 7 }, 'rtsp://cam/7');

    assert.equal(ok, true);
    const recording = added.find((a) => a.name === 'dev-cam-7-sub');
    assert.ok(recording, 'chemin préfixé créé');
    assert.equal(recording.config.record, true);
    assert.match(recording.config.recordPath, /%path/);

    const readOnly = added.find((a) => a.name === 'cam-7-sub');
    assert.ok(readOnly, 'ancien chemin déclaré');
    assert.equal(readOnly.config.record, false, 'ancien dossier : lecture seule');
    assert.equal(readOnly.config.sourceOnDemand, true);
  });

  it('repasse en lecture seule un ancien chemin qui enregistre encore', async () => {
    // Ancien chemin créé avant le préfixe, ou remis en enregistrement par
    // l'ancien code de l'autre environnement : il doublerait l'enregistrement.
    configured.set('cam-9-sub', { name: 'cam-9-sub', record: true, source: 'rtsp://cam/9' });
    await mkdir(join(root, 'cam-9-sub'), { recursive: true });

    const result = await archive.ensureArchiveReadPath(9, 'rtsp://cam/9');
    assert.deepEqual(result, { created: false, exists: true, patched: true });
    const patched = added.find((a) => a.name === 'cam-9-sub' && a.config.record === false);
    assert.ok(patched, 'enregistrement arrêté sur l’ancien nom');
    assert.equal(patched.config.sourceOnDemand, true, 'source non tirée pour rien');
    assert.equal(configured.get('cam-9-sub').record, false);

    // Deuxième passage : le chemin est déjà inactif, rien à refaire.
    const before = added.length;
    const again = await archive.ensureArchiveReadPath(9, 'rtsp://cam/9');
    assert.deepEqual(again, { created: false, exists: true });
    assert.equal(added.length, before, 'aucune écriture inutile');

    // La suppression d'une caméra ne retire jamais ce chemin partagé.
    await archive.removeArchivePath(9);
    assert.ok(!deleted.includes('cam-9-sub'), 'chemin partagé conservé');
    assert.ok(deleted.includes('dev-cam-9-sub'), 'chemin préfixé retiré');
  });

  it('relit l’ancien dossier quand le chemin préfixé est vide', async () => {
    segments.set('dev-cam-7-sub', []);
    segments.set('cam-7-sub', [
      { start: '2026-12-12T10:00:00Z', duration: 60, url: 'http://proxy/get?x=1' },
    ]);

    const list = await archive.listArchiveSegments(7, '2026-12-12');
    assert.equal(list.available, true);
    assert.equal(list.streamName, 'cam-7-sub');
    assert.equal(list.segments.length, 1);

    const res = await archive.openArchiveSegment(7, '2026-12-12T10:00:00Z', 60);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'segment');
  });

  it('garde la date disponible quand le chemin déclaré est vide', async () => {
    // Chemin déclaré, aucun segment pour cette date : le proxy répond 404
    // comme MediaMTX. La date est vide, mais elle existe.
    configured.set('dev-cam-8-sub', { name: 'dev-cam-8-sub', record: true });
    configured.set('cam-8-sub', { name: 'cam-8-sub', record: false });
    segments.set('dev-cam-8-sub', []);
    segments.set('cam-8-sub', []);

    const list = await archive.listArchiveSegments(8, '2026-12-13');
    assert.equal(list.available, true);
    assert.deepEqual(list.segments, []);
    assert.equal(list.streamName, 'dev-cam-8-sub');
  });

  it('annonce indisponible quand aucun chemin ne répond', async () => {
    // Camera jamais archivee : aucun chemin declare, le proxy repond 400.
    configured.delete('dev-cam-8-sub');
    configured.delete('cam-8-sub');
    const list = await archive.listArchiveSegments(8, '2026-12-13');
    assert.equal(list.available, false);
    assert.deepEqual(list.segments, []);
  });

  it('supprime le dossier préfixé et garde l’ancien, partagé avec PROD', async () => {
    await mkdir(join(root, 'dev-cam-7-sub'), { recursive: true });
    const result = await archive.removeArchiveFiles(7);

    assert.equal(result.removed, true);
    assert.deepEqual(result.dirs, ['dev-cam-7-sub']);
    assert.deepEqual(result.kept, ['cam-7-sub'], 'dossier commun : conservé');
    assert.equal(existsSync(join(root, 'dev-cam-7-sub')), false);
    assert.equal(existsSync(join(root, 'cam-7-sub')), true);
  });

  it('supprime l’ancien dossier quand aucun préfixe n’est configuré', async () => {
    // Sans préfixe, un seul environnement : le dossier n'est pas partagé.
    process.env.VIDEO_STREAM_PREFIX = '';
    await mkdir(join(root, 'cam-11-sub'), { recursive: true });

    const result = await archive.removeArchiveFiles(11);

    assert.equal(result.removed, true);
    assert.deepEqual(result.dirs, ['cam-11-sub']);
    assert.deepEqual(result.kept, []);
    assert.equal(existsSync(join(root, 'cam-11-sub')), false);

    process.env.VIDEO_STREAM_PREFIX = 'dev';
  });
});
