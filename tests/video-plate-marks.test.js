// Fiches des plaques lues : parc de véhicules, fiche libre, alerte de suivi.
import assert from 'node:assert/strict';
import test from 'node:test';

import Database from 'better-sqlite3';

import { ensurePlatesTable } from '../apps/api/migrations/video-v1.js';
import {
  ackAllPlateAlerts,
  ackPlateAlert,
  attachVehicle,
  cleanLabel,
  countPlateAlerts,
  ensurePlateAlertsTable,
  ensurePlateMarksTable,
  listPlateAlerts,
  findParkVehicle,
  getPlateMark,
  plateAlert,
  setPlateMark,
} from '../apps/api/videoPlateMarks.js';
import { recordPlate } from '../apps/api/videoPlates.js';
import { saveAlertWindows } from '../apps/api/videoPlateAlertWindows.js';

/** Date locale à l'heure voulue : les tests ne dépendent pas de l'heure. */
function at(hours, minutes = 0) {
  return new Date(2026, 11, 12, hours, minutes, 0, 0).toISOString();
}

function memoryDb() {
  const db = new Database(':memory:');
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  ensurePlateAlertsTable(db);
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)');
  db.prepare('INSERT INTO users (id, name) VALUES (4, ?)').run('Mascaro cyril');
  db.exec(`CREATE TABLE vehicles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT,
    registration TEXT,
    photo TEXT,
    brand TEXT,
    model TEXT,
    assigned_to TEXT,
    comment TEXT,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  db.prepare(
    `INSERT INTO vehicles (id, name, type, registration, photo)
     VALUES ('20M3-DL-622-TF', 'Sprinter 20m3', 'VL 20 m3', 'DL-622-TF', 'DL-622-TF.jpg')`,
  ).run();
  return db;
}

test('fiche : texte court, sans espace en trop', () => {
  assert.equal(cleanLabel('  Livreur   UPS '), 'Livreur UPS');
  assert.equal(cleanLabel(''), null);
  assert.equal(cleanLabel('   '), null);
  assert.equal(cleanLabel(null), null);
  assert.equal(cleanLabel('x'.repeat(200)).length, 60);
});

test('parc : la plaque est comparée à l immatriculation sans tiret', () => {
  const db = memoryDb();
  const byPlate = findParkVehicle(db, 'dl 622 tf');
  assert.equal(byPlate.id, '20M3-DL-622-TF');
  assert.equal(byPlate.name, 'Sprinter 20m3');
  assert.equal(byPlate.registration, 'DL-622-TF');
  assert.equal(byPlate.photo, 'DL-622-TF.jpg');
  assert.deepEqual(findParkVehicle(db, 'DL622TF'), byPlate);
  assert.equal(findParkVehicle(db, 'GZ-741-HV'), null);
  assert.equal(findParkVehicle(db, ''), null);
});

test('fiche : une plaque garde un texte, un utilisateur et une alerte', () => {
  const db = memoryDb();
  assert.equal(getPlateMark(db, 'GZ741HV'), null);

  const created = setPlateMark(db, 'gz-741-hv', { label: 'Livreur UPS', userId: '4' });
  assert.equal(created.plate, 'GZ-741-HV');
  assert.equal(created.label, 'Livreur UPS');
  assert.equal(created.userId, 4);
  assert.equal(created.alert, false);

  const alerted = setPlateMark(db, 'GZ741HV', { alert: true });
  assert.equal(alerted.alert, true);
  assert.equal(alerted.label, 'Livreur UPS');
  assert.ok(alerted.alertAt);
  assert.equal(plateAlert(db, 'GZ741HV'), true);

  const stopped = setPlateMark(db, 'GZ741HV', { alert: false });
  assert.equal(stopped.alert, false);
  assert.equal(stopped.alertAt, null);
  assert.equal(plateAlert(db, 'GZ741HV'), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_plate_marks').get().n, 1);
});

test('véhicule : enregistré dans le parc et attribué à un utilisateur', () => {
  const db = memoryDb();
  const { vehicle, mark } = attachVehicle(db, 'gz-741-hv', {
    name: 'Fourgon location',
    userId: 4,
    label: 'VL 20m3',
    createdBy: 1,
  });

  assert.equal(vehicle.id, 'GZ-741-HV');
  assert.equal(vehicle.name, 'Fourgon location');
  assert.equal(vehicle.type, 'VL 20m3');
  assert.equal(vehicle.registration, 'GZ-741-HV');
  assert.equal(mark.vehicleId, 'GZ-741-HV');
  assert.equal(mark.userId, 4);

  const row = db
    .prepare('SELECT assigned_to, type, created_by, comment FROM vehicles WHERE id = ?')
    .get('GZ-741-HV');
  assert.equal(row.assigned_to, null);
  assert.equal(row.type, 'VL 20m3');
  assert.equal(row.created_by, 1);
  assert.match(row.comment, /plaques lues/);

  // La plaque est maintenant reconnue par le parc.
  assert.equal(findParkVehicle(db, 'GZ741HV').name, 'Fourgon location');
  assert.throws(() => attachVehicle(db, 'GZ741HV', {}), /déjà dans le parc/);
  assert.throws(() => attachVehicle(db, 'ZZ111ZZ', { userId: 99 }), /Utilisateur inconnu/);
});

test('véhicule : nom vide et plaque du parc déjà connue sont refusés', () => {
  const db = memoryDb();
  assert.throws(() => attachVehicle(db, 'DL622TF', {}), /déjà dans le parc/);
  const { vehicle } = attachVehicle(db, 'AB123CD', {});
  assert.equal(vehicle.name, 'Véhicule AB-123-CD');
  assert.equal(vehicle.type, 'Véhicule extérieur');
});

test('alerte : une plaque suivie vue est notée pour l écran', () => {
  const db = memoryDb();
  // Plage de nuit seulement : la lecture de 10 h ne crée rien.
  saveAlertWindows(db, [{ start: '03:00', end: '04:00' }]);
  recordPlate(db, { cameraId: 4, plate: 'GZ741HV', detectedAt: at(10) });
  assert.equal(countPlateAlerts(db), 0);

  setPlateMark(db, 'GZ741HV', { alert: true });
  const next = recordPlate(db, {
    cameraId: 5,
    plate: 'GZ741HV',
    image: 'a.jpg',
    detectedAt: at(3, 10),
  });
  assert.equal(next.alert, true);
  assert.equal(next.alertKind, 'watch');
  assert.equal(countPlateAlerts(db), 1);

  const alerts = listPlateAlerts(db);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].plate, 'GZ-741-HV');
  assert.equal(alerts[0].cameraId, 5);
  assert.equal(alerts[0].image, 'a.jpg');
  assert.equal(alerts[0].ackAt, null);

  assert.equal(ackPlateAlert(db, alerts[0].id), 1);
  assert.equal(countPlateAlerts(db), 0);
  assert.equal(listPlateAlerts(db).length, 0);
  assert.equal(listPlateAlerts(db, { unreadOnly: false }).length, 1);

  // Une nouvelle vue de la même plaque crée une alerte de plus.
  recordPlate(db, { cameraId: 6, plate: 'GZ741HV', detectedAt: at(3, 20) });
  assert.equal(countPlateAlerts(db), 1);
  assert.equal(ackAllPlateAlerts(db), 1);
  assert.equal(countPlateAlerts(db), 0);
  assert.throws(() => ackPlateAlert(db, 0), /Alerte invalide/);
});

test('lecture : recordPlate signale l alerte de suivi de la plaque', () => {
  const db = memoryDb();
  saveAlertWindows(db, [{ start: '03:00', end: '04:00' }]);
  // Plaque du parc, sans suivi : aucune alerte.
  const before = recordPlate(db, { cameraId: 4, plate: 'DL622TF', detectedAt: at(3) });
  assert.equal(before.alert, false);
  assert.equal(before.alertKind, null);

  setPlateMark(db, 'DL622TF', { alert: true });
  const withAlert = recordPlate(db, { cameraId: 4, plate: 'DL622TF', detectedAt: at(3) });
  assert.equal(withAlert.alert, true);
  assert.equal(withAlert.duplicate, true);
  // La branche doublon donne le même genre que la branche création.
  assert.equal(withAlert.alertKind, 'watch');
});
