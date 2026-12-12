// Plaques inconnues : alerte seulement hors des horaires de bureau.
import assert from 'node:assert/strict';
import test from 'node:test';

import Database from 'better-sqlite3';

import { ensureLiveSettingsTable, ensurePlatesTable } from '../apps/api/migrations/video-v1.js';
import {
  ensurePlateAlertsTable,
  ensurePlateMarksTable,
  listPlateAlerts,
  setPlateMark,
} from '../apps/api/videoPlateMarks.js';
import { UNKNOWN_ALERT_MAX_PER_HOUR, recordPlate } from '../apps/api/videoPlates.js';
import {
  countBlockedPlateAlerts,
  noteBlockedPlateAlert,
} from '../apps/api/videoPlateAlertBlocks.js';
import {
  cleanUnknownRules,
  readUnknownRules,
  saveUnknownRules,
} from '../apps/api/videoPlateUnknownRules.js';
import { saveAlertWindows } from '../apps/api/videoPlateAlertWindows.js';

const CAMERA_ID = 71;
const NIGHT = [{ start: '00:00', end: '08:00' }];

/** Date locale à l'heure voulue, pour ne pas dépendre du fuseau du poste. */
function at(hours, minutes = 0) {
  return new Date(2026, 11, 12, hours, minutes, 0, 0).toISOString();
}

function memoryDb() {
  const db = new Database(':memory:');
  ensureLiveSettingsTable(db);
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  ensurePlateAlertsTable(db);
  db.exec(`CREATE TABLE vehicles (
    id TEXT PRIMARY KEY,
    name TEXT,
    registration TEXT
  )`);
  db.prepare('INSERT INTO vehicles (id, name, registration) VALUES (?, ?, ?)').run(
    'CAMION-1',
    'Camion du parc',
    'DL-622-TF',
  );
  // Les plaques inconnues ont leurs propres plages.
  saveAlertWindows(db, NIGHT, 'unknown');
  return db;
}

test('plaque absente du parc la nuit : alerte inconnue', () => {
  const db = memoryDb();
  const read = recordPlate(db, { cameraId: CAMERA_ID, plate: 'GZ-741-HV', detectedAt: at(3) });
  assert.equal(read.alert, true);
  assert.equal(read.alertKind, 'unknown');

  const alerts = listPlateAlerts(db);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'unknown');
  assert.equal(alerts[0].plate, 'GZ-741-HV');
});

test('plages séparées : fermer celles des suivies ne bloque pas les inconnues', () => {
  const db = memoryDb();
  // Plages des plaques suivies fermées, celles des inconnues ouvertes la nuit.
  saveAlertWindows(db, [{ start: '09:00', end: '10:00' }]);
  const unknown = recordPlate(db, {
    cameraId: CAMERA_ID,
    plate: 'GZ-741-HV',
    detectedAt: at(3),
  });
  assert.equal(unknown.alert, true);
  assert.equal(unknown.alertKind, 'unknown');

  setPlateMark(db, 'AA111AA', { alert: true });
  const followed = recordPlate(db, {
    cameraId: CAMERA_ID,
    plate: 'AA-111-AA',
    detectedAt: at(3),
  });
  assert.equal(followed.alert, false);
  assert.equal(followed.alertKind, null);
});

test('plaque du parc : aucune alerte', () => {
  const db = memoryDb();
  const read = recordPlate(db, { cameraId: CAMERA_ID, plate: 'DL-622-TF', detectedAt: at(3) });
  assert.equal(read.alert, false);
  assert.equal(read.alertKind, null);
  assert.equal(listPlateAlerts(db).length, 0);
});

test('plaque inconnue en journée : aucune alerte', () => {
  const db = memoryDb();
  const read = recordPlate(db, { cameraId: CAMERA_ID, plate: 'GZ-741-HV', detectedAt: at(10) });
  assert.equal(read.alert, false);
  assert.equal(listPlateAlerts(db).length, 0);
});

test('plaque inconnue qui repasse : une alerte par demi-heure', () => {
  const db = memoryDb();
  recordPlate(db, { cameraId: CAMERA_ID, plate: 'GZ-741-HV', detectedAt: at(3) });
  // Même nuit, 10 minutes plus tard : pas de seconde alerte.
  const again = recordPlate(db, {
    cameraId: CAMERA_ID + 1,
    plate: 'GZ-741-HV',
    detectedAt: at(3, 10),
  });
  assert.equal(again.alert, false);
  assert.equal(listPlateAlerts(db).length, 1);

  // 40 minutes après la première : nouvelle alerte.
  const later = recordPlate(db, {
    cameraId: CAMERA_ID + 2,
    plate: 'GZ-741-HV',
    detectedAt: at(3, 40),
  });
  assert.equal(later.alert, true);
  assert.equal(listPlateAlerts(db).length, 2);
});

test('réglages : plafond et délai contrôlés', () => {
  const db = memoryDb();
  assert.deepEqual(readUnknownRules(db), { maxPerHour: 12, cooldownMinutes: 30 });

  assert.deepEqual(saveUnknownRules(db, { maxPerHour: 3, cooldownMinutes: 5 }), {
    maxPerHour: 3,
    cooldownMinutes: 5,
  });
  assert.deepEqual(readUnknownRules(db), { maxPerHour: 3, cooldownMinutes: 5 });

  assert.throws(() => cleanUnknownRules({ maxPerHour: 0, cooldownMinutes: 5 }), /Plafond/);
  assert.throws(() => cleanUnknownRules({ maxPerHour: 5, cooldownMinutes: -1 }), /Délai/);
  assert.throws(() => cleanUnknownRules({ maxPerHour: 1.5, cooldownMinutes: 5 }), /entier/);
  assert.throws(() => cleanUnknownRules({ maxPerHour: 501, cooldownMinutes: 5 }), /Plafond/);
});

test('réglages : le plafond et le délai choisis s appliquent', () => {
  const db = memoryDb();
  saveUnknownRules(db, { maxPerHour: 2, cooldownMinutes: 60 });

  const first = recordPlate(db, { cameraId: CAMERA_ID, plate: 'AA111AA', detectedAt: at(3) });
  const again = recordPlate(db, { cameraId: CAMERA_ID, plate: 'AA111AA', detectedAt: at(3, 30) });
  const second = recordPlate(db, { cameraId: CAMERA_ID, plate: 'BB222BB', detectedAt: at(3) });
  const third = recordPlate(db, { cameraId: CAMERA_ID, plate: 'CC333CC', detectedAt: at(3) });

  assert.equal(first.alertKind, 'unknown');
  // Délai d'une heure : la même plaque repasse sans alerte.
  assert.equal(again.alertKind, null);
  assert.equal(second.alertKind, 'unknown');
  // Plafond de deux : la troisième plaque passe sans alerte.
  assert.equal(third.alertKind, null);
  assert.equal(countBlockedPlateAlerts(db, at(3)), 1);
});

test('délai par défaut : seulement entre plaques inconnues', () => {
  const db = memoryDb();
  // Une alerte de suivi sur la même plaque, dix minutes avant.
  db.prepare(
    `INSERT INTO video_plate_alerts (plate, camera_id, image, kind, detected_at, created_at)
     VALUES (?, ?, NULL, 'watch', ?, ?)`,
  ).run('GZ741HV', CAMERA_ID, at(3), at(3));

  const read = recordPlate(db, {
    cameraId: CAMERA_ID + 1,
    plate: 'GZ-741-HV',
    detectedAt: at(3, 10),
  });
  // L'alerte de suivi ne bloque pas l'alerte inconnue.
  assert.equal(read.alertKind, 'unknown');
  assert.equal(listPlateAlerts(db).length, 2);
});

test('plaque suivie : alerte de suivi, même si elle est au parc', () => {
  const db = memoryDb();
  setPlateMark(db, 'DL622TF', { alert: true });
  const read = recordPlate(db, { cameraId: CAMERA_ID, plate: 'DL-622-TF', detectedAt: at(3) });
  assert.equal(read.alert, true);
  assert.equal(read.alertKind, 'watch');
  assert.equal(listPlateAlerts(db)[0].kind, 'watch');
});

test('plaque avec fiche : pas d alerte inconnue', () => {
  const db = memoryDb();
  // Fiche sans suivi : la plaque est déjà connue du gardien.
  setPlateMark(db, 'GZ741HV', { label: 'Livreur UPS' });
  const read = recordPlate(db, { cameraId: CAMERA_ID, plate: 'GZ-741-HV', detectedAt: at(3) });
  assert.equal(read.alert, false);
  assert.equal(read.alertKind, null);
  assert.equal(listPlateAlerts(db).length, 0);
});

test('plafond : pas plus de 12 plaques inconnues par heure', () => {
  const db = memoryDb();
  const plates = Array.from(
    { length: UNKNOWN_ALERT_MAX_PER_HOUR + 2 },
    (_, index) => `AA${String(100 + index)}AA`,
  );

  for (const plate of plates.slice(0, UNKNOWN_ALERT_MAX_PER_HOUR)) {
    const read = recordPlate(db, { cameraId: CAMERA_ID, plate, detectedAt: at(3) });
    assert.equal(read.alert, true, `${plate} doit créer une alerte`);
  }
  assert.equal(listPlateAlerts(db).length, UNKNOWN_ALERT_MAX_PER_HOUR);

  // Les deux plaques suivantes tombent sur le plafond.
  for (const plate of plates.slice(UNKNOWN_ALERT_MAX_PER_HOUR)) {
    const read = recordPlate(db, { cameraId: CAMERA_ID, plate, detectedAt: at(3) });
    assert.equal(read.alert, false, `${plate} ne doit pas créer d alerte`);
    assert.equal(read.alertKind, null);
  }
  assert.equal(listPlateAlerts(db).length, UNKNOWN_ALERT_MAX_PER_HOUR);

  // Le blocage est compté pour l'écran.
  assert.equal(countBlockedPlateAlerts(db, at(3)), 2);
  assert.equal(countBlockedPlateAlerts(db, at(4)), 0);

  // Une heure plus tard, la place est libre de nouveau.
  const later = recordPlate(db, {
    cameraId: CAMERA_ID,
    plate: 'BB123BB',
    detectedAt: at(4, 30),
  });
  assert.equal(later.alert, true);
  assert.equal(later.alertKind, 'unknown');
});

test('compteur de blocage : une ligne par heure', () => {
  const db = memoryDb();
  noteBlockedPlateAlert(db, at(3, 5));
  noteBlockedPlateAlert(db, at(3, 15));
  noteBlockedPlateAlert(db, at(4, 5));

  assert.equal(countBlockedPlateAlerts(db, at(3, 30)), 2);
  assert.equal(countBlockedPlateAlerts(db, at(4, 30)), 1);
  assert.equal(countBlockedPlateAlerts(db, at(5)), 0);
});

test('sans plage horaire, la plaque inconnue passe toute la journée', () => {
  const db = memoryDb();
  saveAlertWindows(db, [], 'unknown');
  const read = recordPlate(db, { cameraId: CAMERA_ID, plate: 'GZ-741-HV', detectedAt: at(10) });
  assert.equal(read.alert, true);
  assert.equal(read.alertKind, 'unknown');
});
