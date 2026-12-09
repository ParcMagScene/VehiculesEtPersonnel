import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_OUTPUT = 200_000;

/**
 * Mot de passe SSH de la session. Il reste en mémoire seulement : il n'est
 * jamais écrit dans `config.json` ni passé en argument de commande (argv est
 * lisible par les autres processus). `ssh` le lit par SSH_ASKPASS.
 */
let sshPassword = '';
let askpassDir = '';

export function setSshPassword(value) {
  const next = typeof value === 'string' ? value : '';
  if (next === sshPassword) return;
  sshPassword = next;
  removeAskpass();
}

/** Ajoute la piste utile quand ssh refuse l’accès faute de mot de passe. */
export function withSshHint(message) {
  const text = String(message || '');
  if (!/Permission denied/i.test(text)) return text;
  return hasSshPassword()
    ? `${text} — le poste refuse ce mot de passe pour cet utilisateur`
    : `${text} — saisissez le mot de passe SSH de ce poste`;
}

export function hasSshPassword() {
  return sshPassword.length > 0;
}

/** Oublie le mot de passe de la session et efface le dossier temporaire. */
export function clearSshPassword() {
  sshPassword = '';
  removeAskpass();
}

function removeAskpass() {
  if (!askpassDir) return;
  try {
    fs.rmSync(askpassDir, { recursive: true, force: true });
  } catch {
    /* dossier temporaire déjà supprimé */
  }
  askpassDir = '';
}

process.on('exit', removeAskpass);

/**
 * Prépare le dossier temporaire de l'askpass (script 0700, mot de passe 0600)
 * et renvoie les variables d'environnement qui vont avec. Vide sans mot de
 * passe : `ssh` reste en `BatchMode`.
 */
export function askpassEnv() {
  if (!hasSshPassword()) return {};
  if (!askpassDir) {
    askpassDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emag-ssh-'));
    const script = path.join(askpassDir, 'askpass.sh');
    fs.writeFileSync(script, '#!/bin/sh\ncat "$SSH_ASKPASS_FILE"\n', { mode: 0o700 });
    fs.writeFileSync(path.join(askpassDir, 'password'), `${sshPassword}\n`, { mode: 0o600 });
  }
  return {
    SSH_ASKPASS: path.join(askpassDir, 'askpass.sh'),
    SSH_ASKPASS_REQUIRE: 'force',
    SSH_ASKPASS_FILE: path.join(askpassDir, 'password'),
    DISPLAY: process.env.DISPLAY || ':0',
  };
}

/**
 * Options ssh communes. Avec un mot de passe, on force l'authentification par
 * mot de passe : une clé chiffrée ou un agent ne peut plus prendre la main
 * (c'est la cause des « Permission denied » alors que le mot de passe est bon).
 */
export function sshOptionArgs() {
  const args = ['-o', 'ConnectTimeout=8', '-o', 'StrictHostKeyChecking=accept-new'];
  if (hasSshPassword()) {
    args.push(
      '-o',
      'BatchMode=no',
      '-o',
      'NumberOfPasswordPrompts=1',
      '-o',
      'PreferredAuthentications=password,keyboard-interactive',
      '-o',
      'PubkeyAuthentication=no',
    );
  } else {
    args.push('-o', 'BatchMode=yes');
  }
  return args;
}

/** Mêmes options, en une ligne pour les scripts (rsync -e, ssh imbriqué). */
export function sshOptionLine() {
  return sshOptionArgs().join(' ');
}

/** Exécute un binaire sans shell, avec timeout dur. */
export function runCommand(file, args, { cwd, timeoutMs = 60_000, env } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let done = false;

    const finish = (code, extra = '') => {
      if (done) return;
      done = true;
      resolve({
        code,
        stdout,
        stderr: stderr + extra,
        durationMs: Date.now() - started,
      });
    };

    let child;
    try {
      child = spawn(file, args, { cwd, env: env || process.env });
    } catch (error) {
      finish(-1, String(error?.message || error));
      return;
    }

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(-2, `\n[timeout après ${Math.round(timeoutMs / 1000)} s]`);
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      finish(-1, String(error?.message || error));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish(code ?? -1);
    });
  });
}

export function sshTarget(config) {
  return `${config.serverUser}@${config.serverHost}`;
}

/**
 * Un ssh non interactif ne charge pas le profil du shell : le PATH se limite à
 * /usr/bin:/bin:/usr/sbin:/sbin. node, npm et pm2 (nvm, volta, Homebrew)
 * manquent donc au poste distant. Ce préambule les remet, comme le pré-vol.
 */
export const REMOTE_PATH_PRELUDE = [
  'PATH="/opt/homebrew/opt/node/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"',
  'N=$( find "$HOME/.nvm/versions/node" "$HOME/.volta/bin" -maxdepth 3 -name node -type f 2>/dev/null | head -1 )',
  'if [ -n "$N" ]; then PATH="$(dirname "$N"):$PATH"; fi',
  'export PATH',
].join('; ');

/**
 * Exécute une commande sur la cible :
 *  - `local`  : cette machine (bash -lc), utile tant que PROD tourne dessus
 *  - `server` : le Mac mini, via ssh
 *
 * L'environnement askpass est ajouté dans les deux cas : un script local peut
 * lancer `ssh`/`rsync` vers le nouveau poste.
 */
export function runOnTarget(config, target, command, options = {}) {
  const env = { ...(options.env || process.env), ...askpassEnv() };
  if (target === 'local') {
    return runCommand('/bin/bash', ['-lc', command], {
      cwd: config.localProjectDir,
      ...options,
      env,
    });
  }

  const args = sshOptionArgs();
  if (config.sshIdentity) args.push('-i', config.sshIdentity);
  args.push(sshTarget(config), `${REMOTE_PATH_PRELUDE}; ${command}`);
  return runCommand('ssh', args, { ...options, env });
}
