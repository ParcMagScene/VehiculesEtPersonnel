#!/usr/bin/env node
/**
 * Test — le statut d archive lit les octets des fichiers, pas seulement le proxy.
 *
 * Un chemin peut etre declare en enregistrement et n ecrire aucun fichier :
 * source coupee, disque plein, chemin modifie a la main. Le statut ne doit
 * donc compter un chemin comme actif que si son dossier porte des octets
 * ecrits recemment.
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
const RACINE = await mkdtemp(join(tmpdir(), 'emag-archive-'));
process.env.VIDEO_ARCHIVE_DIR = RACINE;
process.env.VIDEO_ARCHIVE_ENABLED = 'true';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';

const {
  ARCHIVE_DIR,
  archiveFilesFor,
  archiveStatus,
  archiveStreamName,
  missingArchivePaths,
} = await import('../apps/api/videoArchiveService.js');

const NOM = archiveStreamName(4);
const DOSSIER = join(ARCHIVE_DIR, NOM);
const fetchReel = globalThis.fetch;

/** Vide le dossier de la camera avant un cas. */
async function dossierVide() {
  await rm(DOSSIER, { recursive: true, force: true });
  await mkdir(DOSSIER, { recursive: true });
}

/** Ecrit un segment nomme comme MediaMTX et fixe sa date d ecriture. */
async function ecrireSegment(nom, taille, ageMs = 0) {
  await mkdir(DOSSIER, { recursive: true });
  const fichier = join(DOSSIER, nom);
  await writeFile(fichier, Buffer.alloc(taille, 1));
  const date = new Date(Date.now() - ageMs);
  await utimes(fichier, date, date);
}

/** Reponse simulee de la liste des chemins du proxy d enregistrement. */
function proxy(liste) {
  return async () => ({ ok: true, status: 200, json: async () => ({ items: liste }) });
}

after(async () => {
  globalThis.fetch = fetchReel;
  await rm(RACINE, { recursive: true, force: true });
});

describe('statut d archive lu sur le disque', () => {
  it('compte les octets reels des fichiers', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_09-00-00-000000.mp4', 120);
    await ecrireSegment('2026-12-14_10-00-00-000000.mp4', 380);

    const etat = await archiveFilesFor(NOM);
    assert.equal(etat.files, 2);
    assert.equal(etat.bytes, 500);
    assert.equal(etat.fresh, true);
    assert.ok(etat.newestAt, 'date du dernier fichier');
  });

  it('un dossier vide ne prouve aucun enregistrement', async () => {
    await dossierVide();
    const etat = await archiveFilesFor(NOM);
    assert.equal(etat.files, 0);
    assert.equal(etat.bytes, 0);
    assert.equal(etat.fresh, false);
    assert.equal(etat.newestAt, null);
  });

  it('un fichier de zero octet ne prouve rien', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_09-00-00-000000.mp4', 0);
    const etat = await archiveFilesFor(NOM);
    assert.equal(etat.files, 1);
    assert.equal(etat.bytes, 0);
    assert.equal(etat.fresh, false);
  });

  it('un fichier trop ancien ne prouve rien', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_09-00-00-000000.mp4', 900, 5 * 60 * 60 * 1000);
    const etat = await archiveFilesFor(NOM);
    assert.equal(etat.bytes, 900);
    assert.equal(etat.fresh, false);
  });

  it('un proxy qui enregistre sans fichier ne compte pas', async () => {
    await dossierVide();
    globalThis.fetch = proxy([{ name: NOM, record: true }]);

    const status = await archiveStatus([{ id: 4 }]);
    assert.equal(status.paths[0].recording, true, 'le proxy dit qu il enregistre');
    assert.equal(status.paths[0].bytes, 0, 'aucun octet sur le disque');
    assert.equal(status.paths[0].state, 'sans_enregistrement');
    assert.equal(status.watch.active, 0);
    assert.deepEqual(status.watch.notRecording, [NOM]);
  });

  it('des fichiers frais comptent comme un chemin actif', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_11-00-00-000000.mp4', 640);
    globalThis.fetch = proxy([{ name: NOM, record: true }]);

    const status = await archiveStatus([{ id: 4 }]);
    assert.equal(status.paths[0].state, 'ok');
    assert.equal(status.paths[0].bytes, 640);
    assert.equal(status.watch.active, 1);
    assert.deepEqual(status.watch.notRecording, []);
  });

  it('la surveillance signale un chemin sans fichier recent', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_09-00-00-000000.mp4', 1000, 5 * 60 * 60 * 1000);
    globalThis.fetch = proxy([{ name: NOM, record: true }]);

    const etat = await missingArchivePaths([4]);
    assert.deepEqual(etat.missing, []);
    assert.deepEqual(etat.notRecording, []);
    assert.equal(etat.stale.length, 1);
    assert.equal(etat.stale[0].name, NOM);
    assert.equal(etat.stale[0].bytes, 1000);
    assert.ok(etat.stale[0].newestAt, 'date du dernier fichier');
  });

  it('la surveillance ne signale rien quand les fichiers sont frais', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_11-00-00-000000.mp4', 1000);
    globalThis.fetch = proxy([{ name: NOM, record: true }]);

    const etat = await missingArchivePaths([4]);
    assert.deepEqual(etat.stale, []);
    assert.deepEqual(etat.notRecording, []);
  });

  it('un chemin absent du proxy reste absent', async () => {
    await dossierVide();
    await ecrireSegment('2026-12-14_11-00-00-000000.mp4', 64);
    globalThis.fetch = proxy([]);

    const status = await archiveStatus([{ id: 4 }]);
    assert.equal(status.paths[0].state, 'absent');
    assert.equal(status.watch.active, 0);
    assert.deepEqual(status.watch.missing, [NOM]);
  });
});
