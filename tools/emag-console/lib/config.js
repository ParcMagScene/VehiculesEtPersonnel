import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const CONFIG_DIR = path.join(os.homedir(), '.emag-console')
export const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json')

function detectedHost() {
  // `os.hostname()` renvoie « …localdomain » sur macOS ; le nom Bonjour
  // (scutil LocalHostName) est celui que le LAN et `ssh` résolvent.
  if (process.platform === 'darwin') {
    try {
      const name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim()
      if (name) return `${name}.local`
    } catch {
      /* scutil indisponible : repli ci-dessous */
    }
  }
  const host = os.hostname().trim().replace(/\.localdomain$/, '').replace(/\.local$/, '')
  return `${host}.local`
}

export function defaultConfig() {
  const host = detectedHost()
  return {
    // Mac mini (serveur) — joint en SSH depuis le Mac personnel
    serverUser: os.userInfo().username,
    serverHost: host,
    sshIdentity: '',
    serverProjectDir: REPO_ROOT,
    // Mac personnel — utilisé quand on pilote « cette machine » (target=local)
    localProjectDir: REPO_ROOT,
    // Accès publics et LAN
    publicHost: 'magsav.duckdns.org',
    lanHost: host,
    consolePort: 4319,
    ports: {
      prodHttps: 443,
      caddy: 4173,
      prodFront: 4273,
      prodHttpsApi: 3443,
      prodHttpApi: 3002,
      devWeb: 5174,
      devApi: 3003,
    },
    pm2: {
      bin: 'pm2',
      api: 'vehicules-backend',
      web: 'vehicules',
      media: 'mediamtx',
    },
  }
}

function asString(value, fallback) {
  return typeof value === 'string' ? value.trim() : fallback
}

function asPort(value, fallback) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback
}

/** Fusionne un objet partiel (fichier ou formulaire) avec les défauts, en validant. */
export function normalizeConfig(raw = {}) {
  const base = defaultConfig()
  const ports = { ...base.ports }
  for (const key of Object.keys(ports)) ports[key] = asPort(raw?.ports?.[key], ports[key])
  const pm2 = { ...base.pm2 }
  for (const key of Object.keys(pm2)) pm2[key] = asString(raw?.pm2?.[key], pm2[key])

  return {
    serverUser: asString(raw?.serverUser, base.serverUser),
    serverHost: asString(raw?.serverHost, base.serverHost),
    sshIdentity: asString(raw?.sshIdentity, base.sshIdentity),
    serverProjectDir: asString(raw?.serverProjectDir, base.serverProjectDir),
    localProjectDir: asString(raw?.localProjectDir, base.localProjectDir),
    publicHost: asString(raw?.publicHost, base.publicHost),
    lanHost: asString(raw?.lanHost, base.lanHost),
    consolePort: asPort(raw?.consolePort, base.consolePort),
    ports,
    pm2,
  }
}

export function loadConfig() {
  try {
    const text = fs.readFileSync(CONFIG_PATH, 'utf8')
    return normalizeConfig(JSON.parse(text))
  } catch {
    return defaultConfig()
  }
}

export function saveConfig(raw) {
  const config = normalizeConfig(raw)
  fs.mkdirSync(CONFIG_DIR, { recursive: true })
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  return config
}

/** Liste des accès affichés dans la console (Prod, Dev, Mobile, DashboardTV…). */
export function buildLinks(config) {
  const { lanHost, publicHost, ports } = config
  return [
    {
      id: 'prod',
      label: 'eM@g PROD (web + PWA)',
      url: `https://${publicHost}/`,
      hint: `Caddy :${ports.prodHttps} → vite preview :${ports.prodFront}`,
    },
    {
      id: 'prod-health',
      label: 'eM@g PROD — API',
      url: `https://${publicHost}/api/health`,
      hint: `API PROD :${ports.prodHttpApi} / :${ports.prodHttpsApi}`,
    },
    {
      id: 'prod-lan',
      label: 'eM@g PROD — direct LAN / VPN',
      url: `http://${lanHost}:${ports.caddy}/`,
      hint: `Caddy :${ports.caddy} — ajouter « ${lanHost} » au site Caddyfile pour ce nom (sinon 400)`,
    },
    {
      id: 'dev',
      label: 'eM@g DEV — front',
      url: `http://${lanHost}:${ports.devWeb}/`,
      hint: `Vite :${ports.devWeb}, proxy /api → :${ports.devApi}`,
    },
    {
      id: 'dev-api',
      label: 'eM@g DEV — API',
      url: `http://${lanHost}:${ports.devApi}/api/health`,
      hint: `node server.js --dev, base vehicules-dev.db`,
    },
    {
      id: 'mobile',
      label: 'Mobile (PWA installable)',
      url: `https://${publicHost}/`,
      hint: 'Ajouter à l’écran d’accueil depuis Safari/Chrome mobile',
    },
    {
      id: 'tv',
      label: 'DashboardTV (kiosque)',
      url: `https://${publicHost}/tv-client/index.html`,
      hint: 'Raspberry Pi DashTV / navigateur kiosque',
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
  ]
}
