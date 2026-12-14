#!/usr/bin/env node
/**
 * Test — « Plaques » coupe : aucune plaque n'est lue ni mise en file.
 *
 * Les dependances sont simulees : lecture de fichier (node:fs/promises),
 * lecteur de plaques (videoPlateReader), enregistrement des lectures
 * (videoPlates), modele (videoPlateModels), capture d'image (videoAiService)
 * et lancement de ffmpeg (node:child_process). La file de lecture est une
 * chaine de promesses interne : on attend qu'elle se vide, puis on compte les
 * appels au lecteur de plaques.
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { after, before, describe, it, mock } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

// ── Simulacres, poses avant le chargement du veilleur ───────────────────────
const fsActual = await import('node:fs/promises');
const readFileMock = mock.fn(async () => Buffer.from('image fixe'));
const writeFileMock = mock.fn(async () => {});
const mkdirMock = mock.fn(async () => {});
mock.module('node:fs/promises', {
  namedExports: {
    ...fsActual,
    readFile: readFileMock,
    writeFile: writeFileMock,
    mkdir: mkdirMock,
  },
});

const readPlatesMock = mock.fn(async () => [{ text: 'AB-123-CD', score: 0.9 }]);
mock.module('../apps/api/videoPlateReader.js', { namedExports: { readPlates: readPlatesMock } });

mock.module('../apps/api/videoPlateModels.js', {
  namedExports: { modelsInstalled: () => true, PLATE_THREADS: 1 },
});

const recordPlateMock = mock.fn(() => ({ alert: null }));
mock.module('../apps/api/videoPlates.js', { namedExports: { recordPlate: recordPlateMock } });

mock.module('../apps/api/videoAiService.js', {
  namedExports: {
    captureLiveFrame: async () => Buffer.from('image fixe'),
    watchLiveStream: async () => {},
  },
});

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.stderr = new EventEmitter();
  }

  kill() {}
}

// ffmpeg simule : l'extrait echoue, l'image fixe reste ecrite.
const cpActual = await import('node:child_process');
mock.module('node:child_process', {
  namedExports: {
    ...cpActual,
    spawn: () => {
      const child = new FakeChild();
      setImmediate(() => child.emit('error', new Error('ffmpeg simule')));
      return child;
    },
  },
});

// ── Modules reels, charges apres les simulacres ────────────────────────────
const { default: db } = await import('../apps/api/database.js');
const { ensureLiveEventsTable } = await import('../apps/api/migrations/video-v1.js');
const { readEventPlates, recordLiveEvent } = await import('../apps/api/videoLiveWatcher.js');

const cameraOff = {
  id: 9101,
  name: 'test plaques coupees',
  person_detect_enabled: 1,
  plate_detect_enabled: 0,
  alert_notify_enabled: 1,
};
const cameraOn = { ...cameraOff, id: 9102, name: 'test plaques actives', plate_detect_enabled: 1 };

/** Attend que la file de lecture des plaques se vide. */
const flushQueue = () => new Promise((resolve) => setTimeout(resolve, 60));

before(() => {
  ensureLiveEventsTable(db);
});

after(() => {
  try {
    db.close();
  } catch {
    /* base deja fermee */
  }
});

describe('lecture des plaques sur un evenement', () => {
  it('« Plaques » coupe : readEventPlates ne lit ni fichier ni plaque', async () => {
    const files = readFileMock.mock.callCount();
    const reads = readPlatesMock.mock.callCount();
    const saves = recordPlateMock.mock.callCount();

    await readEventPlates(cameraOff, 'evenement.jpg', new Date());

    assert.equal(readFileMock.mock.callCount(), files, 'aucune lecture de fichier');
    assert.equal(readPlatesMock.mock.callCount(), reads, 'aucune lecture de plaque');
    assert.equal(recordPlateMock.mock.callCount(), saves, 'aucune lecture enregistree');
  });

  it('« Plaques » actif : readEventPlates lit bien une plaque', async () => {
    const files = readFileMock.mock.callCount();
    const reads = readPlatesMock.mock.callCount();

    await readEventPlates(cameraOn, 'evenement.jpg', new Date());

    assert.equal(readFileMock.mock.callCount(), files + 1, 'un fichier lu');
    assert.equal(readPlatesMock.mock.callCount(), reads + 1, 'une lecture de plaque');
  });

  it('« Plaques » coupe : recordLiveEvent ne met pas la lecture en file', async () => {
    const reads = readPlatesMock.mock.callCount();
    const files = readFileMock.mock.callCount();

    await recordLiveEvent(cameraOff, 'rtsp://127.0.0.1:1/cam', [
      { score: 0.8, bbox: [10, 20, 30, 40] },
    ]);
    await flushQueue();

    assert.equal(readPlatesMock.mock.callCount(), reads, 'rien ne part en file');
    assert.equal(readFileMock.mock.callCount(), files, 'aucune image relue pour les plaques');
  });

  it('« Plaques » actif : recordLiveEvent met la lecture en file', async () => {
    const reads = readPlatesMock.mock.callCount();

    await recordLiveEvent(cameraOn, 'rtsp://127.0.0.1:1/cam', [
      { score: 0.8, bbox: [10, 20, 30, 40] },
    ]);
    await flushQueue();

    assert.equal(readPlatesMock.mock.callCount(), reads + 1, 'la file traite l image');
  });
});
