// Plages horaires des alertes de plaques : lecture, contrôle, minuit.
import assert from 'node:assert/strict';
import test from 'node:test';

import Database from 'better-sqlite3';

import { ensureLiveSettingsTable } from '../apps/api/migrations/video-v1.js';
import {
  DEFAULT_ALERT_WINDOWS,
  alertWindowOpen,
  checkAlertWindowKind,
  defaultAlertWindows,
  cleanAlertWindows,
  formatTime,
  isWithinWindows,
  parseTime,
  readAlertWindows,
  saveAlertWindows,
} from '../apps/api/videoPlateAlertWindows.js';

/** Date locale à l'heure voulue, pour ne pas dépendre du fuseau du poste. */
function at(hours, minutes = 0) {
  return new Date(2026, 11, 12, hours, minutes, 0, 0);
}

function memoryDb() {
  const db = new Database(':memory:');
  ensureLiveSettingsTable(db);
  return db;
}

test('heure : lecture et écriture HH:MM', () => {
  assert.equal(parseTime('00:00'), 0);
  assert.equal(parseTime('08:30'), 510);
  assert.equal(parseTime('23:59'), 1439);
  assert.equal(parseTime(' 12:00 '), 720);
  assert.equal(parseTime('24:00'), null);
  assert.equal(parseTime('8:00'), null);
  assert.equal(parseTime(''), null);
  assert.equal(parseTime(null), null);
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(510), '08:30');
  assert.equal(formatTime(1440), '00:00');
});

test('plages : contrôle des heures et du nombre', () => {
  assert.deepEqual(cleanAlertWindows([{ start: '00:00', end: '08:00' }]), [
    { start: '00:00', end: '08:00' },
  ]);
  assert.deepEqual(cleanAlertWindows([]), []);
  assert.throws(() => cleanAlertWindows([{ start: '25:00', end: '08:00' }]), /Heure illisible/);
  assert.throws(() => cleanAlertWindows('nuit'), /illisibles/);
  assert.throws(
    () => cleanAlertWindows(Array.from({ length: 7 }, () => ({ start: '01:00', end: '02:00' }))),
    /au maximum/,
  );
});

test('plages par défaut : nuit, midi et soirée', () => {
  assert.deepEqual(
    DEFAULT_ALERT_WINDOWS.map((item) => `${item.start}-${item.end}`),
    ['00:00-08:00', '12:00-14:00', '18:00-00:00'],
  );

  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(3)), true);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(7, 59)), true);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(8)), false);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(9, 30)), false);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(12)), true);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(13, 59)), true);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(14)), false);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(17, 59)), false);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(18)), true);
  assert.equal(isWithinWindows(DEFAULT_ALERT_WINDOWS, at(23, 59)), true);
});

test('plage qui passe minuit, et liste vide', () => {
  const night = [{ start: '22:00', end: '02:00' }];
  assert.equal(isWithinWindows(night, at(23)), true);
  assert.equal(isWithinWindows(night, at(1)), true);
  assert.equal(isWithinWindows(night, at(2)), false);
  assert.equal(isWithinWindows(night, at(12)), false);
  assert.equal(isWithinWindows([], at(12)), true);
  assert.equal(isWithinWindows([{ start: '06:00', end: '06:00' }], at(12)), true);
});

test('genre : seuls watch et unknown passent', () => {
  assert.equal(checkAlertWindowKind('watch'), 'watch');
  assert.equal(checkAlertWindowKind('unknown'), 'unknown');
  assert.throws(() => checkAlertWindowKind('portable'), /Genre de plages inconnu/);
  assert.throws(() => checkAlertWindowKind(''), /Genre de plages inconnu/);
  assert.throws(() => checkAlertWindowKind(null), /Genre de plages inconnu/);
});

test('deux jeux de plages : suivies et inconnues', () => {
  const db = memoryDb();
  assert.deepEqual(
    defaultAlertWindows('unknown').map((item) => `${item.start}-${item.end}`),
    ['00:00-08:00', '12:00-14:00', '18:00-00:00'],
  );

  saveAlertWindows(db, [{ start: '09:00', end: '10:00' }]);
  saveAlertWindows(db, [{ start: '22:00', end: '23:00' }], 'unknown');

  assert.deepEqual(readAlertWindows(db), [{ start: '09:00', end: '10:00' }]);
  assert.deepEqual(readAlertWindows(db, 'unknown'), [{ start: '22:00', end: '23:00' }]);

  assert.equal(alertWindowOpen(db, at(9, 30)), true);
  assert.equal(alertWindowOpen(db, at(22, 30)), false);
  assert.equal(alertWindowOpen(db, at(22, 30), 'unknown'), true);
  assert.equal(alertWindowOpen(db, at(9, 30), 'unknown'), false);
});

test('base : plages par défaut, puis plages enregistrées', () => {
  const db = memoryDb();
  assert.deepEqual(
    readAlertWindows(db),
    DEFAULT_ALERT_WINDOWS.map((item) => ({ ...item })),
  );

  const saved = saveAlertWindows(db, [{ start: '09:00', end: '10:30' }]);
  assert.deepEqual(saved, [{ start: '09:00', end: '10:30' }]);
  assert.deepEqual(readAlertWindows(db), [{ start: '09:00', end: '10:30' }]);

  assert.equal(alertWindowOpen(db, at(9, 30)), true);
  assert.equal(alertWindowOpen(db, at(11)), false);

  // Une valeur illisible en base retombe sur les plages par défaut.
  db.prepare('UPDATE video_ai_settings SET plate_alert_windows = ? WHERE id = 1').run(
    'pas du json',
  );
  assert.deepEqual(
    readAlertWindows(db),
    DEFAULT_ALERT_WINDOWS.map((item) => ({ ...item })),
  );
});
