#!/usr/bin/env node
/**
 * Test — l alerte des chemins d archive s ecrit une seule fois.
 *
 * La surveillance passe toutes les 5 minutes. Sans memoire, elle ecrirait la
 * meme alerte a chaque passage et noierait le journal. Le module garde donc le
 * dernier etat signale. Ce test verifie trois choses :
 * - deux passages sur le meme probleme n ecrivent qu une alerte ;
 * - le probleme reste vu au second passage (le controle tourne toujours) ;
 * - le retour a la normale ecrit une ligne, une seule.
 *
 * Les deux cas s enchainent : ils partagent l etat du module (watchedBroken).
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it, mock } from 'node:test';

process.env.NODE_ENV = 'test';
const RACINE = await mkdtemp(join(tmpdir(), 'emag-alert-'));
process.env.VIDEO_ARCHIVE_DIR = RACINE;
process.env.VIDEO_ARCHIVE_ENABLED = 'true';
process.env.MEDIAMTX_API_URL = 'http://127.0.0.1:1';

/** Journal simule : on garde les lignes pour les compter. */
const lignes = { info: [], warn: [] };
const fauxLogger = {
  info: (message) => lignes.info.push(String(message)),
  warn: (message) => lignes.warn.push(String(message)),
  error: (message) => lignes.warn.push(String(message)),
  debug: () => {},
};

/** Une seule camera active, sans base reelle. */
const fauxDb = {
  prepare: () => ({
    all: () => [{ id: 4 }],
    get: () => undefined,
    run: () => ({ changes: 0 }),
  }),
  exec: () => {},
};

mock.module('../apps/api/logger.js', { defaultExport: fauxLogger });
mock.module('../apps/api/database.js', { defaultExport: fauxDb });

const { archiveStreamName } = await import('../apps/api/videoArchiveService.js');
const { checkArchivePaths } = await import('../apps/api/videoRetention.js');

const NOM = archiveStreamName(4);
const DOSSIER = join(RACINE, NOM);
const fetchReel = globalThis.fetch;

/** Nombre d alertes ecrites jusqu ici. */
function alertes() {
  return lignes.warn.filter((ligne) => ligne.includes('hors service')).length;
}

/** Nombre de lignes de retour ecrites jusqu ici. */
function retours() {
  return lignes.info.filter((ligne) => ligne.includes('présents, actifs et récents')).length;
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

describe('alerte des chemins d archive', () => {
  it('ecrit l alerte une seule fois quand rien ne change', async () => {
    // Le proxy declare enregistrer, mais le dernier fichier date de 5 h.
    await ecrireSegment('2026-12-14_09-00-00-000000.mp4', 1000, 5 * 60 * 60 * 1000);
    globalThis.fetch = proxy([{ name: NOM, record: true }]);

    const premier = await checkArchivePaths();
    assert.equal(premier.length, 1, 'un chemin en defaut');
    assert.ok(premier[0].includes(NOM), 'le chemin est nomme');
    assert.equal(alertes(), 1, 'une alerte ecrite');

    const second = await checkArchivePaths();
    assert.equal(second.length, 1, 'le defaut est toujours vu');
    assert.equal(alertes(), 1, 'aucune seconde alerte');
  });

  it('ecrit la ligne de retour quand les fichiers redeviennent frais', async () => {
    // Un segment neuf arrive dans le dossier : la preuve d ecriture revient.
    await ecrireSegment('2026-12-14_11-00-00-000000.mp4', 1000);

    const sortie = await checkArchivePaths();
    assert.deepEqual(sortie, [], 'plus de chemin en defaut');
    assert.equal(alertes(), 1, 'aucune nouvelle alerte');
    assert.equal(retours(), 1, 'une ligne de retour');
    assert.match(lignes.info.at(-1), /1\/1 présents, actifs et récents/);

    // Rien ne change : pas de seconde ligne de retour.
    await checkArchivePaths();
    assert.equal(retours(), 1, 'une seule ligne de retour');
  });
});
