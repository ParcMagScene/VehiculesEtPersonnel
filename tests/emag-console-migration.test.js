/**
 * Tests de la migration guidée de la console eM@g.
 *
 * Couvre : validation de la destination, lecture des pré-vols, calcul des
 * contrôles (espace disque, Node, base saine) et scripts des trois étapes —
 * en particulier la copie de la base par `sqlite3 .backup`, jamais par `cp`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultConfig } from '../tools/emag-console/lib/config.js';
import {
  COPY_EXCLUDES,
  MIGRATION_STEPS,
  buildDestPreflightCommand,
  buildSourcePreflightCommand,
  buildStepScript,
  describeStep,
  evaluateChecks,
  isStep,
  parseKeyValues,
  validateDestination,
} from '../tools/emag-console/lib/migration.js';

const config = defaultConfig();
const dest = { host: 'reunion@nouveau-mac.local', dir: '/Users/reunion/eM@g' };

const sourceOk = {
  SRC_DIR: '/Users/reunion/eM@g',
  DB_PRESENT: '1',
  DB_BYTES: String(360 * 1024 * 1024),
  WAL_BYTES: '4400000',
  PUBLIC_KB: '210000',
  HEAD: '69e96039',
  BRANCH: 'dev',
  DIRTY: '0',
  INTEGRITY: 'ok',
  TABLES: '146',
};

const destOk = {
  OS: 'Darwin',
  REMOTE_HOST: 'nouveau-mac',
  NODE: 'v22.11.0',
  RSYNC: '2.6.9',
  SQLITE: '3.43.2',
  CURL: '8.4.0',
  PM2: '5.3.0',
  DIR_EXISTS: '0',
  PARENT_WRITABLE: '1',
  FREE_KB: String(80 * 1024 * 1024),
  PORT_API_BUSY: '0',
  PORT_FRONT_BUSY: '0',
};

test('destination : utilisateur@hôte et chemin absolu', () => {
  assert.equal(validateDestination({ host: 'u@h.local', dir: '/a/b' }).ok, true);
  assert.equal(validateDestination({ host: 'h.local', dir: '/a' }).ok, false);
  assert.equal(validateDestination({ host: 'u@h', dir: 'relatif' }).ok, false);
  assert.equal(validateDestination({ host: 'u@h', dir: '/a/../etc' }).ok, false);
  assert.equal(validateDestination({ host: 'u@h', dir: '/' }).ok, false);
  assert.equal(validateDestination({ host: 'u@h;rm -rf /', dir: '/a' }).ok, false);
  assert.equal(validateDestination({ host: 'u@h.local', dir: '/a/b/' }).dir, '/a/b');
});

test('pré-vol : lecture seule et clés stables', () => {
  const sourceCmd = buildSourcePreflightCommand(config, 'local');
  assert.match(sourceCmd, /sqlite3 -readonly/);
  assert.doesNotMatch(sourceCmd, /\.backup/);
  const destCmd = buildDestPreflightCommand(config, dest);
  assert.match(destCmd, /uname -s/);
  assert.doesNotMatch(destCmd, /mkdir |rsync -a|(^|\s)cp |(^|\s)mv /);

  const parsed = parseKeyValues('OS=Darwin\nNODE=v22.1.0\n\nligne parasite\nDB_BYTES=42');
  assert.deepEqual(parsed, { OS: 'Darwin', NODE: 'v22.1.0', DB_BYTES: '42' });
});

test('contrôles : pré-vol complet accepté', () => {
  const result = evaluateChecks({ source: sourceOk, dest: destOk, config });
  assert.deepEqual(result.errors, []);
  assert.ok(result.checks.every((check) => check.ok));
  assert.ok(result.needKb > 570 * 1024); // base 360 Mo + public 210 Mo + marge
  assert.ok(result.warnings.some((warning) => /WAL/.test(warning)));
  assert.ok(result.warnings.some((warning) => /DuckDNS/.test(warning)));
});

test('contrôles : Node ancien et disque plein bloquent', () => {
  const result = evaluateChecks({
    source: sourceOk,
    dest: { ...destOk, NODE: 'v18.20.0', FREE_KB: '1024' },
    config,
  });
  assert.ok(result.errors.some((error) => /Node 22/.test(error)));
  assert.ok(result.errors.some((error) => /Espace disque/.test(error)));
});

test('contrôles : base incohérente bloque', () => {
  const result = evaluateChecks({
    source: { ...sourceOk, INTEGRITY: 'database disk image is malformed' },
    dest: destOk,
    config,
  });
  assert.ok(result.errors.some((error) => /Intégrité de la base/.test(error)));
});

test('étape finale : sqlite3 .backup, jamais cp de la base', () => {
  const script = buildStepScript(config, 'local', dest, 'final');
  assert.match(script, /sqlite3 apps\/api\/vehicules\.db "\.backup/);
  assert.match(script, /PRAGMA integrity_check/);
  assert.match(script, /rsync -a --checksum/);
  assert.match(script, /vehicules\.db\.rsync-tmp/);
  assert.match(script, /pm2 stop/);
  assert.doesNotMatch(script, /cp .*vehicules\.db/);
});

test('pré-copie : exclut base, .git et backups', () => {
  const script = buildStepScript(config, 'local', dest, 'precopy');
  for (const pattern of ['*.db', '.git', 'backups', 'node_modules']) {
    assert.ok(COPY_EXCLUDES.includes(pattern), `${pattern} doit être exclu`);
  }
  assert.match(script, /rsync -a/);
  assert.doesNotMatch(script, /\.backup/);
});

test('démarrage : npm ci, deploy et contrôles /api/health', () => {
  const script = buildStepScript(config, 'local', dest, 'start');
  assert.match(script, /npm ci/);
  assert.match(script, /npm run deploy/);
  assert.match(script, /\/api\/health/);
  assert.match(script, /PRAGMA integrity_check/);
});

test('plan lisible : une entrée par étape, commandes dérivées de la config', () => {
  for (const step of MIGRATION_STEPS) {
    assert.ok(isStep(step.id));
    const commands = describeStep(config, 'local', dest, step.id);
    assert.ok(commands.length > 0);
    assert.ok(commands.some((command) => command.includes('reunion@nouveau-mac.local')));
  }
  assert.equal(isStep('inconnu'), false);
});
