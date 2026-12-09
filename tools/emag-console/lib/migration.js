/**
 * Migration guidée d'eM@g vers un nouveau poste distant (SSH).
 *
 * Principe : la console ne propose que trois étapes fixes, dérivées de la
 * configuration et d'un formulaire minimal.
 *
 *   1. precopy — rsync à chaud du code, de public/ et des données, hors base.
 *   2. final   — arrêt de la PROD, copie cohérente de la base avec
 *                `sqlite3 .backup`, transfert, bascule et contrôle d'intégrité
 *                à distance. L'ancien serveur reste arrêté mais intact.
 *   3. start   — installation, `npm run deploy` et contrôles sur le nouveau poste.
 *
 * Rien n'est écrit avant `planMigration` (lecture seule) et avant une
 * confirmation `confirm: true` côté serveur. Deux serveurs ne doivent jamais
 * servir le même domaine : la bascule réseau reste manuelle.
 */
import { runCommand, runOnTarget } from './remote.js';

export const MIGRATION_STEPS = [
  {
    id: 'precopy',
    label: '1. Pré-copie à chaud',
    detail:
      'rsync du code, de public/ et des données vers le nouveau poste. La PROD continue de tourner.',
    destructive: false,
    downtime: 'aucune',
  },
  {
    id: 'final',
    label: '2. Copie finale (gel + base)',
    detail:
      'Arrêt de la PROD, copie de la base avec sqlite3 .backup, transfert, bascule et contrôle d’intégrité sur le nouveau poste. L’ancien serveur reste arrêté.',
    destructive: true,
    downtime: '1 à 3 minutes',
  },
  {
    id: 'start',
    label: '3. Démarrage + contrôles',
    detail:
      'npm ci puis npm run deploy sur le nouveau poste, puis contrôles : /api/health, intégrité de la base, processus pm2.',
    destructive: false,
    downtime: 'aucune sur l’ancien serveur (déjà arrêté)',
  },
];

export const DEFAULT_DB = 'apps/api/vehicules.db';

/** Dossiers/fichiers exclus du rsync de code. */
export const COPY_EXCLUDES = [
  'node_modules',
  '.git',
  'backups',
  'logs',
  'apps/web/dist',
  '*.db',
  '*.db-wal',
  '*.db-shm',
  '.DS_Store',
];

/** Fichiers de configuration hors Git (copiés à l'étape finale). */
export const CONFIG_FILES = ['.env', '.env.local', 'apps/api/.env', 'mediamtx.yml'];

const MIN_FREE_KB = 1024 * 1024; // 1 Go de marge après la copie

export function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function projectDir(config, target) {
  return target === 'local' ? config.localProjectDir : config.serverProjectDir;
}

/**
 * Valide la destination : `utilisateur@hôte` et un chemin absolu.
 * Un `..` ou un caractère de contrôle est refusé.
 */
export function validateDestination(input) {
  const host = typeof input?.host === 'string' ? input.host.trim() : '';
  const rawDir = typeof input?.dir === 'string' ? input.dir.trim() : '';
  if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(host)) {
    return { ok: false, error: 'hôte SSH invalide — attendu utilisateur@hôte' };
  }
  if (
    !rawDir.startsWith('/') ||
    /[\u0000-\u001f]/.test(rawDir) ||
    rawDir.split('/').includes('..')
  ) {
    return { ok: false, error: 'dossier destination invalide — chemin absolu attendu' };
  }
  const dir = rawDir.replace(/\/+$/, '') || '/';
  if (dir === '/') return { ok: false, error: 'choisissez un dossier dédié, pas la racine' };
  const hostName = host.split('@')[1];
  return { ok: true, host, dir, hostName };
}

/** Options ssh utilisées par rsync (mêmes règles que lib/remote.js). */
export function rsyncShell(config) {
  const parts = [
    'ssh',
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=8',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  if (config.sshIdentity) parts.push('-i', config.sshIdentity);
  return `-e ${quote(parts.join(' '))}`;
}

/** Lit les lignes `CLE=valeur` produites par les scripts de pré-vol. */
export function parseKeyValues(stdout) {
  const out = {};
  for (const line of String(stdout || '').split('\n')) {
    const index = line.indexOf('=');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    if (!/^[A-Z0-9_]+$/.test(key)) continue;
    out[key] = line.slice(index + 1).trim();
  }
  return out;
}

export function buildSourcePreflightCommand(config, target, dbRel = DEFAULT_DB) {
  const dir = projectDir(config, target);
  const db = quote(dbRel);
  return [
    'set +e',
    `cd ${quote(dir)}`,
    'echo "SRC_DIR=$PWD"',
    `echo "DB_PRESENT=$( [ -f ${db} ] && echo 1 || echo 0 )"`,
    `echo "DB_BYTES=$( [ -f ${db} ] && wc -c < ${db} | tr -d ' ' || echo 0 )"`,
    `echo "WAL_BYTES=$( [ -f ${db}-wal ] && wc -c < ${db}-wal | tr -d ' ' || echo 0 )"`,
    `echo "PUBLIC_KB=$( du -sk public 2>/dev/null | awk '{print $1}' )"`,
    'echo "HEAD=$( git rev-parse --short HEAD 2>/dev/null )"',
    'echo "BRANCH=$( git rev-parse --abbrev-ref HEAD 2>/dev/null )"',
    'echo "DIRTY=$( git status --porcelain 2>/dev/null | wc -l | tr -d \' \' )"',
    `echo "INTEGRITY=$( sqlite3 -readonly ${db} 'PRAGMA integrity_check;' 2>&1 | head -1 )"`,
    `echo "TABLES=$( sqlite3 -readonly ${db} "select count(*) from sqlite_master where type='table';" 2>/dev/null )"`,
  ].join('\n');
}

export function buildDestPreflightCommand(config, destination) {
  const dir = quote(destination.dir);
  const parent = quote(destination.dir.split('/').slice(0, -1).join('/') || '/');
  return [
    'set +e',
    'echo "OS=$( uname -s )"',
    'echo "REMOTE_HOST=$( uname -n )"',
    'echo "NODE=$( node -v 2>/dev/null )"',
    'echo "RSYNC=$( rsync --version 2>/dev/null | head -1 | awk \'{print $2}\' )"',
    'echo "SQLITE=$( sqlite3 --version 2>/dev/null | awk \'{print $1}\' )"',
    'echo "CURL=$( curl --version 2>/dev/null | head -1 | awk \'{print $2}\' )"',
    'echo "PM2=$( pm2 -v 2>/dev/null | tail -1 )"',
    `echo "DIR_EXISTS=$( [ -d ${dir} ] && echo 1 || echo 0 )"`,
    `echo "PARENT_WRITABLE=$( [ -d ${parent} ] && [ -w ${parent} ] && echo 1 || echo 0 )"`,
    `echo "FREE_KB=$( df -Pk ${parent} 2>/dev/null | awk 'NR==2{print $4}' )"`,
    `echo "PORT_API_BUSY=$( lsof -ti tcp:${config.ports.prodHttpApi} -sTCP:LISTEN 2>/dev/null | wc -l | tr -d ' ' )"`,
    `echo "PORT_FRONT_BUSY=$( lsof -ti tcp:${config.ports.prodFront} -sTCP:LISTEN 2>/dev/null | wc -l | tr -d ' ' )"`,
  ].join('\n');
}

/**
 * Construit les contrôles lisibles à partir des deux pré-vols.
 * Aucune écriture : les valeurs viennent de commandes de lecture.
 */
export function evaluateChecks({
  source,
  dest,
  config,
  dbRel = DEFAULT_DB,
  destinationDir = '',
  minFreeKb = MIN_FREE_KB,
}) {
  const checks = [];
  const errors = [];
  const warnings = [];
  const add = (ok, label, detail, level = 'error') => {
    checks.push({ ok, label, detail });
    if (!ok) {
      if (level === 'error') errors.push(`${label} : ${detail}`);
      else warnings.push(`${label} : ${detail}`);
    }
  };

  const dbBytes = Number(source.DB_BYTES || 0);
  const publicKb = Number(source.PUBLIC_KB || 0);
  const needKb = Math.ceil(dbBytes / 1024) + publicKb + minFreeKb;

  add(source.DB_PRESENT === '1', 'Base présente', dbRel);
  if (source.DB_PRESENT === '1') {
    add(
      source.INTEGRITY === 'ok',
      'Intégrité de la base (lecture seule)',
      source.INTEGRITY || 'aucune réponse de sqlite3',
      /^(unable to open|Error)/i.test(source.INTEGRITY || '') ? 'warning' : 'error',
    );
  }

  add(
    dest.OS === 'Darwin' || dest.OS === 'Linux',
    'Poste distant joignable',
    dest.OS || 'aucune réponse',
  );
  add(
    /^v(2[2-9]|[3-9]\d)\./.test(dest.NODE || ''),
    'Node 22 ou plus',
    dest.NODE || 'node introuvable',
  );
  add(Boolean(dest.RSYNC), 'rsync présent', dest.RSYNC || 'introuvable');
  add(Boolean(dest.SQLITE), 'sqlite3 présent', dest.SQLITE || 'introuvable');
  add(Boolean(dest.CURL), 'curl présent', dest.CURL || 'introuvable');
  add(
    dest.DIR_EXISTS === '1' || dest.PARENT_WRITABLE === '1',
    'Dossier destination utilisable',
    dest.DIR_EXISTS === '1'
      ? `${destinationDir} existe`
      : `${destinationDir} sera créé (parent inscriptible : ${dest.PARENT_WRITABLE ?? '—'})`,
  );
  add(
    Number(dest.FREE_KB || 0) >= needKb,
    'Espace disque suffisant',
    `${Math.round(Number(dest.FREE_KB || 0) / 1024)} Mo libres, ${Math.round(needKb / 1024)} Mo nécessaires`,
  );

  if (!dest.OS) {
    // Poste injoignable : inutile d’avertir sur ses ports.
  } else if (dest.PORT_API_BUSY === '0' && dest.PORT_FRONT_BUSY === '0') {
    checks.push({
      ok: true,
      label: 'Ports PROD libres sur le nouveau poste',
      detail: `API :${config.ports.prodHttpApi}, front :${config.ports.prodFront}`,
    });
  } else {
    warnings.push(
      'Des ports PROD sont déjà utilisés sur le nouveau poste : arrêtez l’ancienne instance avant l’étape 3.',
    );
  }

  if (source.WAL_BYTES && source.WAL_BYTES !== '0') {
    warnings.push(
      `Journal WAL actif (${Math.round(Number(source.WAL_BYTES) / 1024 / 1024)} Mo) : la copie passe par sqlite3 .backup, jamais par cp.`,
    );
  }
  if (source.DIRTY && source.DIRTY !== '0') {
    warnings.push(
      `${source.DIRTY} fichier(s) non commités dans l’arbre copié : la PROD les sert déjà, le nouveau poste les aura aussi.`,
    );
  }
  warnings.push('.git et backups/ ne sont pas copiés. Les utilisateurs devront se reconnecter.');
  warnings.push(
    'La bascule réseau (DuckDNS, redirection 80/443, Caddy) reste manuelle : ne laissez jamais les deux serveurs servir le même domaine.',
  );

  return { checks, errors, warnings, needKb, dbBytes, publicKb };
}

/** Liste lisible des commandes d'une étape (affichée dans le plan). */
export function describeStep(config, target, destination, step, dbRel = DEFAULT_DB) {
  const dir = projectDir(config, target);
  const remote = `${destination.host}:${destination.dir}`;
  const shell = rsyncShell(config);
  const excludes = COPY_EXCLUDES.map((pattern) => `--exclude ${quote(pattern)}`).join(' ');
  const { api, web, bin } = config.pm2;
  const snap = 'backups/migration-<horodatage>.db';
  const remoteDb = `${destination.dir}/${dbRel}`;
  const sshDest = (command) => `ssh ${destination.host} ${quote(command)}`;

  switch (step) {
    case 'precopy':
      return [
        `cd ${dir}`,
        `rsync -a ${excludes} ${shell} ./ ${quote(remote + '/')}`,
        '# hors base, backups/, node_modules, .git',
      ];
    case 'final':
      return [
        `cd ${dir}`,
        `${bin} stop ${quote(api)} ${quote(web)}   # gel de la PROD`,
        `mkdir -p backups`,
        `sqlite3 ${dbRel} ".backup '${snap}'"`,
        `sqlite3 -readonly ${snap} 'PRAGMA integrity_check;'`,
        `rsync -a --checksum ${shell} ${snap} ${quote(remote + '/apps/api/vehicules.db.rsync-tmp')}`,
        sshDest(
          `cd ${destination.dir} && rm -f ${dbRel}-wal ${dbRel}-shm && mv ${dbRel}.rsync-tmp ${dbRel}`,
        ),
        `rsync -a ${shell} ssl/ ${quote(remote + '/ssl/')}   (si présent)`,
        ...CONFIG_FILES.filter((file) => file !== 'mediamtx.yml').map(
          (file) => `rsync -a ${shell} ${file} ${quote(remote + '/' + file)}   (si présent)`,
        ),
        `rsync -a ${shell} mediamtx.yml ${quote(remote + '/mediamtx.yml')}   (si présent)`,
        sshDest(`sqlite3 -readonly ${remoteDb} 'PRAGMA integrity_check;'`),
      ];
    case 'start':
      return [
        sshDest(`cd ${destination.dir} && npm ci --no-audit --no-fund`),
        sshDest(`cd ${destination.dir} && npm run deploy`),
        sshDest(`curl -fsS http://127.0.0.1:${config.ports.prodHttpApi}/api/health`),
        sshDest(`sqlite3 -readonly ${remoteDb} 'PRAGMA integrity_check;'`),
        sshDest(`${bin} jlist`),
      ];
    default:
      return [];
  }
}

/** Script réellement exécuté pour une étape. */
export function buildStepScript(config, target, destination, step, dbRel = DEFAULT_DB) {
  const dir = projectDir(config, target);
  const remote = `${destination.host}:${destination.dir}`;
  const shell = rsyncShell(config);
  const excludes = COPY_EXCLUDES.map((pattern) => `--exclude ${quote(pattern)}`).join(' ');
  const { api, web, bin } = config.pm2;
  const remoteDb = `${destination.dir}/${dbRel}`;

  if (step === 'precopy') {
    return [
      'set -e',
      `cd ${quote(dir)}`,
      'echo "→ rsync du code vers le nouveau poste (hors base)"',
      `rsync -a ${excludes} ${shell} --info=stats2 ./ ${quote(remote + '/')}`,
      'echo "✅ pré-copie terminée"',
    ].join('\n');
  }

  if (step === 'final') {
    return [
      'set -e',
      `cd ${quote(dir)}`,
      'snap="backups/migration-$(date +%Y%m%d-%H%M%S).db"',
      'mkdir -p backups',
      `echo "1/6 gel de la PROD"`,
      `${bin} stop ${quote(api)} ${quote(web)} >/dev/null 2>&1 || true`,
      `echo "2/6 copie cohérente de la base"`,
      `sqlite3 ${dbRel} ".backup '$snap'"`,
      `check=$(sqlite3 -readonly "$snap" 'PRAGMA integrity_check;' | head -1)`,
      `if [ "$check" != "ok" ]; then echo "❌ copie incohérente : $check"; exit 3; fi`,
      'echo "3/6 envoi de la base"',
      `rsync -a --checksum ${shell} "$snap" ${quote(remote + '/' + dbRel + '.rsync-tmp')}`,
      'echo "4/6 bascule de la base sur le nouveau poste"',
      `ssh ${destination.host} ${quote(`cd ${destination.dir} && rm -f ${dbRel}-wal ${dbRel}-shm && mv ${dbRel}.rsync-tmp ${dbRel}`)}`,
      'echo "5/6 fichiers de données"',
      `[ -d ssl ] && rsync -a ${shell} ssl/ ${quote(remote + '/ssl/')} || true`,
      ...CONFIG_FILES.map(
        (file) =>
          `[ -f ${quote(file)} ] && rsync -a ${quote(file)} ${quote(remote + '/' + file)} || true`,
      ),
      'echo "6/6 contrôle d’intégrité sur le nouveau poste"',
      `ssh ${destination.host} ${quote(`sqlite3 -readonly ${remoteDb} 'PRAGMA integrity_check;' | head -1`)}`,
      'echo "✅ base copiée. L’ancien serveur est arrêté ; lancez l’étape 3."',
    ].join('\n');
  }

  if (step === 'start') {
    const healthUrl = `http://127.0.0.1:${config.ports.prodHttpApi}/api/health`;
    const healthHttps = `https://127.0.0.1:${config.ports.prodHttpsApi}/api/health`;
    return [
      'set -e',
      'echo "1/4 installation des dépendances"',
      `ssh ${destination.host} ${quote(`cd ${destination.dir} && npm ci --no-audit --no-fund`)}`,
      'echo "2/4 build et démarrage (npm run deploy)"',
      `ssh ${destination.host} ${quote(`cd ${destination.dir} && npm run deploy`)}`,
      'echo "3/4 contrôle /api/health"',
      'ok=0',
      'for i in $(seq 1 30); do',
      `  if ssh ${destination.host} ${quote(`curl -fsSk -o /dev/null ${healthUrl} || curl -fsS -o /dev/null ${healthHttps}`)}; then ok=1; break; fi`,
      '  sleep 2',
      'done',
      'if [ "$ok" != 1 ]; then echo "❌ /api/health ne répond pas sur le nouveau poste"; exit 4; fi',
      'echo "4/4 intégrité de la base + processus pm2"',
      `ssh ${destination.host} ${quote(`sqlite3 -readonly ${remoteDb} 'PRAGMA integrity_check;' | head -1`)}`,
      `ssh ${destination.host} ${quote(`${bin} jlist`)}`,
      'echo "✅ nouveau poste en service — vérifiez une réservation, une photo, une caméra et le client TV."',
    ].join('\n');
  }

  throw new Error(`Étape inconnue : ${step}`);
}

export function isStep(id) {
  return MIGRATION_STEPS.some((step) => step.id === id);
}

/** Résumé renvoyé au navigateur (aucun script complet n'est exposé). */
export function publicStep(config, target, destination, step, dbRel = DEFAULT_DB) {
  const meta = MIGRATION_STEPS.find((entry) => entry.id === step);
  return {
    ...meta,
    commands: describeStep(config, target, destination, step, dbRel),
  };
}

/** Lecture seule : pré-vol de la source (sur la cible choisie). */
export async function readSource(config, target, dbRel = DEFAULT_DB) {
  const result = await runOnTarget(
    config,
    target,
    buildSourcePreflightCommand(config, target, dbRel),
    {
      timeoutMs: 30_000,
    },
  );
  return {
    ok: result.code === 0,
    values: parseKeyValues(result.stdout),
    error: result.code === 0 ? '' : (result.stderr || result.stdout).trim().slice(-400),
    durationMs: result.durationMs,
  };
}

/** Lecture seule : pré-vol du nouveau poste. */
export async function readDestination(config, destination) {
  const result = await runSshCommand(
    config,
    destination.host,
    buildDestPreflightCommand(config, destination),
    { timeoutMs: 30_000 },
  );
  return {
    ok: result.code === 0,
    values: parseKeyValues(result.stdout),
    error: result.code === 0 ? '' : (result.stderr || result.stdout).trim().slice(-400),
    durationMs: result.durationMs,
  };
}

/** Pré-vol complet, en lecture seule : source + nouveau poste. */
export async function planMigration(config, target, destination, dbRel = DEFAULT_DB) {
  const [source, destinationState] = await Promise.all([
    readSource(config, target, dbRel),
    readDestination(config, destination),
  ]);
  const evaluated = evaluateChecks({
    source: source.values,
    dest: destinationState.values,
    config,
    dbRel,
    destinationDir: destination.dir,
  });
  const errors = [...evaluated.errors];
  if (!source.ok) errors.unshift(`source : ${source.error || 'lecture impossible'}`);
  if (!destinationState.ok) {
    errors.unshift(`nouveau poste : ${destinationState.error || 'ssh impossible'}`);
  }
  if (source.values.SRC_DIR && source.values.SRC_DIR === destination.dir) {
    errors.push(
      'La destination est le dossier source : choisissez un autre poste ou un autre dossier.',
    );
  }

  return {
    ok: errors.length === 0,
    target,
    destination,
    dbRel,
    checkedAt: new Date().toISOString(),
    source: { ...source.values, error: source.error, durationMs: source.durationMs },
    dest: {
      ...destinationState.values,
      error: destinationState.error,
      durationMs: destinationState.durationMs,
    },
    checks: evaluated.checks,
    warnings: evaluated.warnings,
    errors,
    needKb: evaluated.needKb,
    steps: MIGRATION_STEPS.map((step) => publicStep(config, target, destination, step.id, dbRel)),
  };
}

function stepTimeout(step) {
  if (step === 'precopy') return 40 * 60_000;
  if (step === 'final') return 20 * 60_000;
  return 60 * 60_000;
}

/** Vérifie en lecture seule que l’étape précédente a bien eu lieu. */
export async function checkStepPrerequisites(config, destination, step, dbRel = DEFAULT_DB) {
  if (step === 'precopy') return { ok: true };
  const remoteDb = `${destination.dir}/${dbRel}`;
  const checks =
    step === 'final'
      ? [`test -f ${quote(`${destination.dir}/apps/api/package.json`)}`]
      : [`test -f ${quote(remoteDb)}`, `test -d ${quote(`${destination.dir}/node_modules`)}`];
  const result = await runSshCommand(config, destination.host, checks.join(' && '), {
    timeoutMs: 20_000,
  });
  if (result.code === 0) return { ok: true };
  if (
    /ssh: |Permission denied|Connection refused|Could not resolve|timed out/i.test(
      result.stderr || '',
    )
  ) {
    return {
      ok: false,
      error: `Nouveau poste injoignable : ${(result.stderr || '').trim().slice(-200)}`,
    };
  }
  return {
    ok: false,
    error:
      step === 'final'
        ? 'Le code n’est pas encore sur le nouveau poste : lancez d’abord l’étape 1 (pré-copie).'
        : 'La base ou les dépendances manquent sur le nouveau poste : lancez d’abord l’étape 2 (copie finale).',
  };
}

/** Exécute une étape confirmée, depuis la machine source, en SSH vers le nouveau poste. */
export async function applyMigration(config, target, destination, step, dbRel = DEFAULT_DB) {
  if (!isStep(step)) throw new Error(`Étape inconnue : ${step}`);
  const script = buildStepScript(config, target, destination, step, dbRel);
  const result = await runOnTarget(config, target, script, {
    timeoutMs: stepTimeout(step),
    cwd: '/',
  });
  return {
    step,
    ok: result.code === 0,
    code: result.code,
    durationMs: result.durationMs,
    output: (result.stdout || '').trim(),
    error: (result.stderr || '').trim().slice(-1200),
  };
}

/** ssh vers un hôte arbitraire, mêmes garde-fous que lib/remote.js. */
export function runSshCommand(config, host, command, options = {}) {
  if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(host)) {
    return Promise.resolve({ code: -1, stdout: '', stderr: 'hôte invalide', durationMs: 0 });
  }
  const args = [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=8',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  if (config.sshIdentity) args.push('-i', config.sshIdentity);
  args.push(host, command);
  return runCommand('ssh', args, options);
}
