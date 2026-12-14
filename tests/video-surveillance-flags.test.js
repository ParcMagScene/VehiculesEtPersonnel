#!/usr/bin/env node
/**
 * Test — les interrupteurs de surveillance sont respectes par le serveur.
 *
 * Deux defauts corriges ici :
 *  1. « Plaques » coupe : l'image fixe d'un evenement de personne ne part plus
 *     en lecture de plaques.
 *  2. Camera reactivee : elle rentre de nouveau dans la liste surveillee. Une
 *     boucle en cours est arretee puis relancee, sinon elle garde ses anciens
 *     interrupteurs.
 */

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../apps/api/database.js');
const {
  cameraAnalysable,
  cameraDetectsPersons,
  cameraNotifies,
  cameraReadsPlates,
  cameraRecords,
  surveillancePatch,
} = await import('../apps/api/videoSurveillance.js');
const { eventPlatesEnabled, refreshCameraWatch, watchIdsAfterFlagChange } =
  await import('../apps/api/videoLiveWatcher.js');

after(() => {
  try {
    db.close();
  } catch {
    /* base deja fermee */
  }
});

describe('interrupteurs de surveillance', () => {
  it('« Plaques » coupe : aucune lecture de plaque sur un evenement', () => {
    assert.equal(cameraReadsPlates({ plate_detect_enabled: 0 }), false);
    assert.equal(eventPlatesEnabled({ plate_detect_enabled: 0 }), false);
  });

  it('« Plaques » actif : la lecture reste permise', () => {
    assert.equal(cameraReadsPlates({ plate_detect_enabled: 1 }), true);
    assert.equal(eventPlatesEnabled({ plate_detect_enabled: 1 }), true);
    // Colonne absente = camera ancienne, surveillee comme avant.
    assert.equal(eventPlatesEnabled({}), true);
  });

  it('les deux detections restent independantes', () => {
    const camera = { person_detect_enabled: 1, plate_detect_enabled: 0 };
    assert.equal(cameraDetectsPersons(camera), true);
    assert.equal(cameraReadsPlates(camera), false);
  });

  it('une camera reactivee rentre dans la liste surveillee', () => {
    assert.deepEqual(watchIdsAfterFlagChange([], 7), [7]);
    assert.deepEqual(watchIdsAfterFlagChange([3, 4], 7), [3, 4, 7]);
  });

  it('une camera deja surveillee ne fait pas de doublon', () => {
    assert.deepEqual(watchIdsAfterFlagChange([3, 7], 7), [3, 7]);
  });

  it('liste inconnue : la camera modifiee est gardee', () => {
    assert.deepEqual(watchIdsAfterFlagChange(null, 2), [2]);
  });

  it('un reglage vide coupe les quatre interrupteurs', () => {
    const vide = {
      record_enabled: '',
      person_detect_enabled: '',
      plate_detect_enabled: '',
      alert_notify_enabled: '',
    };
    assert.equal(cameraRecords(vide), false);
    assert.equal(cameraDetectsPersons(vide), false);
    assert.equal(cameraReadsPlates(vide), false);
    assert.equal(cameraNotifies(vide), false);
    assert.equal(cameraAnalysable(vide), false);
    // Des espaces seuls comptent aussi comme un reglage vide.
    assert.equal(cameraReadsPlates({ plate_detect_enabled: '   ' }), false);
    // Colonne absente : la camera reste surveillee comme avant.
    assert.equal(cameraAnalysable({}), true);
  });

  it('un reglage vide est range a 0 en base', () => {
    assert.deepEqual(
      surveillancePatch({ plateDetectEnabled: '', personDetectEnabled: '  ' }),
      { plate_detect_enabled: 0, person_detect_enabled: 0 }
    );
    assert.deepEqual(surveillancePatch({ recordEnabled: null }), {});
  });

  it('surveillance arretee : rien ne demarre', () => {
    assert.deepEqual(refreshCameraWatch(7), []);
    assert.deepEqual(refreshCameraWatch(undefined), []);
  });
});
