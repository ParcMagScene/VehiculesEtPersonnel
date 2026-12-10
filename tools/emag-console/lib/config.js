import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const CONFIG_DIR = path.join(os.homedir(), '.emag-console');
export const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

function detectedHost() {
  // `os.hostname()` renvoie « …localdomain » sur macOS ; le nom Bonjour
  // (scutil LocalHostName) est celui que le LAN et `ssh` résolvent.
  if (process.platform === 'darwin') {
    try {
      const name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim();
      if (name) return `${name}.local`;
    } catch {
      /* scutil indisponible : repli ci-dessous */
    }
  }
  const host = os
    .hostname()
    .trim()
    .replace(/\.localdomain$/, '')
    .replace(/\.local$/, '');
  return `${host}.local`;
}

export function defaultConfig() {
  const host = detectedHost();
  return {
    // Mac mini (serveur) — joint en SSH depuis le Mac personnel
    serverUser: os.userInfo().username,
    serverHost: host,
    sshIdentity: '',
    serverProjectDir: REPO_ROOT,
    // Mac personnel — utilisé quand on pilote « cette machine » (target=local)
    localProjectDir: REPO_ROOT,
    // Accès réseau : plus de nom public, on reste sur le LAN
    publicHost: host,
    lanHost: host,
    consolePort: 4319,
    // Adresses saisies à la main (vide = calculée depuis nom + port).
    serviceUrls: defaultServiceUrls(),
    ports: {
      // Internet (Caddy)
      prodHttps: 443,
      caddyHttp: 80,
      caddy: 4173,
      // PROD (pm2 / vite preview)
      prodFront: 4273,
      prodHttpsApi: 3443,
      prodHttpApi: 3002,
      tvLegacy: 3001,
      // DEV (appliqués au lancement par la console)
      devWeb: 5174,
      devApi: 3003,
      // Système / médias
      ssh: 22,
      mediaRtsp: 8554,
      mediaWebrtc: 8889,
      mediaApi: 9997,
    },
    pm2: {
      bin: 'pm2',
      api: 'vehicules-backend',
      web: 'vehicules',
      media: 'mediamtx',
    },
    // Fichiers/binaires utilisés par le mode guidé des ports PROD.
    caddyfilePath: '/opt/homebrew/etc/Caddyfile',
    caddyBin: '/opt/homebrew/bin/caddy',
    // Cible distante : ses chemins n'ont rien à voir avec ceux de ce poste.
    serverCaddyfilePath: '/Users/emag/.config/caddy/Caddyfile',
    serverCaddyBin: '/Users/emag/.local/bin/caddy',
    // Autorité racine utilisée par les sondes HTTPS (copie locale du certificat
    // de Caddy). Sans elle, Node refuse les certificats de l'autorité interne.
    caCertPath: path.join(CONFIG_DIR, 'caddy-root.crt'),
    // Dossier de ce poste où arrivent les sauvegardes de la base.
    backupLocalDir: path.join(os.homedir(), 'emag-backups'),
    // Dernière destination de migration saisie (onglet Migration).
    // Le mot de passe SSH n'est jamais enregistré : il reste en mémoire.
    migration: { host: '', dir: '', db: 'apps/api/vehicules.db' },
  };
}

function asString(value, fallback) {
  return typeof value === 'string' ? value.trim() : fallback;
}

/**
 * Clés des adresses de service modifiables depuis « Configuration →
 * Adresses des services ». Chaque clé correspond à un lien de l'onglet
 * Accès (et à une sonde du haut de page).
 */
export const SERVICE_URL_KEYS = Object.freeze([
  'prod',
  'prodApi',
  'prodLan',
  'dev',
  'devApi',
  'mobile',
  'tv',
]);

function defaultServiceUrls() {
  return Object.fromEntries(SERVICE_URL_KEYS.map((key) => [key, '']));
}

/**
 * Une adresse saisie doit être une URL http(s) absolue. Toute autre valeur
 * est ignorée (l'adresse calculée reste utilisée) : sans cette garde, un
 * `javascript:` ou un texte libre finirait dans un bouton « Ouvrir ».
 */
function asServiceUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:' ? trimmed : '';
  } catch {
    return '';
  }
}

function asPort(value, fallback) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
}

/**
 * Seuls les ports que la console applique réellement sont modifiables. Les
 * autres sont figés dans le code/l’infrastructure (pm2, Caddy, mediamtx.yml,
 * macOS) : les accepter depuis le formulaire produirait un PDF de pare-feu
 * faux. Toute valeur fournie pour ces ports est donc ignorée.
 */
export const EDITABLE_PORT_KEYS = new Set(['devWeb', 'devApi']);

/** Fusionne un objet partiel (fichier ou formulaire) avec les défauts, en validant. */
export function normalizeConfig(raw = {}) {
  const base = defaultConfig();
  // Tous les ports sont lus depuis le fichier (le mode guidé y écrit les
  // valeurs réellement appliquées) ; le formulaire, lui, ne peut modifier que
  // EDITABLE_PORT_KEYS via `sanitizeConfigInput`.
  const ports = { ...base.ports };
  for (const key of Object.keys(ports)) ports[key] = asPort(raw?.ports?.[key], ports[key]);
  const pm2 = { ...base.pm2 };
  for (const key of Object.keys(pm2)) pm2[key] = asString(raw?.pm2?.[key], pm2[key]);
  const serviceUrls = defaultServiceUrls();
  for (const key of SERVICE_URL_KEYS) serviceUrls[key] = asServiceUrl(raw?.serviceUrls?.[key]);
  const migration = {
    host: asString(raw?.migration?.host, base.migration.host),
    dir: asString(raw?.migration?.dir, base.migration.dir),
    db: asString(raw?.migration?.db, base.migration.db),
  };

  return {
    serverUser: asString(raw?.serverUser, base.serverUser),
    serverHost: asString(raw?.serverHost, base.serverHost),
    sshIdentity: asString(raw?.sshIdentity, base.sshIdentity),
    serverProjectDir: asString(raw?.serverProjectDir, base.serverProjectDir),
    localProjectDir: asString(raw?.localProjectDir, base.localProjectDir),
    publicHost: asString(raw?.publicHost, base.publicHost),
    lanHost: asString(raw?.lanHost, base.lanHost),
    consolePort: asPort(raw?.consolePort, base.consolePort),
    serviceUrls,
    ports,
    pm2,
    caddyfilePath: asString(raw?.caddyfilePath, base.caddyfilePath),
    caddyBin: asString(raw?.caddyBin, base.caddyBin),
    serverCaddyfilePath: asString(raw?.serverCaddyfilePath, base.serverCaddyfilePath),
    serverCaddyBin: asString(raw?.serverCaddyBin, base.serverCaddyBin),
    caCertPath: asString(raw?.caCertPath, base.caCertPath),
    backupLocalDir: asString(raw?.backupLocalDir, base.backupLocalDir),
    migration,
  };
}

/**
 * Enregistre une configuration venue du formulaire : seuls les ports que la
 * console applique elle-même peuvent y être changés. Les ports PROD passent
 * exclusivement par le mode guidé (après écriture réelle des fichiers).
 */
export function sanitizeConfigInput(raw, current = loadConfig()) {
  const input = raw?.config ?? raw ?? {};
  const ports = { ...current.ports };
  for (const key of EDITABLE_PORT_KEYS) {
    if (input?.ports?.[key] !== undefined) ports[key] = input.ports[key];
  }
  // Le formulaire n'envoie que api/web/media : sans fusion, un `bin` pm2
  // personnalisé serait remplacé par la valeur par défaut à chaque save.
  const pm2Input = input?.pm2 && typeof input.pm2 === 'object' ? input.pm2 : {};
  // Adresses des services : une valeur vide remet l'adresse calculée.
  const urlsInput =
    input?.serviceUrls && typeof input.serviceUrls === 'object' ? input.serviceUrls : {};
  const serviceUrls = { ...current.serviceUrls };
  for (const key of SERVICE_URL_KEYS) {
    if (urlsInput[key] !== undefined) serviceUrls[key] = urlsInput[key];
  }
  // Même règle pour la destination de migration (onglet Migration).
  const migrationInput =
    input?.migration && typeof input.migration === 'object' ? input.migration : {};
  return normalizeConfig({
    ...current,
    ...input,
    ports,
    pm2: { ...current.pm2, ...pm2Input },
    serviceUrls,
    migration: { ...current.migration, ...migrationInput },
  });
}

export function loadConfig() {
  try {
    const text = fs.readFileSync(CONFIG_PATH, 'utf8');
    return normalizeConfig(JSON.parse(text));
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(raw) {
  const config = normalizeConfig(raw);
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return config;
}

/**
 * Inventaire complet des ports d'accès, utilisé par le tableau « Réseau &
 * pare-feu » et par le PDF. `source` indique qui applique réellement le port :
 * la console/le script DEV le font au lancement, les autres sont déclaratifs
 * (pm2, Caddy, mediamtx.yml, macOS).
 */
export function buildAccessMatrix(config) {
  const { lanHost, publicHost, ports, serverUser, serverHost, consolePort } = config;
  const web = (host, port) => (port === 80 || port === 443 ? host : `${host}:${port}`);
  return [
    {
      id: 'caddy-https',
      service: 'Caddy — PROD publique',
      editable: false,
      where: 'Caddyfile (+ Caddy :443)',
      address: `https://${web(publicHost, ports.prodHttps)}/`,
      port: ports.prodHttps,
      protocol: 'HTTPS / TCP',
      bind: '0.0.0.0',
      exposure: 'Internet',
      rule: 'Autoriser WAN → mini (indispensable)',
      source: 'Caddy',
    },
    {
      id: 'caddy-http',
      service: 'Caddy — HTTP (ACME)',
      editable: false,
      where: 'Caddyfile (+ Caddy :80)',
      address: `http://${web(publicHost, ports.caddyHttp)}/`,
      port: ports.caddyHttp,
      protocol: 'HTTP / TCP',
      bind: '0.0.0.0',
      exposure: 'Internet',
      rule: 'Autoriser WAN → mini (TLS et redirection)',
      source: 'Caddy',
    },
    {
      id: 'caddy-alt',
      service: 'Caddy — port alternatif du site (QR imprimés)',
      editable: false,
      where: 'Caddyfile (bloc de site)',
      address: `https://${lanHost}:${ports.caddy}/`,
      port: ports.caddy,
      protocol: 'HTTPS / TCP',
      bind: '0.0.0.0',
      exposure: 'LAN',
      rule: 'Optionnel : LAN → mini (nom Caddyfile)',
      source: 'Caddy',
    },
    {
      id: 'prod-api-https',
      service: 'PROD API — HTTPS',
      editable: false,
      where: 'ecosystem.config.cjs (HTTPS_PORT)',
      address: `https://${lanHost}:${ports.prodHttpsApi}/api/health`,
      port: ports.prodHttpsApi,
      protocol: 'HTTPS / TCP',
      bind: '0.0.0.0',
      exposure: 'LAN',
      rule: 'LAN → mini (proxy), jamais WAN',
      source: 'pm2',
    },
    {
      id: 'prod-api-http',
      service: 'PROD API — HTTP → HTTPS',
      editable: false,
      where: 'ecosystem.config.cjs (PORT)',
      address: `http://${lanHost}:${ports.prodHttpApi}/api/health`,
      port: ports.prodHttpApi,
      protocol: 'HTTP / TCP',
      bind: '0.0.0.0',
      exposure: 'LAN',
      rule: 'LAN → mini uniquement, jamais WAN',
      source: 'pm2',
    },
    {
      id: 'tv-legacy',
      service: 'PROD TV — kiosque historique',
      editable: false,
      where: 'apps/api/server.js (TV_PORT)',
      address: `http://${lanHost}:${ports.tvLegacy}/tv-client/`,
      port: ports.tvLegacy,
      protocol: 'HTTP / TCP',
      bind: '0.0.0.0',
      exposure: 'LAN',
      rule: 'LAN → mini (écrans existants), jamais WAN',
      source: 'pm2',
    },
    {
      id: 'dev-web',
      service: 'DEV — front Vite',
      editable: true,
      where: 'Console → Configuration → Ports',
      address: `http://${lanHost}:${ports.devWeb}/`,
      port: ports.devWeb,
      protocol: 'HTTP / TCP',
      bind: '0.0.0.0',
      exposure: 'LAN',
      rule: 'LAN → mini uniquement, jamais WAN',
      source: 'dev:start',
    },
    {
      id: 'dev-api',
      service: 'DEV — API',
      editable: true,
      where: 'Console → Configuration → Ports',
      address: `http://${lanHost}:${ports.devApi}/api/health`,
      port: ports.devApi,
      protocol: 'HTTP / TCP',
      bind: '0.0.0.0',
      exposure: 'LAN',
      rule: 'LAN → mini uniquement, jamais WAN',
      source: 'dev:start',
    },
    {
      id: 'ssh',
      service: 'SSH — administration',
      editable: false,
      where: 'macOS → Partage → Connexion à distance',
      address: `ssh://${serverUser}@${serverHost}:${ports.ssh}`,
      port: ports.ssh,
      protocol: 'SSH / TCP',
      bind: 'macOS',
      exposure: 'LAN',
      rule: 'LAN/VPN → mini uniquement',
      source: 'macOS',
    },
    {
      id: 'media-webrtc',
      service: 'MediaMTX — WebRTC/WHEP',
      editable: false,
      where: 'mediamtx.yml (webrtcAddress)',
      address: `http://${lanHost}:${ports.mediaWebrtc}/whep/`,
      port: ports.mediaWebrtc,
      protocol: 'HTTP / WebRTC',
      bind: 'mediamtx.yml',
      exposure: 'LAN',
      rule: 'LAN → mini (WHEP), jamais WAN',
      source: 'mediamtx.yml',
    },
    {
      id: 'prod-front',
      service: 'PROD — front (preview)',
      editable: false,
      where: 'ecosystem.config.cjs (vite preview) + Caddyfile',
      address: `http://127.0.0.1:${ports.prodFront}/`,
      port: ports.prodFront,
      protocol: 'HTTP / TCP',
      bind: '127.0.0.1',
      exposure: 'Local',
      rule: 'Loopback uniquement (derrière Caddy)',
      source: 'pm2',
    },
    {
      id: 'console',
      service: 'Console eM@g',
      editable: true,
      where: 'Console → Configuration (port console)',
      address: `http://127.0.0.1:${consolePort}/`,
      port: consolePort,
      protocol: 'HTTP / TCP',
      bind: '127.0.0.1',
      exposure: 'Local',
      rule: 'Aucune règle : loopback uniquement',
      source: 'console',
    },
    {
      id: 'media-api',
      service: 'MediaMTX — API REST',
      editable: false,
      where: 'mediamtx.yml (apiAddress)',
      address: `http://127.0.0.1:${ports.mediaApi}/v3/config/global/get`,
      port: ports.mediaApi,
      protocol: 'HTTP / TCP',
      bind: 'mediamtx.yml',
      exposure: 'Local',
      rule: 'Refuser WAN ; bind 127.0.0.1 recommandé',
      source: 'mediamtx.yml',
    },
    {
      id: 'media-rtsp',
      service: 'MediaMTX — RTSP',
      editable: false,
      where: 'mediamtx.yml (rtspAddress)',
      address: `rtsp://127.0.0.1:${ports.mediaRtsp}/`,
      port: ports.mediaRtsp,
      protocol: 'RTSP / TCP',
      bind: 'mediamtx.yml',
      exposure: 'Local',
      rule: 'Refuser WAN ; bind 127.0.0.1 recommandé',
      source: 'mediamtx.yml',
    },
  ];
}

/** Liste des accès affichés dans la console (Prod, Dev, Mobile, DashboardTV…). */
export function buildLinks(config) {
  const { lanHost, publicHost, ports, serviceUrls = {} } = config;
  // Une adresse saisie dans « Adresses des services » remplace celle
  // calculée depuis le nom et le port. Vide = calcul automatique.
  const pick = (key, fallback, hint) =>
    serviceUrls[key]
      ? { url: serviceUrls[key], hint: `${hint} · adresse personnalisée` }
      : { url: fallback, hint };
  return [
    {
      id: 'prod',
      label: 'eM@g PROD (web + PWA)',
      ...pick(
        'prod',
        `https://${publicHost}/`,
        `Caddy :${ports.prodHttps} → vite preview :${ports.prodFront}`,
      ),
    },
    {
      id: 'prod-health',
      label: 'eM@g PROD — API',
      ...pick(
        'prodApi',
        `https://${publicHost}/api/health`,
        `API PROD :${ports.prodHttpApi} / :${ports.prodHttpsApi}`,
      ),
    },
    {
      id: 'prod-lan',
      label: 'eM@g PROD — QR imprimés (port alternatif)',
      ...pick(
        'prodLan',
        `https://${lanHost}:${ports.caddy}/`,
        `Caddy :${ports.caddy} en HTTPS — même certificat que le :${ports.prodHttps}`,
      ),
    },
    {
      id: 'dev',
      label: 'eM@g DEV — front',
      ...pick(
        'dev',
        `http://${lanHost}:${ports.devWeb}/`,
        `Vite :${ports.devWeb}, proxy /api → :${ports.devApi}`,
      ),
    },
    {
      id: 'dev-api',
      label: 'eM@g DEV — API',
      ...pick(
        'devApi',
        `http://${lanHost}:${ports.devApi}/api/health`,
        `node server.js --dev, base vehicules-dev.db`,
      ),
    },
    {
      id: 'mobile',
      label: 'Mobile (PWA installable)',
      ...pick(
        'mobile',
        `https://${publicHost}/`,
        'Ajouter à l’écran d’accueil depuis Safari/Chrome mobile',
      ),
    },
    {
      id: 'tv',
      label: 'DashboardTV (kiosque)',
      ...pick(
        'tv',
        `https://${publicHost}/tv-client/index.html`,
        'Raspberry Pi DashTV / navigateur kiosque',
      ),
    },
    {
      id: 'ssh',
      label: 'SSH vers le serveur',
      url: `ssh ${config.serverUser}@${config.serverHost}`,
      hint: 'CLI — copier dans le Terminal',
      command: true,
    },
    {
      id: 'vscode',
      label: 'VS Code Remote-SSH (développement)',
      url: `code --remote ssh-remote+${config.serverUser}@${config.serverHost} ${config.serverProjectDir}`,
      hint: 'Ouvrir le projet du serveur dans VS Code, depuis le Mac personnel',
      command: true,
    },
  ];
}
