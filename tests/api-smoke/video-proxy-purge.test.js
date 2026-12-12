#!/usr/bin/env node
/**
 * Tests API — purge des paths orphelins au démarrage (videoProxyService).
 *
 * Une caméra supprimée avant le correctif de nettoyage laisse ses paths dans
 * MediaMTX, dont le chemin d'enregistrement `cam-<id>-sub`. La purge lancée au
 * chargement du module Vidéo doit retirer les chemins de son préfixe.
 *
 * Ce chemin d'enregistrement n'a pas de préfixe : DEV et PROD le partagent. La
 * purge ne doit donc pas le supprimer d'elle-même, seulement le signaler.
 *
 * Le proxy est remplacé par un faux serveur local : il rend une liste de
 * paths, et note les suppressions reçues. Aucun accès réseau externe.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';

// Le service lit ces variables au chargement du module : on les pose avant
// l'import dynamique.
process.env.NODE_ENV = 'test';
process.env.VIDEO_STREAM_PREFIX = 'dev';
delete process.env.MEDIAMTX_USER;
delete process.env.MEDIAMTX_PASSWORD;

// Liste rendue par le faux proxy. Les commentaires disent ce qu'on attend.
const PATHS = [
  'dev-cam-1', // caméra vivante : gardée
  'dev-cam-2', // caméra 2 supprimée : retirée
  'dev-playback-2', // relecture de la caméra 2 supprimée : retirée
  'cam-3-sub', // enregistrement de la caméra 3 supprimée : signalé seulement
  'cam-1-sub', // enregistrement de la caméra 1 vivante : gardé
  'prod-cam-4', // autre environnement : gardé
  'dev-camix-5', // nom inconnu : gardé
];

const deleted = [];
let server;
let purgeOrphanStreamPaths;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/v3/config/paths/list') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ items: PATHS.map((name) => ({ name })), pageCount: 1 }));
      return;
    }
    const prefix = '/v3/config/paths/delete/';
    if (req.method === 'DELETE' && req.url.startsWith(prefix)) {
      deleted.push(decodeURIComponent(req.url.slice(prefix.length)));
      res.setHeader('Content-Type', 'application/json');
      res.end('{}');
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.MEDIAMTX_API_URL = `http://127.0.0.1:${server.address().port}`;
  ({ purgeOrphanStreamPaths } = await import('../../apps/api/videoProxyService.js'));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('purgeOrphanStreamPaths — chemins laissés par les caméras supprimées', () => {
  it('ne retire que les chemins de son préfixe et signale l’archive partagée', async () => {
    process.env.VIDEO_STREAM_PREFIX = 'dev';
    deleted.length = 0;

    const result = await purgeOrphanStreamPaths([1]);

    assert.equal(result.scanned, PATHS.length);
    assert.deepEqual([...result.orphans].sort(), ['dev-cam-2', 'dev-playback-2']);
    assert.deepEqual([...result.removed].sort(), ['dev-cam-2', 'dev-playback-2']);
    assert.deepEqual(
      result.skipped,
      [{ streamName: 'cam-3-sub', cameraId: '3' }],
      'cam-3-sub appartient peut-être à PROD : il est signalé, pas supprimé',
    );
    assert.deepEqual(result.failed, []);
    assert.deepEqual([...deleted].sort(), ['dev-cam-2', 'dev-playback-2']);
  });

  it('retire cam-<id>-sub quand aucun préfixe n’est configuré', async () => {
    // Sans préfixe, un seul environnement : le nom d'archive ne peut pas être
    // celui de l'autre environnement.
    process.env.VIDEO_STREAM_PREFIX = '';
    deleted.length = 0;

    const result = await purgeOrphanStreamPaths([1]);

    assert.deepEqual(result.orphans, ['cam-3-sub']);
    assert.deepEqual(result.removed, ['cam-3-sub']);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(deleted, ['cam-3-sub']);

    process.env.VIDEO_STREAM_PREFIX = 'dev';
  });
});
