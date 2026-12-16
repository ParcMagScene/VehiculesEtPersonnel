#!/usr/bin/env node
/**
 * Tests API — surveillance des chemins d'enregistrement.
 *
 * Un chemin peut disparaître du proxy MediaMTX sans que l'API le sache :
 * l'enregistrement s'arrête sans bruit. Le chemin peut aussi rester en place
 * avec `record=false` : même conséquence. La surveillance compare la liste
 * réelle du proxy aux chemins attendus et signale les deux cas.
 *
 * Le proxy est remplacé par un faux serveur local. Aucun accès réseau.
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.VIDEO_STREAM_PREFIX = 'dev';
delete process.env.MEDIAMTX_USER;
delete process.env.MEDIAMTX_PASSWORD;
// Surveillance testée avec l'enregistrement actif (coupé par défaut).
process.env.VIDEO_ARCHIVE_ENABLED = 'true';

// Dossier d'archive isolé : le statut lit les fichiers réellement écrits.
const archiveRoot = await mkdtemp(join(tmpdir(), 'emag-watch-'));
process.env.VIDEO_ARCHIVE_DIR = archiveRoot;

// Chemins présents dans le faux proxy, avec leur état d'enregistrement.
let present = [
  { name: 'dev-cam-4-sub', record: true },
  { name: 'dev-cam-9', record: true },
];
// Réponse d'erreur à simuler (0 = pas d'erreur).
let failWith = 0;
let calls = 0;

let server;
let archive;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/v3/config/paths/list') {
      calls += 1;
      res.setHeader('Content-Type', 'application/json');
      if (failWith) {
        res.statusCode = failWith;
        res.end(JSON.stringify({ error: 'proxy en erreur' }));
        return;
      }
      res.end(JSON.stringify({ items: present, pageCount: 1 }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.MEDIAMTX_API_URL = `http://127.0.0.1:${server.address().port}`;
  archive = await import('../../apps/api/videoArchiveService.js');
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(archiveRoot, { recursive: true, force: true });
});

describe('missingArchivePaths — chemins d’enregistrement hors service', () => {
  it('signale les chemins attendus absents du proxy', async () => {
    const result = await archive.missingArchivePaths([4, 5]);

    assert.deepEqual(result.expected, ['dev-cam-4-sub', 'dev-cam-5-sub']);
    assert.deepEqual(result.missing, ['dev-cam-5-sub'], 'caméra 5 : enregistrement perdu');
    assert.deepEqual(result.notRecording, []);
  });

  it('signale un chemin présent dont record est false', async () => {
    // Le chemin existe encore, mais l'enregistrement est arrêté.
    present = [
      { name: 'dev-cam-4-sub', record: true },
      { name: 'dev-cam-5-sub', record: false },
    ];

    const result = await archive.missingArchivePaths([4, 5]);

    assert.deepEqual(result.missing, [], 'le chemin est bien présent dans le proxy');
    assert.deepEqual(result.notRecording, ['dev-cam-5-sub'], 'caméra 5 : enregistrement arrêté');

    present = [
      { name: 'dev-cam-4-sub', record: true },
      { name: 'dev-cam-9', record: true },
    ];
  });

  it('ne signale rien quand tous les chemins sont enregistrés', async () => {
    present = [
      { name: 'dev-cam-4-sub', record: true },
      { name: 'dev-cam-5-sub', record: true },
    ];

    const result = await archive.missingArchivePaths([4, 5]);

    assert.deepEqual(result.missing, []);
    assert.deepEqual(result.notRecording, []);

    present = [
      { name: 'dev-cam-4-sub', record: true },
      { name: 'dev-cam-9', record: true },
    ];
  });

  it('ne joint pas le proxy quand l’environnement n’enregistre pas', async () => {
    process.env.VIDEO_ARCHIVE_ENABLED = 'false';
    const before = calls;

    const result = await archive.missingArchivePaths([4, 5]);

    assert.deepEqual(result, { expected: [], missing: [], notRecording: [], stale: [] });
    assert.equal(calls, before, 'aucun appel au proxy : rien à surveiller');

    process.env.VIDEO_ARCHIVE_ENABLED = 'true';
  });

  it('échoue clairement quand le proxy refuse la liste', async () => {
    failWith = 503;
    await assert.rejects(() => archive.missingArchivePaths([4]), /HTTP 503/);
    failWith = 0;
  });
});

describe('archiveStatus — état de la surveillance', () => {
  it('montre un chemin arrêté et un chemin absent dans le statut', async () => {
    present = [
      { name: 'dev-cam-4-sub', record: true },
      { name: 'dev-cam-5-sub', record: false },
    ];

    // Le statut exige un fichier récent dans le dossier pour marquer « ok ».
    await mkdir(join(archiveRoot, 'dev-cam-4-sub'), { recursive: true });
    await writeFile(join(archiveRoot, 'dev-cam-4-sub', 'segment.mp4'), 'x');

    const status = await archive.archiveStatus([{ id: 4 }, { id: 5 }, { id: 6 }]);

    assert.equal(status.watch.expected, 3);
    assert.equal(status.watch.active, 1);
    assert.deepEqual(status.watch.missing, ['dev-cam-6-sub']);
    assert.deepEqual(status.watch.notRecording, ['dev-cam-5-sub']);
    assert.equal(status.watch.error, null);
    assert.deepEqual(
      status.paths.map((path) => path.state),
      ['ok', 'sans_enregistrement', 'absent'],
    );
  });
});
