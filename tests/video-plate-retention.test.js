// Conservation des plaques : purge des lectures et alertes anciennes.
import assert from 'node:assert/strict';
import test from 'node:test';

import Database from 'better-sqlite3';

import { ensureLiveSettingsTable, ensurePlatesTable } from '../apps/api/migrations/video-v1.js';
import { ensurePlateAlertsTable, ensurePlateMarksTable } from '../apps/api/videoPlateMarks.js';
import {
  DEFAULT_PLATE_RETENTION_DAYS,
  cleanRetentionDays,
  previewPlatePurge,
  purgePlateData,
  readNextPlatePurgeAt,
  readPlateRetentionDays,
  savePlateRetentionDays,
  setNextPlatePurgeAt,
} from '../apps/api/videoPlateRetention.js';

const DAY_MS = 24 * 60 * 60_000;

function memoryDb() {
  const db = new Database(':memory:');
  ensureLiveSettingsTable(db);
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  ensurePlateAlertsTable(db);
  return db;
}

function addReading(db, plate, at) {
  db.prepare(
    `INSERT INTO video_plates (camera_id, plate, detected_at, seen_at, hits, source)
     VALUES (4, ?, ?, ?, 1, 'live')`,
  ).run(plate, at.toISOString(), at.toISOString());
}

function addAlert(db, plate, at) {
  db.prepare(
    `INSERT INTO video_plate_alerts (plate, camera_id, image, kind, detected_at, created_at)
     VALUES (?, 4, NULL, 'unknown', ?, ?)`,
  ).run(plate, at.toISOString(), at.toISOString());
}

function counts(db) {
  return {
    readings: db.prepare('SELECT COUNT(*) AS n FROM video_plates').get().n,
    alerts: db.prepare('SELECT COUNT(*) AS n FROM video_plate_alerts').get().n,
  };
}

test('délai : trente jours par défaut, bornes contrôlées', () => {
  const db = memoryDb();
  assert.equal(DEFAULT_PLATE_RETENTION_DAYS, 30);
  assert.equal(readPlateRetentionDays(db), 30);

  assert.equal(savePlateRetentionDays(db, 7), 7);
  assert.equal(readPlateRetentionDays(db), 7);

  assert.equal(cleanRetentionDays('15'), 15);
  assert.throws(() => cleanRetentionDays(0), /entre 1 et/);
  assert.throws(() => cleanRetentionDays(4000), /entre 1 et/);
  assert.throws(() => cleanRetentionDays(1.5), /entier/);
});

test('purge : les lectures et alertes anciennes partent', () => {
  const db = memoryDb();
  const now = new Date('2026-12-12T12:00:00.000Z');
  const old = new Date(now.getTime() - 40 * DAY_MS);
  const recent = new Date(now.getTime() - 2 * DAY_MS);

  addReading(db, 'AA111AA', old);
  addReading(db, 'BB222BB', recent);
  addAlert(db, 'AA111AA', old);
  addAlert(db, 'CC333CC', recent);
  assert.deepEqual(counts(db), { readings: 2, alerts: 2 });

  const result = purgePlateData(db, { days: 30, now });
  assert.equal(result.days, 30);
  assert.equal(result.readings, 1);
  assert.equal(result.alerts, 1);
  assert.deepEqual(counts(db), { readings: 1, alerts: 1 });
  assert.equal(db.prepare('SELECT plate FROM video_plates').get().plate, 'BB222BB');
  assert.equal(db.prepare('SELECT plate FROM video_plate_alerts').get().plate, 'CC333CC');
});

test('purge : le délai enregistré sert quand rien n est donné', () => {
  const db = memoryDb();
  const now = new Date('2026-12-12T12:00:00.000Z');
  addReading(db, 'AA111AA', new Date(now.getTime() - 10 * DAY_MS));
  addReading(db, 'BB222BB', new Date(now.getTime() - 40 * DAY_MS));

  savePlateRetentionDays(db, 30);
  const result = purgePlateData(db, { now });
  assert.equal(result.days, 30);
  assert.equal(result.readings, 1);
  assert.equal(counts(db).readings, 1);

  // Un délai plus court efface la lecture restante.
  savePlateRetentionDays(db, 7);
  const tighter = purgePlateData(db, { now });
  assert.equal(tighter.readings, 1);
  assert.equal(counts(db).readings, 0);
});

test('aperçu : compte les lignes sans rien effacer', () => {
  const db = memoryDb();
  const now = new Date('2026-12-12T12:00:00.000Z');
  addReading(db, 'AA111AA', new Date(now.getTime() - 40 * DAY_MS));
  addReading(db, 'BB222BB', new Date(now.getTime() - 1 * DAY_MS));
  addAlert(db, 'CC333CC', new Date(now.getTime() - 40 * DAY_MS));

  const preview = previewPlatePurge(db, { days: 30, now });
  assert.equal(preview.readings, 1);
  assert.equal(preview.alerts, 1);
  // Rien n'est parti.
  assert.deepEqual(counts(db), { readings: 2, alerts: 1 });
});

test('purge automatique : l heure de la prochaine passe se note', () => {
  setNextPlatePurgeAt(new Date('2026-12-12T13:00:00.000Z'));
  assert.equal(readNextPlatePurgeAt(), '2026-12-12T13:00:00.000Z');

  setNextPlatePurgeAt(null);
  assert.equal(readNextPlatePurgeAt(), null);
});

test('purge : rien à effacer ne casse rien', () => {
  const db = memoryDb();
  const result = purgePlateData(db, { days: 30, now: new Date('2026-12-12T12:00:00.000Z') });
  assert.deepEqual(result, {
    days: 30,
    cutoff: '2026-11-12T12:00:00.000Z',
    readings: 0,
    alerts: 0,
  });
});
