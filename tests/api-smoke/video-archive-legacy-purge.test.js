#!/usr/bin/env node
/**
 * Tests API — purge des segments de l'ancien dossier d'archive.
 *
 * Le chemin `cam-<id>-sub` n'enregistre plus : MediaMTX n'y applique donc plus
 * la durée de conservation. Sans purge, les segments écrits avant le préfixe
 * resteraient sur le disque pour toujours. La purge ne retire que les segments
 * plus vieux que la conservation, et ne touche pas au dossier préfixé.
 *
 * Aucun accès réseau : seuls des fichiers temporaires sont utilisés.
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.VIDEO_STREAM_PREFIX = 'dev';
// Enregistrement actif (coupé par défaut) : le cas « n'enregistre plus » est
// testé explicitement plus bas.
process.env.VIDEO_ARCHIVE_ENABLED = 'true';

const root = await mkdtemp(join(tmpdir(), 'emag-legacy-purge-'));
process.env.VIDEO_ARCHIVE_DIR = root;

// Date de référence : le 12 décembre 2026 à 12 h.
const NOW = new Date('2026-12-12T12:00:00');
const RETENTION = 24;

const OLD = '2026-12-10_08-00-00-000001.mp4';
const RECENT = '2026-12-12_08-00-00-000001.mp4';

let archive;

before(async () => {
  archive = await import('../../apps/api/videoArchiveService.js');
  // Ancien dossier de la caméra 1 : un segment trop vieux, un récent, un
  // fichier au nom inconnu.
  await mkdir(join(root, 'cam-1-sub'), { recursive: true });
  await writeFile(join(root, 'cam-1-sub', OLD), 'vieux');
  await writeFile(join(root, 'cam-1-sub', RECENT), 'recent');
  await writeFile(join(root, 'cam-1-sub', 'note.txt'), 'a garder');
  // Dossier préfixé : MediaMTX le purge lui-même, la purge n'y touche pas.
  await mkdir(join(root, 'dev-cam-1-sub'), { recursive: true });
  await writeFile(join(root, 'dev-cam-1-sub', OLD), 'prefixe');
});

after(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('purgeLegacyArchiveSegments — ancien dossier au-delà de la conservation', () => {
  it('retire les segments trop vieux, garde les autres', async () => {
    const result = await archive.purgeLegacyArchiveSegments([1], {
      now: NOW,
      retentionHours: RETENTION,
    });

    assert.deepEqual(result.removed, [`cam-1-sub/${OLD}`]);
    assert.equal(result.scanned, 3);
    assert.equal(result.kept, 1, 'segment dans la durée de conservation');
    assert.deepEqual(result.skipped, ['cam-1-sub/note.txt'], 'nom inconnu : jamais supprimé');
    assert.deepEqual(result.failed, []);
    assert.deepEqual(result.dirs, ['cam-1-sub']);

    assert.equal(existsSync(join(root, 'cam-1-sub', OLD)), false, 'segment purgé');
    assert.equal(existsSync(join(root, 'cam-1-sub', RECENT)), true, 'segment récent gardé');
    assert.equal(existsSync(join(root, 'cam-1-sub', 'note.txt')), true, 'fichier inconnu gardé');
    assert.equal(existsSync(join(root, 'dev-cam-1-sub', OLD)), true, 'dossier préfixé non touché');
  });

  it('ignore une caméra sans ancien dossier', async () => {
    const result = await archive.purgeLegacyArchiveSegments([1, 2], {
      now: NOW,
      retentionHours: RETENTION,
    });

    assert.deepEqual(result.removed, [], 'deuxième passage : rien à refaire');
    assert.deepEqual(result.dirs, ['cam-1-sub']);
    assert.equal(result.scanned, 2);
  });

  it('lit la date dans le nom du segment', () => {
    assert.equal(archive.segmentStartFromName(OLD).toISOString().slice(0, 10), '2026-12-10');
    assert.equal(archive.segmentStartFromName('inconnu.mp4'), null);
    assert.equal(archive.segmentStartFromName('note.txt'), null);
  });
});

describe('purgeLegacyArchiveSegments — dossier préfixé sans enregistrement', () => {
  it('purge aussi archive/<prefix>cam-<id>-sub quand l’environnement n’enregistre plus', async () => {
    // DEV n'enregistre plus : MediaMTX ne nettoie plus son dossier préfixé.
    process.env.VIDEO_ARCHIVE_ENABLED = 'false';
    await mkdir(join(root, 'dev-cam-3-sub'), { recursive: true });
    await writeFile(join(root, 'dev-cam-3-sub', OLD), 'vieux');
    await writeFile(join(root, 'dev-cam-3-sub', RECENT), 'recent');

    const result = await archive.purgeLegacyArchiveSegments([3], {
      now: NOW,
      retentionHours: RETENTION,
    });

    assert.deepEqual(result.removed, [`dev-cam-3-sub/${OLD}`], 'seul le segment trop vieux part');
    assert.equal(result.kept, 1, 'segment dans la durée de conservation');
    assert.deepEqual(result.dirs, ['dev-cam-3-sub']);
    assert.equal(existsSync(join(root, 'dev-cam-3-sub', OLD)), false, 'segment purgé');
    assert.equal(existsSync(join(root, 'dev-cam-3-sub', RECENT)), true, 'segment récent gardé');

    process.env.VIDEO_ARCHIVE_ENABLED = 'true';
  });

  it('laisse le dossier préfixé quand l’environnement enregistre', async () => {
    // Enregistrement actif : MediaMTX applique recordDeleteAfter, la purge
    // ne doit pas doubler son travail.
    await writeFile(join(root, 'dev-cam-3-sub', OLD), 'vieux');

    const result = await archive.purgeLegacyArchiveSegments([3], {
      now: NOW,
      retentionHours: RETENTION,
    });

    assert.deepEqual(result.removed, [], 'dossier préfixé non touché');
    assert.equal(result.scanned, 0);
    assert.equal(existsSync(join(root, 'dev-cam-3-sub', OLD)), true, 'segment laissé à MediaMTX');
  });
});
