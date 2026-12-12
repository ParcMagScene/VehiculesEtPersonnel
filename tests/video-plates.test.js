// Plaques lues sur le direct : formes françaises, fusion, écriture en base.
import assert from 'node:assert/strict';
import test from 'node:test';

import Database from 'better-sqlite3';

import { ensurePlatesTable } from '../apps/api/migrations/video-v1.js';
import {
  formatPlate,
  isPlateMergeWindow,
  isValidPlate,
  normalizePlate,
  plateKind,
  recordPlate,
} from '../apps/api/videoPlates.js';

function memoryDb() {
  const db = new Database(':memory:');
  ensurePlatesTable(db);
  return db;
}

test('plaque : texte nettoyé, majuscules, sans espace ni tiret', () => {
  assert.equal(normalizePlate('ab-123-cd'), 'AB123CD');
  assert.equal(normalizePlate(' 1234 ab 75 '), '1234AB75');
  assert.equal(normalizePlate('AB 123 CD'), 'AB123CD');
  assert.equal(normalizePlate(''), '');
  assert.equal(normalizePlate(null), '');
  assert.equal(normalizePlate(undefined), '');
});

test('plaque : forme récente AB-123-CD et ancienne 1234 AB 75', () => {
  assert.equal(plateKind('AB-123-CD'), 'siv');
  assert.equal(plateKind('ZZ999ZZ'), 'siv');
  assert.equal(plateKind('1234 AB 75'), 'fni');
  assert.equal(plateKind('123 ABC 75'), 'fni');
  assert.equal(plateKind('ABC123'), null);
  assert.equal(plateKind('A1'), null);
  assert.equal(plateKind(''), null);
  assert.equal(isValidPlate('AB123CD'), true);
  assert.equal(isValidPlate('AB123'), false);
});

test('plaque : forme lisible avec tirets ou espaces', () => {
  assert.equal(formatPlate('ab123cd'), 'AB-123-CD');
  assert.equal(formatPlate('1234ab75'), '1234 AB 75');
  assert.equal(formatPlate('123abc75'), '123 ABC 75');
  assert.equal(formatPlate('n-importe'), 'NIMPORTE');
});

test('fusion : deux lectures à 30 s près, pas au-delà', () => {
  const now = '2026-12-12T10:00:00.000Z';
  assert.equal(isPlateMergeWindow('2026-12-12T09:59:50.000Z', now), true);
  assert.equal(isPlateMergeWindow('2026-12-12T10:00:30.000Z', now), true);
  assert.equal(isPlateMergeWindow('2026-12-12T09:59:29.000Z', now), false);
  assert.equal(isPlateMergeWindow('pas une date', now), false);
});

test('base : une plaque vue deux fois en 30 s donne une seule ligne', () => {
  const db = memoryDb();
  const first = recordPlate(db, {
    cameraId: 4,
    plate: 'ab-123-cd',
    score: 0.9,
    detectedAt: '2026-12-12T10:00:00.000Z',
  });
  assert.equal(first.created, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.plate, 'AB-123-CD');

  const second = recordPlate(db, {
    cameraId: 4,
    plate: 'AB123CD',
    score: 0.8,
    detectedAt: '2026-12-12T10:00:12.000Z',
  });
  assert.equal(second.created, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.id, first.id);

  const rows = db.prepare('SELECT plate, hits, score FROM video_plates').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].plate, 'AB123CD');
  assert.equal(rows[0].hits, 2);
  assert.equal(rows[0].score, 0.8);
});

test('base : autre caméra ou lecture plus tardive = nouvelle ligne', () => {
  const db = memoryDb();
  recordPlate(db, { cameraId: 4, plate: 'AB123CD', detectedAt: '2026-12-12T10:00:00.000Z' });
  const otherCamera = recordPlate(db, {
    cameraId: 5,
    plate: 'AB123CD',
    detectedAt: '2026-12-12T10:00:05.000Z',
  });
  assert.equal(otherCamera.created, true);
  const later = recordPlate(db, {
    cameraId: 4,
    plate: 'AB123CD',
    detectedAt: '2026-12-12T10:01:00.000Z',
  });
  assert.equal(later.created, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_plates').get().n, 3);
});

test('base : forme inconnue et caméra fausse sont refusées', () => {
  const db = memoryDb();
  assert.throws(() => recordPlate(db, { cameraId: 4, plate: 'ABC123' }), /Forme de plaque/);
  assert.throws(() => recordPlate(db, { cameraId: 0, plate: 'AB123CD' }), /Caméra invalide/);
  assert.throws(() => recordPlate(db, { cameraId: 4, plate: 'AB123CD', detectedAt: 'x' }), /Heure/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_plates').get().n, 0);
});
