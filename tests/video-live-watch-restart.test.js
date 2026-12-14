#!/usr/bin/env node
/**
 * Test — relance de boucle : l'ancienne boucle ne retire pas la nouvelle.
 *
 * Une relance arrête la boucle en cours puis en démarre une autre. La boucle
 * arrêtée peut se terminer APRÈS la nouvelle : son nettoyage ne doit pas
 * effacer la nouvelle du registre, sinon une deuxième boucle démarre pour la
 * même caméra.
 *
 * Les dépendances sont simulées : flux (videoAiService), chemins MediaMTX
 * (videoProxyService), base (database), liste enregistrée (videoLiveSettings)
 * et table des évènements (migrations). Le veilleur est le vrai.
 */

import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.VIDEO_AI_LIVE = '1';
process.env.VIDEO_AI_LIVE_CAMERAS = '9201';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

// ── Simulacres, posés avant le chargement du veilleur ───────────────────────
const CAMERA = {
  id: 9201,
  name: 'relance test',
  enabled: 1,
  sort_order: 1,
  record_enabled: 1,
  person_detect_enabled: 1,
  plate_detect_enabled: 1,
  alert_notify_enabled: 1,
};

/** Boucles de flux démarrées : une entrée par appel à watchLiveStream. */
const streamCalls = [];
/** Fonctions qui terminent chaque boucle, dans l'ordre des appels. */
const streamEnders = [];

mock.module('../apps/api/videoAiService.js', {
  namedExports: {
    captureLiveFrame: async () => Buffer.from('image fixe'),
    watchLiveStream: (...args) => {
      streamCalls.push(args);
      return new Promise((resolve) => streamEnders.push(resolve));
    },
  },
});

mock.module('../apps/api/videoProxyService.js', {
  namedExports: {
    ensureMainStreamPath: async () => true,
    proxyRtspUrl: (name) => `rtsp://simule/${name}`,
    streamNameFor: (id, kind = 'cam') => `${kind}-${id}`,
  },
});

mock.module('../apps/api/videoLiveSettings.js', {
  namedExports: { readWatchList: () => [] },
});

const fakeDb = {
  prepare: () => ({ all: () => [CAMERA], get: () => undefined, run: () => ({}) }),
  close: () => {},
};
mock.module('../apps/api/database.js', { defaultExport: fakeDb });

mock.module('../apps/api/migrations/video-v1.js', {
  namedExports: { ensureLiveEventsTable: () => {} },
});

mock.module('../apps/api/videoPlateModels.js', {
  namedExports: { modelsInstalled: () => true, PLATE_THREADS: 1 },
});

mock.module('../apps/api/videoPlateReader.js', {
  namedExports: { readPlates: async () => [] },
});

mock.module('../apps/api/videoPlates.js', {
  namedExports: { recordPlate: () => ({ alert: null }) },
});

// ── Le vrai veilleur, chargé après les simulacres ───────────────────────────
const watcher = await import('../apps/api/videoLiveWatcher.js');

const attendre = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Attend qu'une condition devienne vraie, sinon le test échoue. */
async function attendreQue(condition, message) {
  for (let essai = 0; essai < 200; essai += 1) {
    if (condition()) return;
    await attendre(10);
  }
  assert.fail(`délai dépassé : ${message}`);
}

/** Remet les compteurs à zéro avant chaque scénario. */
function preparer() {
  watcher.stopLiveWatcher();
  streamCalls.length = 0;
  streamEnders.length = 0;
}

after(() => watcher.stopLiveWatcher());

describe('relance de boucle', () => {
  it('la boucle arrêtée ne retire pas sa remplaçante du registre', async () => {
    preparer();
    watcher.startLiveWatcher();
    await attendreQue(() => streamCalls.length === 1, 'première boucle');

    // Relance : la première boucle est arrêtée, une seconde démarre.
    watcher.refreshCameraWatch(CAMERA.id);
    await attendreQue(() => streamCalls.length === 2, 'seconde boucle');

    // La première boucle se termine APRÈS l'enregistrement de la seconde.
    streamEnders[0]();
    await attendre(50);

    // Rien à démarrer : la seconde boucle est toujours au registre.
    watcher.applyWatchList([CAMERA.id]);
    await attendre(50);

    assert.equal(streamCalls.length, 2, 'une seule boucle par caméra');
  });

  it('une boucle terminée normalement libère bien le registre', async () => {
    preparer();
    watcher.startLiveWatcher();
    await attendreQue(() => streamCalls.length === 1, 'première boucle');

    // Fin normale (flux tombé), sans relance : la boucle quitte le registre.
    streamEnders[0]();
    await attendre(50);

    // Une application de liste démarre donc une nouvelle boucle.
    watcher.applyWatchList([CAMERA.id]);
    await attendre(50);

    assert.equal(streamCalls.length, 2, 'la caméra est de nouveau surveillée');
  });
});
