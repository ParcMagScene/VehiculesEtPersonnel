import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  askpassEnv,
  runCommand,
  runOnTarget,
  sshOptionArgs,
  sshTarget,
  withSshHint,
} from './remote.js';

/**
 * Sauvegarde de la base PROD vers ce poste.
 *
 * La copie ne se fait jamais par `cp` : la base est en WAL, une copie de
 * fichier pendant une écriture donne un fichier incohérent. On demande à
 * sqlite3 une sauvegarde cohérente (`.backup`), puis on rapatrie ce fichier
 * avec `scp` et on vérifie son intégrité en local.
 */

/** Libellé affiché par l'interface à la place d'une commande shell. */
export const BACKUP_COMMAND = 'sqlite3 .backup sur la cible, puis copie vers ce poste';

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Chemin de la base, relatif au dossier du projet, côté serveur. */
export function databaseRelativePath(config) {
  return config.migration?.db || 'apps/api/vehicules.db';
}

/**
 * Commande exécutée sur la cible : crée `backups/emag-<horodatage>.db` avec
 * `.backup` et affiche le chemin absolu derrière un marqueur.
 */
export function buildSnapshotCommand(config) {
  const db = quote(databaseRelativePath(config));
  return [
    `cd ${quote(config.serverProjectDir)}`,
    'mkdir -p backups',
    'ts=$(date +%Y%m%d-%H%M%S)',
    'snap="backups/emag-$ts.db"',
    `sqlite3 ${db} ".backup '$snap'"`,
    'ls -l "$snap"',
    'echo "__SNAP__$(pwd)/$snap"',
  ].join(' && ');
}

function localBackupDir(config) {
  return config.backupLocalDir || path.join(os.homedir(), 'emag-backups');
}

/** Contrôle d'intégrité local, quand sqlite3 est présent sur ce poste. */
async function checkIntegrity(file) {
  const result = await runCommand('sqlite3', [file, 'pragma quick_check;'], { timeoutMs: 60_000 });
  if (result.code === -1) return { checked: false, ok: true, detail: 'sqlite3 absent du poste' };
  if (result.code !== 0) {
    return {
      checked: true,
      ok: false,
      detail: (result.stderr || result.stdout).trim().slice(-300),
    };
  }
  const answer = (result.stdout || '').trim();
  // Le contrôle ouvre la base : sqlite3 crée des fichiers -shm/-wal à côté.
  // On les retire pour laisser un dossier de sauvegarde propre.
  for (const suffix of ['-shm', '-wal']) {
    try {
      fs.rmSync(`${file}${suffix}`, { force: true });
    } catch {
      /* fichier déjà absent */
    }
  }
  return { checked: true, ok: answer === 'ok', detail: answer || '(réponse vide)' };
}

/**
 * Sauvegarde la base de la cible vers ce poste et renvoie le même format que
 * les autres actions (`ok`, `output`, `error`, `durationMs`).
 */
export async function backupDatabaseToLocal(config, target) {
  const started = Date.now();
  const destDir = localBackupDir(config);

  const snapshot = await runOnTarget(config, target, buildSnapshotCommand(config), {
    timeoutMs: 180_000,
  });
  if (snapshot.code !== 0) {
    return {
      action: 'db:backup',
      command: BACKUP_COMMAND,
      target,
      ok: false,
      code: snapshot.code,
      durationMs: Date.now() - started,
      output: (snapshot.stdout || '').trim(),
      error: withSshHint((snapshot.stderr || snapshot.stdout || 'sauvegarde impossible').trim()),
    };
  }

  const marker = (snapshot.stdout || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes('__SNAP__'))
    .pop();
  const sourcePath = marker ? marker.split('__SNAP__')[1]?.trim() : '';
  if (!sourcePath) {
    return {
      action: 'db:backup',
      command: BACKUP_COMMAND,
      target,
      ok: false,
      code: 1,
      durationMs: Date.now() - started,
      output: (snapshot.stdout || '').trim(),
      error: 'chemin de la sauvegarde introuvable dans la sortie',
    };
  }

  fs.mkdirSync(destDir, { recursive: true });
  const localPath = path.join(destDir, path.basename(sourcePath));

  if (target === 'local') {
    fs.copyFileSync(sourcePath, localPath);
  } else {
    const args = sshOptionArgs();
    if (config.sshIdentity) args.push('-i', config.sshIdentity);
    args.push(`${sshTarget(config)}:${sourcePath}`, destDir);
    const copy = await runCommand('scp', args, {
      timeoutMs: 600_000,
      env: { ...process.env, ...askpassEnv() },
    });
    if (copy.code !== 0) {
      return {
        action: 'db:backup',
        target,
        ok: false,
        code: copy.code,
        durationMs: Date.now() - started,
        output: (copy.stdout || '').trim(),
        error: withSshHint((copy.stderr || 'copie locale impossible').trim()),
      };
    }
  }

  const size = fs.statSync(localPath).size;
  const integrity = await checkIntegrity(localPath);
  if (!integrity.ok) {
    return {
      action: 'db:backup',
      command: BACKUP_COMMAND,
      target,
      ok: false,
      code: 1,
      durationMs: Date.now() - started,
      localPath,
      output: (snapshot.stdout || '').trim(),
      error: `copie reçue mais contrôle d'intégrité en échec : ${integrity.detail}`,
    };
  }

  const mo = (size / (1024 * 1024)).toFixed(1);
  return {
    action: 'db:backup',
    command: BACKUP_COMMAND,
    target,
    ok: true,
    code: 0,
    durationMs: Date.now() - started,
    localPath,
    output: [
      `Sauvegarde : ${localPath}`,
      `${mo} Mo, contrôle d'intégrité : ${integrity.checked ? integrity.detail : 'non vérifié'}`,
      `Copie serveur : ${sourcePath}`,
    ].join('\n'),
    error: '',
  };
}
