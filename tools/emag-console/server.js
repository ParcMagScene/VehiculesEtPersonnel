#!/usr/bin/env node
/**
 * eM@g — console d'administration locale.
 *
 * Sert une petite UI sur 127.0.0.1 uniquement, qui pilote le Mac mini (serveur)
 * en SSH : état PROD/DEV, démarrage/arrêt/redémarrage, déploiement, journaux,
 * et liste des accès (Prod, Dev, Mobile, DashboardTV).
 *
 * Aucune commande libre n'est exposée : seules les actions de lib/actions.js
 * peuvent être lancées, avec des commandes dérivées de la configuration.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  CONFIG_PATH,
  buildAccessMatrix,
  buildLinks,
  loadConfig,
  sanitizeConfigInput,
  saveConfig,
} from './lib/config.js';
import { buildAccessPdf, buildGuidePdf } from './lib/pdf.js';
import { FIXED_PORTS, GUIDED_PORTS, applyPortChanges, planPortChanges } from './lib/ports.js';
import { MAX_ENTRIES, buildBrowseCommand, parseBrowseOutput, placeLabel } from './lib/browse.js';
import {
  clearSshPassword,
  hasSshPassword,
  runOnTarget,
  setSshPassword,
  sshTarget,
  withSshHint,
} from './lib/remote.js';
import {
  ACTIONS,
  buildCommand,
  buildLogsCommand,
  buildStatusCommand,
  isAction,
} from './lib/actions.js';
import { probeAll } from './lib/probes.js';
import { backupDatabaseToLocal } from './lib/backup.js';
import {
  applyMigration,
  buildDestPreflightCommand,
  checkStepPrerequisites,
  isStep,
  parseKeyValues,
  planMigration,
  runSshCommand,
  validateDestination,
} from './lib/migration.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TARGETS = new Set(['server', 'local']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** Une seule action mutante à la fois par cible (pas de double déploiement). */
const busy = new Map();

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > limit) {
        reject(new Error('corps de requête trop volumineux'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

// Port réellement écouté, renseigné au démarrage (EMAG_CONSOLE_PORT ou config).
let activeConsolePort = 0;

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // curl / CLI local, pas de navigateur
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const port = activeConsolePort || loadConfig().consolePort;
  return (
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
    Number(url.port || 80) === port
  );
}

function parsePm2(stdout) {
  const start = stdout.indexOf('[');
  if (start === -1) throw new Error('sortie pm2 illisible');
  return JSON.parse(stdout.slice(start)).map((proc) => ({
    name: proc.name,
    status: proc?.pm2_env?.status || 'unknown',
    restarts: proc?.pm2_env?.restart_time ?? null,
    uptimeMs: proc?.pm2_env?.pm_uptime ? Date.now() - proc.pm2_env.pm_uptime : null,
    cpu: proc?.monit?.cpu ?? null,
    memory: proc?.monit?.memory ?? null,
    port: proc?.pm2_env?.PORT ? Number(proc.pm2_env.PORT) : null,
  }));
}

async function collectStatus(target) {
  const config = loadConfig();
  const [pm2Result, probes] = await Promise.all([
    runOnTarget(config, target, buildStatusCommand(config), { timeoutMs: 15_000 }),
    probeAll(config),
  ]);

  let apps = [];
  let error = null;
  if (pm2Result.code === 0) {
    try {
      apps = parsePm2(pm2Result.stdout);
    } catch (parseError) {
      error = parseError.message;
    }
  } else {
    error = (pm2Result.stderr || pm2Result.stdout || 'échec de pm2 jlist').trim().slice(-800);
  }

  return {
    target,
    checkedAt: new Date().toISOString(),
    ssh: {
      ok: pm2Result.code === 0,
      durationMs: pm2Result.durationMs,
      error,
      host: target === 'local' ? 'local' : sshTarget(config),
    },
    apps,
    probes,
    busy: busy.get(target) || null,
  };
}

// L'appelant a déjà vérifié l'action : seule la route POST /api/action appelle
// cette fonction, et elle refuse une action inconnue en 400.
async function runAction(target, action) {
  if (busy.has(target)) throw new Error(`Une action est déjà en cours (${busy.get(target)})`);

  const config = loadConfig();

  // La sauvegarde de la base n'est pas une commande unique : snapshot
  // `sqlite3 .backup` sur la cible, copie vers ce poste, contrôle d'intégrité.
  if (action === 'db:backup') {
    busy.set(target, action);
    try {
      return await backupDatabaseToLocal(config, target);
    } finally {
      busy.delete(target);
    }
  }

  const command = buildCommand(config, action, target);
  busy.set(target, action);
  try {
    const result = await runOnTarget(config, target, command, {
      timeoutMs: ACTIONS[action].timeoutMs,
    });
    return {
      action,
      target,
      command,
      ok: result.code === 0,
      code: result.code,
      durationMs: result.durationMs,
      output: `${result.stdout}`.trim(),
      // Un refus « Permission denied » sur le poste distant vient presque
      // toujours d'un mot de passe absent : on ajoute la piste.
      error:
        target === 'server' ? withSshHint(`${result.stderr}`.trim()) : `${result.stderr}`.trim(),
    };
  } finally {
    busy.delete(target);
  }
}

function serveStatic(req, res, pathname) {
  const safe = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(PUBLIC_DIR, path.normalize(safe));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const { pathname, searchParams } = url;

  try {
    if (req.method === 'GET' && pathname === '/api/config') {
      const config = loadConfig();
      return json(res, 200, {
        config,
        links: buildLinks(config),
        access: buildAccessMatrix(config),
        guidedPorts: GUIDED_PORTS,
        fixedPorts: FIXED_PORTS,
        configPath: CONFIG_PATH,
      });
    }

    if (req.method === 'PUT' && pathname === '/api/config') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const config = saveConfig(sanitizeConfigInput(body));
      return json(res, 200, {
        config,
        links: buildLinks(config),
        access: buildAccessMatrix(config),
        guidedPorts: GUIDED_PORTS,
        fixedPorts: FIXED_PORTS,
        configPath: CONFIG_PATH,
      });
    }

    // Aperçu sans écriture : adresses calculées depuis le formulaire, pour
    // que taper l'utilisateur ou l'hôte SSH mette à jour les filigranes.
    if (req.method === 'POST' && pathname === '/api/config/preview') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      return json(res, 200, { links: buildLinks(sanitizeConfigInput(body, loadConfig())) });
    }

    // Mode guidé PROD : aperçu sans écriture, puis application confirmée.
    if (req.method === 'POST' && pathname === '/api/ports/plan') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const target = body.target || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      if (busy.has(target)) {
        return json(res, 409, { error: `Une action est déjà en cours (${busy.get(target)})` });
      }
      return json(res, 200, await planPortChanges(loadConfig(), target, body.ports));
    }

    if (req.method === 'POST' && pathname === '/api/ports/apply') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const target = body.target || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      if (body.confirm !== true) return json(res, 400, { error: 'confirmation requise' });
      if (busy.has(target)) {
        return json(res, 409, { error: `Une action est déjà en cours (${busy.get(target)})` });
      }
      busy.set(target, 'ports:apply');
      try {
        const config = loadConfig();
        const result = await applyPortChanges(config, target, body.ports);
        if (result.applied) {
          saveConfig({ ...config, ports: { ...config.ports, ...result.values } });
        }
        return json(res, 200, result);
      } finally {
        busy.delete(target);
      }
    }

    // Migration guidée : mémorise la destination saisie (sans mot de passe).
    if (req.method === 'POST' && pathname === '/api/migration/destination') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const destination = validateDestination(body.destination);
      if (!destination.ok) return json(res, 400, { error: destination.error });
      const config = loadConfig();
      const dbRel =
        typeof body.dbRel === 'string' && /^[\w./-]+\.db$/.test(body.dbRel)
          ? body.dbRel
          : config.migration.db;
      const saved = saveConfig({
        ...config,
        migration: { host: destination.host, dir: destination.dir, db: dbRel },
      });
      return json(res, 200, { migration: saved.migration });
    }

    // Migration guidée : aperçu en lecture seule (aucune écriture).
    if (req.method === 'POST' && pathname === '/api/migration/plan') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const target = body.target || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      const destination = validateDestination(body.destination);
      if (!destination.ok) return json(res, 400, { error: destination.error });
      if (busy.has(target)) {
        return json(res, 409, { error: `Une action est déjà en cours (${busy.get(target)})` });
      }
      const dbRel =
        typeof body.dbRel === 'string' && /^[\w./-]+\.db$/.test(body.dbRel)
          ? body.dbRel
          : undefined;
      return json(res, 200, await planMigration(loadConfig(), target, destination, dbRel));
    }

    // Migration guidée : application d'une étape, après confirmation explicite.
    if (req.method === 'POST' && pathname === '/api/migration/apply') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const target = body.target || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      if (body.confirm !== true) return json(res, 400, { error: 'confirmation requise' });
      if (!isStep(body.step)) return json(res, 400, { error: 'étape inconnue' });
      const destination = validateDestination(body.destination);
      if (!destination.ok) return json(res, 400, { error: destination.error });
      if (busy.has(target)) {
        return json(res, 409, { error: `Une action est déjà en cours (${busy.get(target)})` });
      }
      const config = loadConfig();
      const dbRel =
        typeof body.dbRel === 'string' && /^[\w./-]+\.db$/.test(body.dbRel)
          ? body.dbRel
          : undefined;
      const prerequisite = await checkStepPrerequisites(config, destination, body.step, dbRel);
      if (!prerequisite.ok) return json(res, 409, { error: prerequisite.error });
      busy.set(target, `migration:${body.step}`);
      try {
        return json(res, 200, await applyMigration(config, target, destination, body.step, dbRel));
      } finally {
        busy.delete(target);
      }
    }

    // Récapitulatif imprimable : tous les ports/adresses + règles pare-feu.
    if (req.method === 'GET' && pathname === '/api/report.pdf') {
      const config = loadConfig();
      const pdf = buildAccessPdf(config, buildAccessMatrix(config), {
        links: buildLinks(config),
      });
      const date = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="emag-acces-pare-feu-${date}.pdf"`,
        'Content-Length': pdf.length,
        'Cache-Control': 'no-store',
      });
      res.end(pdf);
      return;
    }

    // Guide d'accès pour les collaborateurs : production, mobile (QR codes) et
    // installation du certificat. Rien d'autre n'y figure.
    if (req.method === 'GET' && pathname === '/api/guide.pdf') {
      const config = loadConfig();
      const links = buildLinks(config);
      const prodUrl = links.find((link) => link.id === 'prod')?.url || `https://${config.publicHost}/`;
      const mobileUrl =
        config.serviceUrls?.mobile ||
        links.find((link) => link.id === 'mobile')?.url ||
        `${prodUrl}#/mobile`;
      // Le certificat se télécharge depuis une page en HTTP (port 80) : un
      // téléphone qui ne le connaît pas encore ne peut pas ouvrir la page HTTPS.
      const caUrl = `${prodUrl.replace(/\/+$/, '').replace(/^https:/, 'http:')}/ca`;
      const pdf = buildGuidePdf(config, { prodUrl, mobileUrl, caUrl });
      const date = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="emag-guide-acces-${date}.pdf"`,
        'Content-Length': pdf.length,
        'Cache-Control': 'no-store',
      });
      res.end(pdf);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/status') {
      const target = searchParams.get('target') || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      return json(res, 200, await collectStatus(target));
    }

    if (req.method === 'POST' && pathname === '/api/action') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const target = body.target || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      // Le champ Configuration est envoyé avec l'action : un champ vide laisse
      // le mot de passe déjà mémorisé en place.
      if (typeof body.password === 'string' && body.password !== '') {
        setSshPassword(body.password);
      }
      // Action hors liste blanche : erreur du client, pas du serveur.
      if (!isAction(body.action))
        return json(res, 400, { error: `Action inconnue : ${body.action}` });
      return json(res, 200, await runAction(target, body.action));
    }

    if (req.method === 'GET' && pathname === '/api/logs') {
      const target = searchParams.get('target') || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      const which = searchParams.get('which') === 'dev' ? 'dev' : 'prod';
      const lines = Math.min(Math.max(Number(searchParams.get('lines')) || 120, 20), 500);
      const config = loadConfig();
      const result = await runOnTarget(
        config,
        target,
        buildLogsCommand(config, target, which, lines),
        { timeoutMs: 20_000 },
      );
      return json(res, 200, {
        target,
        which,
        ok: result.code === 0,
        output: (result.stdout || result.stderr || '').trim(),
      });
    }

    // Navigation de dossiers (locale ou sur le Mac mini) pour renseigner les
    // chemins du projet sans les taper. Lecture seule, dossiers uniquement.
    if (req.method === 'GET' && pathname === '/api/browse') {
      const target = searchParams.get('target') || 'local';
      if (!TARGETS.has(target)) return json(res, 400, { error: 'cible inconnue' });
      const requested = (searchParams.get('path') || '').trim().slice(0, 4096);
      if (/[\u0000-\u001f]/.test(requested)) return json(res, 400, { error: 'chemin invalide' });

      const config = loadConfig();
      const start =
        requested || (target === 'local' ? config.localProjectDir : config.serverProjectDir);
      const result = await runOnTarget(
        config,
        target,
        buildBrowseCommand(start, { fallbackToHome: !requested }),
        { timeoutMs: 20_000, cwd: '/' },
      );
      if (result.code !== 0) {
        const message = (result.stderr || result.stdout || 'lecture impossible').trim().slice(-400);
        return json(res, 200, { ok: false, target, error: message.replace(/^__ERR__/, '') });
      }

      const parsed = parseBrowseOutput(result.stdout);
      const home = parsed.places[0] || '';
      const entries = parsed.entries
        .map((entry) => ({ ...entry, path: path.posix.join(parsed.path, entry.name) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
        .slice(0, MAX_ENTRIES);
      const parent = !parsed.path || parsed.path === '/' ? null : path.posix.dirname(parsed.path);
      return json(res, 200, {
        ok: true,
        target,
        path: parsed.path,
        parent,
        places: parsed.places.map((place) => ({ path: place, label: placeLabel(place, home) })),
        entries,
      });
    }

    // Oublier le mot de passe SSH mémorisé (il n'existe qu'en mémoire).
    if (req.method === 'POST' && pathname === '/api/ssh/forget') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      clearSshPassword();
      return json(res, 200, { ok: true, set: false });
    }

    // Test SSH en lecture seule, avec les champs du formulaire Configuration
    // et le mot de passe éventuel (jamais enregistré, gardé en mémoire).
    if (req.method === 'POST' && pathname === '/api/ssh-test') {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origine refusée' });
      const body = await readBody(req);
      const config = loadConfig();
      const pick = (value, fallback) =>
        typeof value === 'string' && value.trim() ? value.trim() : fallback;
      // L'hôte tapé peut déjà contenir « user@ », un port ou « ssh:// ».
      let user = pick(body.user, config.serverUser);
      let hostValue = pick(body.host, config.serverHost)
        .replace(/^ssh:\/\//, '')
        .replace(/:\d+$/, '')
        .replace(/\/+$/, '');
      if (hostValue.includes('@')) {
        const [hostUser, hostOnly] = hostValue.split('@');
        if (hostUser.trim()) user = hostUser.trim();
        hostValue = hostOnly.trim();
      }
      const destination = validateDestination({
        host: `${user}@${hostValue}`,
        dir: pick(body.dir, config.serverProjectDir),
      });
      if (!destination.ok) return json(res, 400, { error: destination.error });
      // Un champ vide laisse le mot de passe déjà mémorisé en place.
      if (typeof body.password === 'string' && body.password !== '') {
        setSshPassword(body.password);
      }
      const targetConfig = {
        ...config,
        sshIdentity: typeof body.identity === 'string' ? body.identity.trim() : config.sshIdentity,
      };
      const result = await runSshCommand(
        targetConfig,
        destination.host,
        buildDestPreflightCommand(targetConfig, { dir: destination.dir }),
        { timeoutMs: 20_000 },
      );
      const raw = (result.stderr || result.stdout).trim().slice(-300);
      const values = parseKeyValues(result.stdout);
      // Dossier eM@g ailleurs dans le compte : on propose le bon chemin.
      const suggestion =
        result.code === 0 && values.PROJECT_PRESENT !== '1' && values.HOME_PROJECT_PRESENT === '1'
          ? `${values.REMOTE_HOME}/eM@g`
          : '';
      return json(res, 200, {
        ok: result.code === 0,
        host: destination.host,
        dir: destination.dir,
        auth: hasSshPassword() ? 'mot de passe' : 'clé ou agent',
        suggestion,
        durationMs: result.durationMs,
        values,
        error: result.code === 0 ? '' : withSshHint(raw),
      });
    }

    if (req.method === 'GET') return serveStatic(req, res, pathname);

    return json(res, 405, { error: 'méthode non supportée' });
  } catch (error) {
    return json(res, 500, { error: String(error?.message || error) });
  }
});

const config = loadConfig();
const port = Number(process.env.EMAG_CONSOLE_PORT) || config.consolePort;
activeConsolePort = port;
const url = `http://127.0.0.1:${port}/`;

server.listen(port, '127.0.0.1', () => {
  console.log(`🖥️  Console eM@g — ${url}`);
  console.log(`   Configuration : ${CONFIG_PATH}`);
  console.log(`   Serveur       : ${sshTarget(config)} (projet ${config.serverProjectDir})`);
  if (!process.argv.includes('--no-open')) {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`❌ Port ${port} déjà utilisé — lancez avec EMAG_CONSOLE_PORT=4320.`);
  } else {
    console.error('❌ Erreur serveur console :', error);
  }
  process.exit(1);
});
