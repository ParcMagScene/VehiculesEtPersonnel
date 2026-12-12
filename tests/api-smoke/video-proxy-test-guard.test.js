#!/usr/bin/env node
/**
 * Tests API — garde-fou du proxy : en test, pas de vrai MediaMTX.
 *
 * Un test qui oublie `MEDIAMTX_API_URL` parlait au proxy de production. La
 * purge des chemins orphelins y a supprimé des chemins `prod-cam-…`. En mode
 * test, l'adresse par défaut est maintenant un port fermé.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
delete process.env.MEDIAMTX_API_URL;
delete process.env.MEDIAMTX_WEBRTC_URL;
delete process.env.MEDIAMTX_PLAYBACK_URL;
delete process.env.MEDIAMTX_USER;
delete process.env.MEDIAMTX_PASSWORD;

const { archiveStatus, defaultMtxUrl } = {
  ...(await import('../../apps/api/videoArchiveService.js')),
  ...(await import('../../apps/api/videoProxyService.js')),
};
const { purgeOrphanStreamPaths } = await import('../../apps/api/videoProxyService.js');

describe('proxy MediaMTX en mode test', () => {
  it('remplace l’adresse par défaut par un port fermé', () => {
    assert.equal(defaultMtxUrl(9997), 'http://127.0.0.1:1');
    assert.equal(defaultMtxUrl(9996), 'http://127.0.0.1:1');
  });

  it('ne joint pas de proxy quand l’URL manque', async () => {
    await assert.rejects(
      () => purgeOrphanStreamPaths([1]),
      'la purge échoue sans toucher au port 9997',
    );

    // Aucun chemin enregistré : le statut est calculé sans réponse du proxy.
    const status = await archiveStatus([{ id: 1 }]);
    assert.equal(status.paths.length, 1);
    // Proxy illisible : état inconnu, pas « chemin arrêté ».
    assert.equal(status.paths[0].recording, null);
    assert.equal(status.paths[0].state, 'inconnu');
    assert.ok(status.watch.error, 'la surveillance dit pourquoi le proxy est illisible');
  });
});
