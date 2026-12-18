#!/usr/bin/env node
/**
 * Tests API — listes favoris/surveillance et fonctions associées du parc.
 *
 * Couvre les contrats HTTP extraits de equipmentRoutes.js :
 * - GET/POST/DELETE /api/equipment-lists ;
 * - GET /api/equipment/by-uid/:uid et /by-reference/:reference ;
 * - GET /api/equipment-photos et validations upload/suppression/renommage ;
 * - GET /api/equipment-all-depot-zones, /depot-zones et validations PUT ;
 * - GET /api/equipment-location-stats.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

process.env.NODE_ENV = 'test';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';
process.env.MEDIAMTX_WEBRTC_URL = 'http://127.0.0.1:1';

const { default: db } = await import('../../apps/api/database.js');
const { setupEquipmentListsRoutes } = await import('../../apps/api/equipmentListsRoutes.js');
const { errorHandler } = await import('../../apps/api/middleware/errorHandler.js');

db.prepare(
  `INSERT OR IGNORE INTO users (id, email, name, password_hash, is_admin, permissions)
   VALUES (?, ?, ?, ?, 1, ?)`,
).run(777, 'lists-test@local', 'lists-test', 'not-a-real-hash', '{}');

function authenticateToken(req, _res, next) {
  req.user = { id: 777, name: 'lists-test', isAdmin: true, permissions: {} };
  next();
}

function passThrough(_req, _res, next) {
  next();
}

let server;
let baseUrl;
let equipmentId;

async function send(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
}

before(async () => {
  const located = db
    .prepare("INSERT INTO equipment (name, reference, uid, status) VALUES (?, ?, ?, 'available')")
    .run('Équipement listes test', 'REF-LISTES-TEST', 'UID-LISTES-TEST');
  equipmentId = located.lastInsertRowid;
  db.prepare(
    "UPDATE equipment SET location_depot = '1', location_zone = 'Zone Test', location_floor = 'RDC' WHERE id = ?",
  ).run(equipmentId);
  db.prepare(
    "INSERT INTO equipment (name, reference, uid, status) VALUES (?, ?, ?, 'available')",
  ).run('Équipement sans zone', 'REF-LISTES-AUTRE', 'UID-LISTES-AUTRE');

  const app = express();
  app.use(express.json());
  setupEquipmentListsRoutes(app, authenticateToken, passThrough);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
});

describe('equipment — listes favoris et surveillance', () => {
  it('ajoute, liste puis retire des équipements des listes', async () => {
    const initial = await send('GET', '/api/equipment-lists');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, []);

    const invalid = await send('POST', '/api/equipment-lists', {});
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, {
      success: false,
      error: 'equipment_id et list_type requis',
    });

    const badType = await send('POST', '/api/equipment-lists', {
      equipment_id: equipmentId,
      list_type: 'autre',
    });
    assert.equal(badType.status, 400);
    assert.deepEqual(badType.body, {
      success: false,
      error: 'list_type doit être favorite ou watch',
    });

    const favorite = await send('POST', '/api/equipment-lists', {
      equipment_id: equipmentId,
      list_type: 'favorite',
    });
    assert.equal(favorite.status, 200);
    assert.deepEqual(favorite.body, { success: true });

    const watch = await send('POST', '/api/equipment-lists', {
      equipment_id: equipmentId,
      list_type: 'watch',
    });
    assert.equal(watch.status, 200);

    const list = await send('GET', '/api/equipment-lists');
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 2);
    assert.ok(list.body.some((item) => item.list_type === 'favorite'));
    assert.ok(list.body.some((item) => item.list_type === 'watch'));
    assert.equal(list.body[0].equipment_name, 'Équipement listes test');

    const invalidDelete = await send('DELETE', '/api/equipment-lists', {});
    assert.equal(invalidDelete.status, 400);

    const removed = await send('DELETE', '/api/equipment-lists', {
      equipment_id: equipmentId,
      list_type: 'favorite',
    });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body, { success: true });

    const after = await send('GET', '/api/equipment-lists');
    assert.equal(after.body.length, 1);
    assert.equal(after.body[0].list_type, 'watch');
  });

  it('recherche un équipement par UID ou par référence', async () => {
    const byUid = await send('GET', '/api/equipment/by-uid/UID-LISTES-TEST');
    assert.equal(byUid.status, 200);
    assert.equal(byUid.body.uid, 'UID-LISTES-TEST');
    assert.deepEqual(byUid.body.assignments, []);
    assert.deepEqual(byUid.body.savTickets, []);

    const unknownUid = await send('GET', '/api/equipment/by-uid/UID-INCONNU');
    assert.equal(unknownUid.status, 404);
    assert.deepEqual(unknownUid.body, { success: false, error: 'Équipement non trouvé' });

    const byReference = await send('GET', '/api/equipment/by-reference/REF-LISTES-TEST');
    assert.equal(byReference.status, 200);
    assert.equal(byReference.body.reference, 'REF-LISTES-TEST');
    assert.equal(byReference.body.count, 1);
    assert.equal(byReference.body.items[0].uid, 'UID-LISTES-TEST');

    const emptyReference = await send('GET', '/api/equipment/by-reference/REF-INCONNUE');
    assert.equal(emptyReference.status, 200);
    assert.equal(emptyReference.body.count, 0);
  });

  it('liste les photos et valide les demandes sans écrire de fichier', async () => {
    const photos = await send('GET', '/api/equipment-photos');
    assert.equal(photos.status, 200);
    assert.ok(Array.isArray(photos.body.photos));
    assert.ok(Array.isArray(photos.body.logos));
    assert.equal(typeof photos.body.photoVersions, 'object');

    const emptyUpload = await send('POST', '/api/equipment-photos/upload', {});
    assert.equal(emptyUpload.status, 400);
    assert.deepEqual(emptyUpload.body, { success: false, error: 'Aucun fichier reçu' });

    const missingDelete = await send('DELETE', '/api/equipment-photos/absent-photo-test.jpg');
    assert.equal(missingDelete.status, 404);
    assert.deepEqual(missingDelete.body, { success: false, error: 'Photo introuvable' });

    const badRename = await send('PUT', '/api/equipment-photos/rename', { oldName: 'a.jpg' });
    assert.equal(badRename.status, 400);
    assert.deepEqual(badRename.body, { success: false, error: 'oldName et newName requis' });

    const traversal = await send('PUT', '/api/equipment-photos/rename', {
      oldName: '../secret.jpg',
      newName: 'ok.jpg',
    });
    assert.equal(traversal.status, 400);
    assert.deepEqual(traversal.body, { success: false, error: 'Nom de fichier invalide' });

    const missingSource = await send('PUT', '/api/equipment-photos/rename', {
      oldName: 'absent-photo-test.jpg',
      newName: 'autre-photo-test.jpg',
    });
    assert.equal(missingSource.status, 404);
    assert.deepEqual(missingSource.body, { success: false, error: 'Photo source introuvable' });
  });

  it('lit les zones de dépôt et valide les écritures', async () => {
    const all = await send('GET', '/api/equipment-all-depot-zones');
    assert.equal(all.status, 200);
    assert.equal(all.headers.get('cache-control'), 'private, max-age=86400, must-revalidate');
    assert.ok(Array.isArray(all.body.depots));
    assert.deepEqual(
      all.body.depots.map((depot) => depot.id),
      ['1', '2'],
    );

    const depot1 = await send('GET', '/api/equipment-depot-zones');
    assert.equal(depot1.status, 200);
    assert.equal(depot1.headers.get('cache-control'), 'private, max-age=86400, must-revalidate');
    assert.equal(typeof depot1.body, 'object');

    const depot2 = await send('GET', '/api/equipment-depot-zones?depot=2');
    assert.equal(depot2.status, 200);
    assert.equal(typeof depot2.body, 'object');

    const badDepot = await send('PUT', '/api/equipment-depot-zones', { depot: 3, zones: {} });
    assert.equal(badDepot.status, 400);
    assert.deepEqual(badDepot.body, { success: false, error: 'Dépôt invalide (1 ou 2)' });

    const badFormat = await send('PUT', '/api/equipment-depot-zones', { depot: 1, zones: {} });
    assert.equal(badFormat.status, 400);
    assert.deepEqual(badFormat.body, { success: false, error: 'Format de données invalide' });
  });

  it('calcule les statistiques de localisation par zone', async () => {
    const stats = await send('GET', '/api/equipment-location-stats?depot=1');
    assert.equal(stats.status, 200);
    assert.equal(stats.headers.get('cache-control'), 'private, max-age=300, must-revalidate');
    const zone = stats.body.stats.find((item) => item.location_zone === 'Zone Test');
    assert.ok(zone);
    assert.equal(zone.count, 1);
    assert.equal(typeof stats.body.unlocated, 'number');
    assert.ok(stats.body.unlocated >= 1);
  });
});
