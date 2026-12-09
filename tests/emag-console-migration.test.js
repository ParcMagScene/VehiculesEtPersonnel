/**
 * Tests de la migration guidée de la console eM@g.
 *
 * Couvre : validation de la destination, lecture des pré-vols, calcul des
 * contrôles (espace disque, Node, base saine) et scripts des trois étapes —
 * en particulier la copie de la base par `sqlite3 .backup`, jamais par `cp`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultConfig,
  normalizeConfig,
  sanitizeConfigInput,
} from '../tools/emag-console/lib/config.js';
import {
  COPY_EXCLUDES,
  MIGRATION_STEPS,
  PRECOPY_MARKER,
  applyMigration,
  buildDestPreflightCommand,
  buildSourcePreflightCommand,
  buildStepScript,
  describeStep,
  evaluateChecks,
  isStep,
  parseKeyValues,
  publicStep,
  rsyncShell,
  validateDestination,
} from '../tools/emag-console/lib/migration.js';
import {
  askpassEnv,
  clearSshPassword,
  hasSshPassword,
  setSshPassword,
  sshOptionArgs,
  withSshHint,
} from '../tools/emag-console/lib/remote.js';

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
  // SSH affiché par la console : schéma et port acceptés puis retirés.
  assert.equal(validateDestination({ host: 'ssh://u@h.local:22', dir: '/a' }).host, 'u@h.local');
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
  // La copie garde le mode WAL : on la repasse en journal simple avant le
  // contrôle en lecture seule, sinon sqlite3 échoue sans fichier -shm.
  assert.match(script, /PRAGMA journal_mode=DELETE/);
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
  // openrsync (macOS) refuse --info=stats2 : on garde --stats.
  assert.match(script, /--stats/);
  // Le dossier distant peut appartenir à un autre compte : pas de dates sur les dossiers.
  assert.match(script, /--omit-dir-times/);
  assert.doesNotMatch(script, /--info=/);
  assert.doesNotMatch(script, /\.backup/);
  // Le marqueur de version est noté sur le nouveau poste par la même étape.
  assert.ok(COPY_EXCLUDES.includes(PRECOPY_MARKER));
  assert.match(script, new RegExp(`cat > '.*${PRECOPY_MARKER.replace('.', '\\.')}'`));
  assert.match(script, /git rev-parse --short HEAD/);
});

test('démarrage : npm ci, deploy et contrôles /api/health', () => {
  const script = buildStepScript(config, 'local', dest, 'start');
  assert.match(script, /npm ci/);
  assert.match(script, /npm run deploy/);
  // Un ssh non interactif n'a pas node/npm/pm2 dans son PATH.
  assert.match(script, /nvm\/versions\/node/);
  // Un node_modules d'un autre compte est écarté une seule fois, sans
  // empiler des dossiers `.ancien-<horodatage>` à chaque exécution.
  assert.match(script, /mv "\$d" "\$d\.ancien"/);
  assert.doesNotMatch(script, /ancien-\$\( date/);
  assert.match(script, /\[ ! -O "\$d" \]/);
  // Sur un poste neuf, pm2 n'a aucun processus : l'étape les crée.
  // pm2 résout le script par rapport à --cwd : le chemin doit être absolu.
  assert.match(script, /pm2 start .*apps\/api\/server\.js/);
  assert.match(script, /pm2 start .*vite preview/);
  assert.match(script, /\/api\/health/);
  assert.match(script, /PRAGMA integrity_check/);
});

test('pré-vol du nouveau poste : détecte un dossier copié à la main', () => {
  const command = buildDestPreflightCommand(config, dest);
  assert.match(command, /PROJECT_PRESENT=/);
  assert.match(command, /REMOTE_HEAD=/);
  assert.match(command, /REMOTE_DB_BYTES=/);
  assert.match(command, /REMOTE_HOME=/);
  assert.match(command, /HOME_PROJECT_PRESENT=/);
  // git d'abord, lecture des fichiers .git en secours
  assert.match(command, /git -c safe\.directory/);
  assert.match(command, /rev-parse --short HEAD/);
  assert.match(command, /packed-refs/);
  assert.ok(
    command.indexOf('rev-parse --short HEAD') < command.indexOf('packed-refs'),
    'git doit être essayé avant les fichiers .git',
  );
  // La version écrite par la pré-copie passe avant git (.git n'est pas copié).
  assert.ok(
    command.indexOf(PRECOPY_MARKER) < command.indexOf('rev-parse --short HEAD'),
    'le marqueur de pré-copie doit être lu en premier',
  );
  assert.doesNotMatch(command, /mkdir |rsync -a/);

  const detected = evaluateChecks({
    source: sourceOk,
    dest: { ...destOk, DIR_EXISTS: '1', PROJECT_PRESENT: '1', REMOTE_HEAD: '69e96039' },
    config,
  });
  assert.ok(
    detected.checks.some((check) => check.ok && /déjà présent/.test(check.label)),
    'le code présent doit être signalé',
  );
  assert.ok(detected.checks.every((check) => check.ok));
  assert.equal(detected.precopySatisfied, true);
  assert.deepEqual(detected.errors, []);
});

test('dossier copié à un autre commit : pré-copie encore nécessaire', () => {
  const result = evaluateChecks({
    source: sourceOk,
    dest: {
      ...destOk,
      DIR_EXISTS: '1',
      PROJECT_PRESENT: '1',
      REMOTE_HEAD: 'aaaa1111',
      REMOTE_DB_BYTES: String(52 * 1024 * 1024),
    },
    config,
  });
  assert.equal(result.precopySatisfied, false);
  assert.ok(result.warnings.some((warning) => /relancez l’étape 1/.test(warning)));
  assert.ok(result.warnings.some((warning) => /remplacera par une copie cohérente/.test(warning)));
});

test('étape déjà faite : publicStep la marque comme inutile', () => {
  const step = publicStep(config, 'local', dest, 'precopy', undefined, true);
  assert.equal(step.satisfied, true);
  assert.equal(publicStep(config, 'local', dest, 'precopy').satisfied, false);
  assert.ok(step.commands.length > 0);
});

test('mot de passe SSH : askpass, jamais en argument', () => {
  assert.equal(hasSshPassword(), false);
  assert.ok(sshOptionArgs().includes('BatchMode=yes'));
  assert.equal(rsyncShell(config).includes('BatchMode=yes'), true);

  setSshPassword('mot-de-passe-de-test');
  assert.equal(hasSshPassword(), true);
  assert.ok(sshOptionArgs().includes('BatchMode=no'));
  assert.ok(sshOptionArgs().includes('NumberOfPasswordPrompts=1'));
  assert.ok(sshOptionArgs().includes('PubkeyAuthentication=no'));
  assert.ok(
    sshOptionArgs().some((arg) => arg.includes('password,keyboard-interactive')),
    'l’auth par mot de passe doit être prioritaire',
  );
  const shell = rsyncShell(config);
  assert.ok(shell.includes('BatchMode=no'));
  assert.equal(shell.includes('mot-de-passe-de-test'), false);
  assert.equal(
    buildStepScript(config, 'local', dest, 'start').includes('mot-de-passe-de-test'),
    false,
  );

  setSshPassword('');
  assert.equal(hasSshPassword(), false);
  assert.ok(rsyncShell(config).includes('BatchMode=yes'));
});

test('mot de passe SSH : oubli sans redémarrage', () => {
  setSshPassword('secret-a-oublier');
  assert.ok(askpassEnv().SSH_ASKPASS, 'le helper askpass doit exister');
  clearSshPassword();
  assert.equal(hasSshPassword(), false);
  assert.deepEqual(askpassEnv(), {}, 'plus de helper après oubli');
  assert.ok(sshOptionArgs().includes('BatchMode=yes'));
});

test('mot de passe SSH : étapes refusées depuis une autre cible', async () => {
  setSshPassword('secret');
  await assert.rejects(applyMigration(config, 'server', dest, 'start'), /Cette machine/);
  clearSshPassword();
});

test('refus ssh : message qui dit quoi faire', () => {
  clearSshPassword();
  assert.match(
    withSshHint('ssh: Permission denied (publickey,password)'),
    /saisissez le mot de passe/,
  );
  setSshPassword('mauvais');
  assert.match(withSshHint('Permission denied'), /refuse ce mot de passe/);
  assert.equal(withSshHint('Connection refused'), 'Connection refused');
  clearSshPassword();
});

test('destination de migration : mémorisée, sans mot de passe', () => {
  const base = normalizeConfig({});
  assert.deepEqual(base.migration, { host: '', dir: '', db: 'apps/api/vehicules.db' });

  const saved = sanitizeConfigInput(
    {
      migration: {
        host: 'emag@SRV-LOCMAT.local',
        dir: '/users/ladmin/eM@g',
        db: 'apps/api/vehicules.db',
      },
      sshPassword: 'jamais-enregistre',
    },
    base,
  );
  assert.equal(saved.migration.host, 'emag@SRV-LOCMAT.local');
  assert.equal(saved.migration.dir, '/users/ladmin/eM@g');
  assert.equal('sshPassword' in saved, false, 'le mot de passe ne doit pas être enregistré');

  // Un « Enregistrer » du formulaire Configuration garde la destination.
  const kept = sanitizeConfigInput({ config: { serverUser: 'reunion' } }, saved);
  assert.equal(kept.migration.host, 'emag@SRV-LOCMAT.local');
  assert.equal(kept.serverUser, 'reunion');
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
