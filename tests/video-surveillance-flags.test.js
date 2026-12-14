// Réglages de surveillance vidéo : quatre interrupteurs par caméra.
import assert from 'node:assert/strict';
import test from 'node:test';

import Database from 'better-sqlite3';

import { ensureSurveillanceColumns } from '../apps/api/migrations/video-surveillance-v1.js';
import {
  cameraAnalysable,
  cameraNotifies,
  cameraRecords,
  surveillanceFlags,
  surveillancePatch,
} from '../apps/api/videoSurveillance.js';

test('colonnes absentes : tout reste actif', () => {
  assert.deepEqual(surveillanceFlags({}), {
    recordEnabled: true,
    personDetectEnabled: true,
    plateDetectEnabled: true,
    alertNotifyEnabled: true,
  });
});

test('valeurs 0, 1, texte et null', () => {
  const flags = surveillanceFlags({
    record_enabled: 0,
    person_detect_enabled: '1',
    plate_detect_enabled: '0',
    alert_notify_enabled: null,
  });
  assert.equal(flags.recordEnabled, false);
  assert.equal(flags.personDetectEnabled, true);
  assert.equal(flags.plateDetectEnabled, false);
  assert.equal(flags.alertNotifyEnabled, true);
});

test('caméra analysable, enregistrée, notifiante', () => {
  assert.equal(cameraAnalysable({ person_detect_enabled: 0, plate_detect_enabled: 0 }), false);
  assert.equal(cameraAnalysable({ person_detect_enabled: 0, plate_detect_enabled: 1 }), true);
  assert.equal(cameraRecords({ record_enabled: 0 }), false);
  assert.equal(cameraRecords({}), true);
  assert.equal(cameraNotifies({ alert_notify_enabled: 0 }), false);
});

test('corps HTTP : camelCase, snake_case, clés inconnues', () => {
  assert.deepEqual(surveillancePatch({ recordEnabled: false }), { record_enabled: 0 });
  assert.deepEqual(surveillancePatch({ plate_detect_enabled: true }), { plate_detect_enabled: 1 });
  assert.deepEqual(surveillancePatch({ name: 'x', autre: 1 }), {});
  assert.deepEqual(
    surveillancePatch({ recordEnabled: '0', personDetectEnabled: 1, plateDetectEnabled: false }),
    { record_enabled: 0, person_detect_enabled: 1, plate_detect_enabled: 0 },
  );
});

test('migration : quatre colonnes à 1, relance sans erreur', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE cameras (id INTEGER PRIMARY KEY, name TEXT)');
  db.prepare('INSERT INTO cameras (name) VALUES (?)').run('Entrée');

  assert.equal(ensureSurveillanceColumns(db), true);
  const row = db.prepare('SELECT * FROM cameras WHERE id = 1').get();
  assert.equal(row.record_enabled, 1);
  assert.equal(row.person_detect_enabled, 1);
  assert.equal(row.plate_detect_enabled, 1);
  assert.equal(row.alert_notify_enabled, 1);
  assert.equal(ensureSurveillanceColumns(db), false);
});
