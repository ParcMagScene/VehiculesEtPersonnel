// Règles des événements du direct : activation, caméras, durée, délai, noms.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clipSeconds,
  cooldownMs,
  isCoolingDown,
  liveClipName,
  platesWatcherEnabled,
  liveWatcherEnabled,
  parseCameraIds,
  retentionDays,
} from '../apps/api/videoLiveEvents.js';

test('surveillance du direct : désactivée sauf VIDEO_AI_LIVE=1', () => {
  assert.equal(liveWatcherEnabled({}), false);
  assert.equal(liveWatcherEnabled({ VIDEO_AI_LIVE: '0' }), false);
  assert.equal(liveWatcherEnabled({ VIDEO_AI_LIVE: '1' }), true);
  assert.equal(liveWatcherEnabled({ VIDEO_AI_LIVE: ' 1 ' }), true);
});

test('liste de caméras : virgules, doublons et valeurs fausses', () => {
  assert.deepEqual(parseCameraIds('1, 4 ,9'), [1, 4, 9]);
  assert.deepEqual(parseCameraIds('4,4,5'), [4, 5]);
  assert.deepEqual(parseCameraIds('a,0,-3,7'), [7]);
  assert.deepEqual(parseCameraIds(''), []);
  assert.deepEqual(parseCameraIds(null), []);
});

test('durée de l extrait : 8 s par défaut, bornée 3 à 30 s', () => {
  assert.equal(clipSeconds(undefined), 8);
  assert.equal(clipSeconds('abc'), 8);
  assert.equal(clipSeconds(1), 3);
  assert.equal(clipSeconds(60), 30);
  assert.equal(clipSeconds(12), 12);
});

test('délai entre deux extraits : 30 s par défaut', () => {
  assert.equal(cooldownMs(undefined), 30_000);
  assert.equal(cooldownMs(0), 0);
  assert.equal(cooldownMs(-5), 30_000);
  assert.equal(cooldownMs(90), 90_000);
});

test('conservation : 7 jours par défaut, bornée 1 à 60', () => {
  assert.equal(retentionDays(undefined), 7);
  assert.equal(retentionDays(0), 1);
  assert.equal(retentionDays(500), 60);
});

test('nom de fichier : caméra, heure, extension', () => {
  const at = new Date('2026-12-12T13:05:06.789Z');
  assert.equal(liveClipName(4, at), 'cam-4-2026-12-12T13-05-06-789Z.mp4');
  assert.equal(liveClipName(4, at, 'jpg'), 'cam-4-2026-12-12T13-05-06-789Z.jpg');
  assert.ok(!liveClipName(4, at).includes(':'));
});

test('délai : un événement proche bloque le suivant', () => {
  const now = Date.parse('2026-12-12T13:00:00Z');
  assert.equal(isCoolingDown(now - 5_000, now, 30_000), true);
  assert.equal(isCoolingDown(now - 45_000, now, 30_000), false);
  assert.equal(isCoolingDown(0, now, 30_000), false);
});

test('plaques sur événement : actif par défaut, arrêt avec VIDEO_AI_PLATES=0', () => {
  assert.equal(platesWatcherEnabled({}), true);
  assert.equal(platesWatcherEnabled({ VIDEO_AI_PLATES: '1' }), true);
  assert.equal(platesWatcherEnabled({ VIDEO_AI_PLATES: '0' }), false);
  assert.equal(platesWatcherEnabled({ VIDEO_AI_PLATES: ' 0 ' }), false);
});
