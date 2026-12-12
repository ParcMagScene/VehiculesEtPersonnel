// Réglage des caméras surveillées : nettoyage, plafond, format rangé en base.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LIVE_WATCH_MAX,
  cleanCameraIds,
  limitCameraIds,
  liveWatchMax,
  watchListFromStored,
  watchListToStored,
} from '../apps/api/videoLiveEvents.js';

test('plafond par défaut : 4 caméras surveillées', () => {
  assert.equal(LIVE_WATCH_MAX, 4);
});

test('identifiants : entiers positifs, sans doublon, dans l ordre reçu', () => {
  assert.deepEqual(cleanCameraIds([4, 1, 4, 9]), [4, 1, 9]);
  assert.deepEqual(cleanCameraIds(['4', ' 5 ', 'x', 0, -2, 1.7]), [4, 5, 1]);
  assert.deepEqual(cleanCameraIds([]), []);
  assert.deepEqual(cleanCameraIds(null), []);
  assert.deepEqual(cleanCameraIds('4,5'), []);
});

test('plafond : on garde les premières caméras cochées', () => {
  assert.deepEqual(limitCameraIds([1, 4, 5, 6, 7]), [1, 4, 5, 6]);
  assert.deepEqual(limitCameraIds([1, 2, 3], 2), [1, 2]);
  assert.deepEqual(limitCameraIds([1], 0), [1]);
});

test('lecture en base : texte vide ou absent donne une liste vide', () => {
  assert.deepEqual(watchListFromStored('4'), [4]);
  assert.deepEqual(watchListFromStored('1, 4,5'), [1, 4, 5]);
  assert.deepEqual(watchListFromStored(''), []);
  assert.deepEqual(watchListFromStored(null), []);
});

test('écriture en base : virgules, liste vide pour zéro caméra', () => {
  assert.equal(watchListToStored([4]), '4');
  assert.equal(watchListToStored([4, 5, 6]), '4,5,6');
  assert.equal(watchListToStored([]), '');
  assert.equal(watchListToStored([1, 4, 5, 6, 7]), '1,4,5,6');
});

test('plafond réglable : VIDEO_AI_LIVE_MAX, 4 par défaut, 1 à 16', () => {
  assert.equal(liveWatchMax({}), LIVE_WATCH_MAX);
  assert.equal(liveWatchMax({ VIDEO_AI_LIVE_MAX: '6' }), 6);
  assert.equal(liveWatchMax({ VIDEO_AI_LIVE_MAX: 'abc' }), LIVE_WATCH_MAX);
  assert.equal(liveWatchMax({ VIDEO_AI_LIVE_MAX: '0' }), 1);
  assert.equal(liveWatchMax({ VIDEO_AI_LIVE_MAX: '99' }), 16);
});
