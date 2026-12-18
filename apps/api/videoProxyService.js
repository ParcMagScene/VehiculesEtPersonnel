// ═══════════════════════════════════════════════════════════════
// videoProxyService.js — Service proxy WebRTC / RTSP / Snapshot
// Gère la communication avec MediaMTX et les caméras
// ═══════════════════════════════════════════════════════════════

import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import { getLanIPv4 } from './lanIp.js';
import logger from './logger.js';

// ── Diagnostic proxy / source ──
// Délais courts : on ne veut pas laisser l'utilisateur 10 s devant une caméra
// injoignable. La sonde TCP échoue en ~1,5 s, la négociation WHEP en ~4,5 s.
const WHEP_TIMEOUT_MS = Number(process.env.VIDEO_WHEP_TIMEOUT_MS) || 4500;
const RTSP_PROBE_TIMEOUT_MS = Number(process.env.VIDEO_RTSP_PROBE_TIMEOUT_MS) || 1500;

const NETWORK_ERROR_LABELS = {
  EHOSTUNREACH: 'hôte inaccessible (aucune route)',
  ENETUNREACH: 'réseau inaccessible',
  ECONNREFUSED: 'connexion refusée (port fermé)',
  ETIMEDOUT: 'délai de connexion dépassé',
  EHOSTDOWN: 'hôte hors service',
  EADDRNOTAVAIL: 'adresse locale indisponible',
};

/** Message lisible pour un code d'erreur réseau Node (code conservé). */
export function describeNetworkError(code) {
  const label = NETWORK_ERROR_LABELS[code];
  return `${label || 'erreur réseau'} [${code || 'inconnue'}]`;
}

/**
 * Erreur typée du proxy vidéo : permet à la route de renvoyer un code fidèle
 * (proxy arrêté ≠ source RTSP injoignable ≠ identifiants refusés).
 */
export class VideoProxyError extends Error {
  constructor(code, message, { status = 502, detail = null } = {}) {
    super(message);
    this.name = 'VideoProxyError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

/** Cible TCP réelle de la source RTSP (rtsp_url personnalisée ou ip/port). */
export function getRtspTarget(camera) {
  if (camera?.rtsp_url) {
    try {
      const url = new URL(camera.rtsp_url);
      return { host: url.hostname, port: Number(url.port) || 554 };
    } catch {
      /* URL invalide : on retombe sur ip/port */
    }
  }
  return { host: camera?.ip, port: camera?.rtsp_port || 554 };
}

/** Sonde TCP rapide : la caméra accepte-t-elle une connexion sur son port RTSP ? */
export function probeRtspEndpoint(host, port = 554, timeoutMs = RTSP_PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (!host) {
      resolve({ reachable: false, errorCode: 'EHOSTUNREACH' });
      return;
    }
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    const socket = net.connect({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ reachable: true, errorCode: null }));
    socket.once('timeout', () => finish({ reachable: false, errorCode: 'ETIMEDOUT', timeoutMs }));
    socket.once('error', (err) =>
      finish({ reachable: false, errorCode: err.code || 'EUNKNOWN', timeoutMs }),
    );
  });
}

const __dir = dirname(fileURLToPath(import.meta.url));

// ── Protection SSRF — bloquer les IPs internes sauf le LAN local ──
const BLOCKED_RANGES = [
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\./,
  /^255\./,
];
// [SEC FIX] Bloque aussi IPv6 loopback et link-local
const BLOCKED_IPV6 = ['::1', '::ffff:127.0.0.1', 'fe80::', 'fc00::', 'fd00::'];
// [T-P0-17] exportee pour les tests unitaires (validation SSRF).
export function isBlockedIP(ip) {
  if (!ip) return true;
  // Bloquer IPv6 dangereuses
  if (ip.includes(':')) return BLOCKED_IPV6.some((prefix) => ip.startsWith(prefix));
  // IPv4 : vérifier format + ranges
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) return true;
  return BLOCKED_RANGES.some((r) => r.test(ip));
}

// ── Chiffrement / déchiffrement des mots de passe caméras ──
const CIPHER_ALGO = 'aes-256-gcm';
let _keyBuffer = null;

function getKeyBuffer() {
  if (_keyBuffer) return _keyBuffer;
  // Fallback : lire la clé directement depuis le fichier .env si dotenv n'a pas chargé
  if (!process.env.VIDEO_CIPHER_KEY) {
    // Uniquement `.env` : PROD ne doit pas lire la cle de DEV.
    for (const envName of ['.env']) {
      try {
        const content = fs.readFileSync(join(__dir, envName), 'utf8');
        const match = content.match(/^VIDEO_CIPHER_KEY=(.+)$/m);
        if (match) {
          process.env.VIDEO_CIPHER_KEY = match[1].trim();
          break;
        }
      } catch {
        /* ignored */
      }
    }
  }
  if (!process.env.VIDEO_CIPHER_KEY) {
    // [AUDIT FIX B4] En production, la clé DOIT être configurée
    if (process.env.NODE_ENV === 'production') {
      logger.error('❌ FATAL: VIDEO_CIPHER_KEY non défini en production. Configurez-la dans .env');
      logger.error(
        "   Générez une clé: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
      );
      process.exit(1);
    }
    // En dev uniquement : générer et persister
    const generated = crypto.randomBytes(32).toString('hex');
    const envPath = join(__dir, '.env');
    try {
      try {
        fs.readFileSync(envPath, 'utf8');
      } catch {
        /* ignored */
      }
      const line = `\nVIDEO_CIPHER_KEY=${generated}\n`;
      fs.appendFileSync(envPath, line);
      process.env.VIDEO_CIPHER_KEY = generated;
      logger.info('🔑 VIDEO_CIPHER_KEY générée et sauvegardée dans .env (dev uniquement)');
    } catch (_writeErr) {
      logger.warn(
        "⚠️  VIDEO_CIPHER_KEY non défini et impossible d'écrire dans .env — les mots de passe caméra seront perdus au redémarrage",
      );
    }
  }
  const key = process.env.VIDEO_CIPHER_KEY || crypto.randomBytes(32).toString('hex');
  logger.info(
    `🔑 Cipher key initialisée (source: ${process.env.VIDEO_CIPHER_KEY ? 'env' : 'random'})`,
  );
  _keyBuffer = Buffer.from(key.padEnd(64, '0').slice(0, 64), 'hex');
  return _keyBuffer;
}

export function encryptPassword(plaintext) {
  if (!plaintext) return null;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(CIPHER_ALGO, getKeyBuffer(), iv);
  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${tag}:${encrypted}`;
}

export function decryptPassword(encryptedStr) {
  if (!encryptedStr) return null;
  try {
    const parts = encryptedStr.split(':');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, encrypted] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const decipher = crypto.createDecipheriv(CIPHER_ALGO, getKeyBuffer(), iv);
    decipher.setAuthTag(tag);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (e) {
    logger.warn('Erreur déchiffrement mot de passe caméra:', e.message);
    return null;
  }
}

// ── Configuration MediaMTX ──
/**
 * Adresse par défaut d'un service MediaMTX.
 * En test, une variable oubliée ne doit jamais tomber sur le vrai proxy : le
 * port 1 est fermé, donc l'appel échoue tout de suite. Sans ce garde-fou, un
 * test qui oublie `MEDIAMTX_API_URL` pilote le proxy de production et peut
 * supprimer ses chemins.
 */
export function defaultMtxUrl(port) {
  return process.env.NODE_ENV === 'test' ? 'http://127.0.0.1:1' : `http://127.0.0.1:${port}`;
}
const MEDIAMTX_API = process.env.MEDIAMTX_API_URL || defaultMtxUrl(9997);
// Adresse du proxy WHEP : le reseau local detecte au demarrage
// (MediaMTX n ecoute plus que sur cette adresse).
const MEDIAMTX_WEBRTC =
  process.env.MEDIAMTX_WEBRTC_URL ||
  (process.env.NODE_ENV === 'test'
    ? 'http://127.0.0.1:1'
    : `http://${getLanIPv4() || '127.0.0.1'}:8889`);

// ── Authentification MediaMTX ──
// Quand MediaMTX exige un compte interne (`auth.method: internal`), chaque
// appel du backend porte un en-tête Basic. Sans identifiants dans
// l'environnement, aucun en-tête n'est ajouté (configuration loopback seule).
const MEDIAMTX_USER = process.env.MEDIAMTX_USER || '';
const MEDIAMTX_PASSWORD = process.env.MEDIAMTX_PASSWORD || '';

function mtxHeaders(extra = {}) {
  if (!MEDIAMTX_USER) return extra;
  const token = Buffer.from(`${MEDIAMTX_USER}:${MEDIAMTX_PASSWORD}`).toString('base64');
  return { ...extra, Authorization: `Basic ${token}` };
}

// ── Session tokens ──
const activeSessions = new Map();

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

const MAX_ACTIVE_SESSIONS = 500;

export function storeSession(token, data) {
  // [AUDIT FIX V4] Purger les sessions les plus anciennes si cap atteint
  if (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    let oldest = null,
      oldestKey = null;
    for (const [k, v] of activeSessions) {
      if (!oldest || v.createdAt < oldest) {
        oldest = v.createdAt;
        oldestKey = k;
      }
    }
    if (oldestKey) activeSessions.delete(oldestKey);
  }
  activeSessions.set(token, { ...data, createdAt: Date.now() });
  // Auto-expiration après 4h
  setTimeout(() => activeSessions.delete(token), 4 * 60 * 60 * 1000);
}

export function getSession(token) {
  return activeSessions.get(token) || null;
}

export function removeSession(token) {
  activeSessions.delete(token);
}

/**
 * Passe une URL RTSP sur le sous-flux de la caméra.
 * Dahua : subtype=1. Hikvision : canal 02 au lieu de 01.
 * Le sous-flux est en H.264 sans B-frames : MediaMTX peut le publier en WebRTC,
 * alors qu'il refuse le flux principal quand celui-ci contient des B-frames.
 */
export function toSubStreamUrl(rawUrl) {
  if (!rawUrl) return rawUrl;
  let url = rawUrl;
  if (/[?&]subtype=\d/.test(url)) {
    url = url.replace(/([?&]subtype=)\d/, '$11');
  } else if (/\/Streaming\/Channels\/(\d+)01(\b|\/|\?|$)/.test(url)) {
    url = url.replace(/(\/Streaming\/Channels\/\d+)01(\b|\/|\?|$)/, '$102$2');
  }
  return url;
}

// ── Construire l'URL RTSP ──
export function buildRtspUrl(camera, password) {
  if (camera.rtsp_url) {
    if (!/^rtsp[s]?:\/\//.test(camera.rtsp_url))
      throw new Error('rtsp_url doit commencer par rtsp:// ou rtsps://');
    // Le profil choisi dans la fiche s'applique aussi à une URL personnalisée :
    // sinon le sous-flux ne change rien et le direct garde ses B-frames.
    const baseUrl =
      camera.stream_profile === 'sub' ? toSubStreamUrl(camera.rtsp_url) : camera.rtsp_url;
    // Une URL personnalisée peut contenir d'anciens identifiants. Dès qu'un
    // mot de passe est fourni (saisie UI ou mot de passe chiffré en base), il
    // doit remplacer celui de l'URL, sinon une rotation de mot de passe reste
    // sans effet et MediaMTX continue de renvoyer 401.
    if (password) {
      const url = new URL(baseUrl);
      url.username = camera.username || url.username;
      url.password = password;
      return url.toString();
    }
    return baseUrl;
  }
  if (isBlockedIP(camera.ip)) throw new Error('Adresse IP bloquée (SSRF)');
  const port = camera.rtsp_port || 554;
  const user = camera.username || 'admin';
  const pass = password || '';
  const brand = (camera.brand || '').toLowerCase();

  // Profils RTSP par marque — channel configurable (défaut: 1)
  const ch = camera.channel || 1;
  let path = `/Streaming/Channels/${ch}01`; // Hikvision par défaut
  if (brand.includes('dahua') || brand.includes('amcrest')) {
    path = `/cam/realmonitor?channel=${ch}&subtype=0`;
  } else if (brand.includes('ezviz')) {
    path = `/Streaming/Channels/${ch}01`;
  } else if (brand.includes('axis')) {
    path = '/axis-media/media.amp';
  } else if (brand.includes('onvif') || brand === 'generic') {
    path = '/stream1';
  }

  if (camera.stream_profile === 'sub') {
    if (brand.includes('dahua') || brand.includes('amcrest')) {
      path = `/cam/realmonitor?channel=${ch}&subtype=1`;
    } else if (brand.includes('hikvision') || brand.includes('ezviz')) {
      path = `/Streaming/Channels/${ch}02`;
    }
  }

  return `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${camera.ip}:${port}${path}`;
}

// ── Préfixe des noms de flux ──
// DEV et PROD partagent un seul MediaMTX. Sans préfixe, un nettoyage lancé
// depuis DEV supprimait les paths `cam-<id>` et `playback-<id>` de PROD.
// `VIDEO_STREAM_PREFIX` vaut `dev` ou `prod` ; vide conserve l'ancien nom.
export function normalizeStreamPrefix(value) {
  const raw = String(value || '')
    .trim()
    .toLowerCase();
  if (!raw) return '';
  return raw.endsWith('-') ? raw : `${raw}-`;
}

// Lu à chaque appel : `dotenv` est chargé par `database.js`, et l'ordre des
// imports ne doit pas décider du nom des paths.
function currentPrefix() {
  return normalizeStreamPrefix(process.env.VIDEO_STREAM_PREFIX);
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Adresse RTSP d'un chemin publié par MediaMTX, avec les identifiants du
 * proxy. Le backend lit le flux principal par cette adresse pour prendre une
 * image de haute définition, sans passer par la caméra.
 */
export function proxyRtspUrl(
  streamName,
  {
    user = process.env.MEDIAMTX_USER || '',
    password = process.env.MEDIAMTX_PASSWORD || '',
    host = '127.0.0.1',
    port = process.env.MEDIAMTX_RTSP_PORT || 8554,
  } = {},
) {
  const name = String(streamName || '').replace(/^\/+/, '');
  const auth = user ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}@` : '';
  return `rtsp://${auth}${host}:${port}/${name}`;
}

/** Nom du path MediaMTX d'une caméra (`<prefix>cam-<id>` ou `<prefix>playback-<id>`). */
export function streamNameFor(cameraId, kind = 'cam') {
  return `${currentPrefix()}${kind}-${cameraId}`;
}

export function getStreamPrefix() {
  return currentPrefix();
}

/**
 * Relecture d'un nom de path. Renvoie l'identifiant de caméra, ou null si le
 * path n'appartient pas à cet environnement (autre préfixe, ou nom inconnu).
 *
 * Le suffixe `-sub` est accepté : c'est le chemin d'enregistrement d'une
 * caméra. Avec un préfixe, seul `<prefix>cam-<id>-sub` est reconnu. Le nom
 * `cam-<id>-sub` sans préfixe est commun à DEV et PROD : voir
 * parseSharedArchiveName, qui ne sert qu'à le signaler.
 */
export function parseStreamName(name, prefix = currentPrefix()) {
  const pattern = new RegExp(`^${escapeRegex(prefix)}(?:cam|playback)-(\\d+)(?:-sub)?$`);
  const match = pattern.exec(String(name || ''));
  return match ? match[1] : null;
}

/**
 * Identifiant de caméra d'un chemin d'enregistrement sans préfixe
 * (`cam-<id>-sub`). `videoArchiveService` fixe ce nom : il ne dépend pas de
 * l'environnement. Quand DEV et PROD partagent un MediaMTX, une caméra de même
 * identifiant porte donc le même nom des deux côtés. La purge ne le supprime
 * jamais d'elle-même, elle le signale.
 */
export function parseSharedArchiveName(name) {
  const match = /^cam-(\d+)-sub$/.exec(String(name || ''));
  return match ? match[1] : null;
}

// ── Enregistrer une source RTSP dans MediaMTX ──
export async function registerStreamInProxy(cameraId, rtspUrl) {
  const streamName = streamNameFor(cameraId);
  try {
    // Lire le path existant avant toute écriture : chaque PATCH recharge la
    // configuration MediaMTX, redémarre la source et coupe les sessions WebRTC
    // en cours (image figée puis retour). Une source identique ne doit donc
    // provoquer aucune écriture.
    const current = await fetch(`${MEDIAMTX_API}/v3/config/paths/get/${streamName}`, {
      headers: mtxHeaders(),
      signal: AbortSignal.timeout(2000),
    });
    if (current.ok) {
      const config = await current.json().catch(() => null);
      if (config && config.source === rtspUrl) return true;
      const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/patch/${streamName}`, {
        method: 'PATCH',
        headers: mtxHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          source: rtspUrl,
          sourceOnDemand: true,
          sourceOnDemandStartTimeout: '4s',
          sourceOnDemandCloseAfter: '8s',
        }),
      });
      if (!res.ok) {
        logger.warn(`MediaMTX: impossible de mettre à jour ${streamName}: ${res.status}`);
        return false;
      }
      logger.info(`📹 Stream ${streamName} mis à jour dans MediaMTX`);
      return true;
    }

    // Ajouter le path dans MediaMTX via son API
    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/add/${streamName}`, {
      method: 'POST',
      headers: mtxHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        source: rtspUrl,
        sourceOnDemand: true,
        // 4 s : au-delà, MediaMTX considère la source muette et rend la main
        // (aligné sur VIDEO_WHEP_TIMEOUT_MS pour ne pas attendre 10 s).
        sourceOnDemandStartTimeout: '4s',
        // 8 s : libère vite le NVR quand on change de page ou de caméra.
        sourceOnDemandCloseAfter: '8s',
      }),
    });
    if (!res.ok) {
      logger.warn(`MediaMTX: impossible d'enregistrer ${streamName}: ${res.status}`);
      return false;
    }
    logger.info(`📹 Stream ${streamName} enregistré dans MediaMTX`);
    return true;
  } catch (e) {
    logger.warn(`MediaMTX non disponible pour ${streamName}: ${e.message}`);
    return false;
  }
}

// ── Retirer les paths d'une caméra de MediaMTX ──
// Appelé à la suppression d'une caméra : sans ça le path `cam-<id>` (et son
// éventuel `playback-<id>`) restaient enregistrés dans le proxy après coup.
// Best-effort : un proxy arrêté ne doit pas empêcher la suppression en base.
/**
 * Crée le chemin principal `prod-cam-<id>` dans MediaMTX s'il n'existe pas.
 * Le direct et l'image 1080p lisent ce chemin : sans lui, MediaMTX répond
 * « path is not configured » et ffmpeg ne voit qu'un « 400 Bad Request ».
 * Rend false si le chemin n'a pas pu être créé, sans lever d'erreur.
 */
export async function ensureMainStreamPath(camera) {
  if (!camera || !camera.id) return false;
  try {
    const rtspUrl = buildRtspUrl(camera, decryptPassword(camera.password_encrypted) || '');
    return await registerStreamInProxy(camera.id, rtspUrl);
  } catch (error) {
    logger.warn(`MediaMTX: chemin ${streamNameFor(camera.id)} impossible (${error.message})`);
    return false;
  }
}

export async function removeStreamFromProxy(cameraId) {
  const results = [];
  for (const streamName of [streamNameFor(cameraId), streamNameFor(cameraId, 'playback')]) {
    try {
      const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/delete/${streamName}`, {
        method: 'DELETE',
        headers: mtxHeaders(),
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        logger.info(`📹 Path ${streamName} retiré de MediaMTX`);
        results.push({ streamName, removed: true });
      } else if (res.status === 404) {
        // Déjà absent : rien à faire, ce n'est pas une erreur.
        results.push({ streamName, removed: false, absent: true });
      } else {
        const body = await res.text().catch(() => '');
        logger.warn(
          `MediaMTX: suppression de ${streamName} impossible (${res.status}) ${body.slice(0, 200)}`,
        );
        results.push({ streamName, removed: false, status: res.status });
      }
    } catch (e) {
      logger.warn(`MediaMTX injoignable pour supprimer ${streamName}: ${e.message}`);
      results.push({ streamName, removed: false, error: e.message });
    }
  }
  return results;
}

// ── Purge des paths orphelins ──
// Un path `<prefix>cam-<id>` / `<prefix>playback-<id>` dont la caméra n'existe
// plus en base (suppression antérieure au nettoyage, restauration de base,
// import…) reste sinon dans MediaMTX pour toujours.
// Seuls les paths de son préfixe sont supprimés : DEV ne retire pas ceux de
// PROD. Le chemin d'enregistrement `cam-<id>-sub` n'a pas de préfixe, donc il
// est commun aux deux environnements : la purge le signale, sans le supprimer.
export async function purgeOrphanStreamPaths(validCameraIds = []) {
  const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/list`, {
    headers: mtxHeaders(),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) {
    throw new VideoProxyError(
      'PROXY_UNAVAILABLE',
      `Proxy vidéo injoignable pour la purge des paths (HTTP ${res.status}).`,
      { status: 503, detail: { proxyStatus: res.status } },
    );
  }
  const items = (await res.json()).items || [];
  const valid = new Set(validCameraIds.map((id) => String(id)));
  const orphans = [];
  const skipped = [];
  for (const p of items) {
    const cameraId = parseStreamName(p.name);
    if (cameraId !== null) {
      if (!valid.has(cameraId)) orphans.push(p.name);
      continue;
    }
    const sharedId = parseSharedArchiveName(p.name);
    if (sharedId !== null && !valid.has(sharedId)) {
      // Nom d'archive commun à DEV et PROD : un humain décide, pas la purge.
      skipped.push({ streamName: p.name, cameraId: sharedId });
      logger.warn(
        `📹 Path ${p.name} non purgé : nom d'archive partagé par DEV et PROD (caméra ${sharedId})`,
      );
    }
  }

  const removed = [];
  const failed = [];
  for (const streamName of orphans) {
    try {
      const del = await fetch(`${MEDIAMTX_API}/v3/config/paths/delete/${streamName}`, {
        method: 'DELETE',
        headers: mtxHeaders(),
        signal: AbortSignal.timeout(2000),
      });
      if (del.ok || del.status === 404) {
        removed.push(streamName);
        logger.info(`📹 Path orphelin ${streamName} retiré de MediaMTX`);
      } else {
        failed.push({ streamName, status: del.status });
        logger.warn(`MediaMTX: purge de ${streamName} impossible (${del.status})`);
      }
    } catch (e) {
      failed.push({ streamName, error: e.message });
      logger.warn(`MediaMTX injoignable pour purger ${streamName}: ${e.message}`);
    }
  }

  return { scanned: items.length, orphans, removed, failed, skipped };
}

// ── Négociation WHEP : envoyer l'offre SDP du client, recevoir la réponse ──
// Lève une VideoProxyError typée : le code distingue proxy arrêté, source
// injoignable, source muette (timeout) et identifiants refusés.
export async function whepExchange(cameraId, clientOfferSdp, options = {}) {
  const streamName = streamNameFor(cameraId);
  const timeoutMs = options.timeoutMs || WHEP_TIMEOUT_MS;

  let res;
  try {
    res = await fetch(`${MEDIAMTX_WEBRTC}/${streamName}/whep`, {
      method: 'POST',
      headers: mtxHeaders({ 'Content-Type': 'application/sdp' }),
      body: clientOfferSdp,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const isTimeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    if (isTimeout) {
      const seconds = Math.round(timeoutMs / 100) / 10;
      logger.warn(`WHEP ${streamName} : pas de flux après ${seconds}s (source muette)`);
      throw new VideoProxyError(
        'SOURCE_TIMEOUT',
        `Flux ${streamName} muet : la source RTSP n'a pas ouvert le flux en ${seconds} s.`,
        { status: 504, detail: { streamName, timeoutMs } },
      );
    }
    // undici encapsule l'errno dans `cause` (parfois dans une AggregateError).
    const code =
      e?.cause?.code ||
      e?.cause?.errors?.[0]?.code ||
      e?.cause?.cause?.code ||
      e?.code ||
      'EUNKNOWN';
    logger.warn(`WHEP ${streamName} : proxy injoignable (${code}) ${e?.message || ''}`);
    throw new VideoProxyError(
      'PROXY_UNAVAILABLE',
      `Proxy vidéo arrêté ou injoignable (${MEDIAMTX_WEBRTC}) — ${describeNetworkError(code)}`,
      { status: 503, detail: { proxyUrl: MEDIAMTX_WEBRTC, errorCode: code } },
    );
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    logger.warn(`WHEP ${streamName} HTTP ${res.status}: ${errBody.slice(0, 300)}`);
    const unauthorized = /401|unauthori[sz]ed|authent/i.test(errBody);
    throw new VideoProxyError(
      unauthorized ? 'SOURCE_UNAUTHORIZED' : 'SOURCE_UNREACHABLE',
      unauthorized
        ? `La caméra refuse les identifiants RTSP (401) — vérifiez le compte du flux ${streamName}.`
        : `Source RTSP injoignable pour ${streamName} — le proxy a répondu HTTP ${res.status}.`,
      {
        status: 502,
        detail: { streamName, proxyStatus: res.status, proxyBody: errBody.slice(0, 300) },
      },
    );
  }

  const answerSdp = await res.text();
  const location = res.headers.get('location');
  return { answerSdp, location, streamName };
}

// ── Fermer une session WHEP ──
export async function whepDelete(sessionLocation) {
  if (!sessionLocation) return;
  try {
    // MediaMTX renvoie une location relative (`/cam-1/whep/<id>`, ou
    // `/prod-cam-1/whep/<id>` selon le préfixe) :
    // sans préfixe, fetch échouait et la session restait ouverte.
    const url = sessionLocation.startsWith('http')
      ? sessionLocation
      : `${MEDIAMTX_WEBRTC}${sessionLocation}`;
    await fetch(url, { method: 'DELETE', headers: mtxHeaders() });
  } catch {
    /* ignore */
  }
}

// ── Snapshot via HTTP ──
// ── Captures instantanées ──
// Dahua (et d'autres NVR) refusent l'accès HTTP au compte de la caméra.
// Chaque refus compte comme un échec de connexion et, au bout de quelques
// essais, le NVR verrouille le compte : le RTSP renvoie alors 401 et le
// direct échoue (« Source RTSP injoignable »). On négocie donc Digest, puis
// on met la caméra en pause après un refus pour arrêter d'insister.
const HTTP_AUTH_COOLDOWN_MS =
  Number(process.env.VIDEO_SNAPSHOT_AUTH_COOLDOWN_MS || process.env.VIDEO_HTTP_AUTH_COOLDOWN_MS) ||
  10 * 60 * 1000;
// Un 401 isolé est courant (nonce expiré). La pause n'arrive qu'après
// plusieurs refus consécutifs, pour ne pas priver l'aperçu sans raison.
const HTTP_AUTH_MAX_FAILURES = 3;
const httpAuthState = new Map();

/** Vrai si la caméra est en pause après trop de refus d'authentification. */
function isHttpAuthPaused(key) {
  const state = httpAuthState.get(key);
  return !!state && Date.now() < state.until;
}

/** Compte un refus ; au troisième d'affilée, met la caméra en pause. */
function noteHttpAuthRefusal(key, label) {
  const state = httpAuthState.get(key) || { failures: 0, until: 0 };
  state.failures += 1;
  if (state.failures >= HTTP_AUTH_MAX_FAILURES) {
    state.until = Date.now() + HTTP_AUTH_COOLDOWN_MS;
    state.failures = 0;
    const minutes = Math.round(HTTP_AUTH_COOLDOWN_MS / 60000);
    logger.warn(
      `${label}: accès HTTP refusé — pause ${minutes} min pour ne pas verrouiller le compte`,
    );
  }
  httpAuthState.set(key, state);
}

/** Efface les refus après une requête acceptée. */
function clearHttpAuthFailure(key) {
  httpAuthState.delete(key);
}

/**
 * Requête HTTP avec négociation Digest (repli Basic).
 * Dahua refuse le Basic seul : sans Digest, chaque appel compte comme un
 * échec de connexion et finit par verrouiller le compte du NVR.
 */
async function requestWithDigest(
  url,
  {
    method = 'GET',
    headers = {},
    body = null,
    user,
    password,
    timeoutMs = 5000,
    preferBasic = false,
  } = {},
) {
  const basic = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  const send = async (extraHeaders) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method,
        headers: { ...headers, ...extraHeaders },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };

  // Certaines routes du NVR (ptz.cgi) acceptent Basic et refusent Digest :
  // on envoie donc Basic d'abord quand l'appelant le demande, pour éviter un
  // aller-retour 401 inutile. Les captures font l'inverse (Digest seul).
  let res = await send(preferBasic ? { Authorization: basic } : {});
  if (res.status !== 401) return res;

  const challenge = res.headers.get('www-authenticate') || '';
  const target = new URL(url);
  const authHeaders = /^digest/i.test(challenge)
    ? {
        Authorization: buildDigestAuthorization({
          method,
          uri: target.pathname + target.search,
          user,
          password,
          challenge: parseDigestChallenge(challenge),
        }),
      }
    : { Authorization: basic };
  res = await send(authHeaders);
  return res;
}

// Le NVR n'accepte que quelques connexions HTTP à la fois : au-delà, les
// requêtes échouent (« fetch failed ») et les miniatures restent vides.
const SNAPSHOT_MAX_CONCURRENT = 1;
const SNAPSHOT_GAP_MS = 150;
const SNAPSHOT_CACHE_MS = 5000;
let snapshotActive = 0;
const snapshotQueue = [];
const snapshotCache = new Map();

/** Exécute une capture en limitant le nombre de requêtes simultanées. */
function withSnapshotSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      snapshotActive += 1;
      const release = () => {
        snapshotActive -= 1;
        const next = snapshotQueue.shift();
        if (next) next();
      };
      task().then(
        (value) => {
          release();
          resolve(value);
        },
        (error) => {
          release();
          reject(error);
        },
      );
    };
    if (snapshotActive < SNAPSHOT_MAX_CONCURRENT) run();
    else snapshotQueue.push(run);
  });
}

/** Décode un en-tête WWW-Authenticate: Digest en objet. */
export function parseDigestChallenge(header) {
  const params = {};
  const body = String(header || '').replace(/^Digest\s+/i, '');
  const re = /(\w+)=(?:"([^"]*)"|([^,]*))/g;
  let match;
  while ((match = re.exec(body))) {
    params[match[1].toLowerCase()] = match[2] !== undefined ? match[2] : match[3].trim();
  }
  return params;
}

/** Construit l'en-tête Authorization: Digest (MD5, qop=auth si proposé). */
export function buildDigestAuthorization({ method, uri, user, password, challenge }) {
  const md5 = (value) => crypto.createHash('md5').update(value).digest('hex');
  const realm = challenge.realm || '';
  const nonce = challenge.nonce || '';
  const qop = String(challenge.qop || '')
    .split(',')
    .map((value) => value.trim())
    .find((value) => value === 'auth');
  const nc = '00000001';
  const cnonce = crypto.randomBytes(8).toString('hex');
  const ha1 = md5(`${user}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const response = qop
    ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`);

  const parts = [
    `username="${user}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
    'algorithm=MD5',
  ];
  if (challenge.opaque) parts.push(`opaque="${challenge.opaque}"`);
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  return `Digest ${parts.join(', ')}`;
}

/**
 * Une requête de capture avec négociation Digest (repli Basic).
 * Retourne { buffer, contentType }, { authRefused: true } ou null.
 */
async function requestSnapshotImage(url, user, password) {
  const basic = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  const send = async (headers) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      return await fetch(url, { headers, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  };

  let res = await send({});
  if (res.status === 401) {
    const challenge = res.headers.get('www-authenticate') || '';
    const target = new URL(url);
    const headers = /^digest/i.test(challenge)
      ? {
          Authorization: buildDigestAuthorization({
            method: 'GET',
            uri: target.pathname + target.search,
            user,
            password,
            challenge: parseDigestChallenge(challenge),
          }),
        }
      : { Authorization: basic };
    res = await send(headers);
  }

  if (res.status === 401 || res.status === 403) return { authRefused: true };
  if (!res.ok) return null;

  const contentType = res.headers.get('content-type') || 'image/jpeg';
  if (!contentType.startsWith('image/')) {
    const text = await res.text().catch(() => '');
    return { authRefused: /invalid authority|not authori[sz]ed/i.test(text) };
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  return { buffer, contentType };
}

export async function fetchSnapshot(camera, password) {
  const brand = (camera.brand || '').toLowerCase();
  const user = camera.username || 'admin';
  const pass = password || '';
  const ip = camera.ip;
  const httpPort = camera.http_port || 80;
  // Le canal réel est celui de l'URL RTSP : la colonne `channel` vaut souvent 1
  // pour toutes les caméras d'un NVR, ce qui renvoyait l'image du canal 1.
  const ch = extractDahuaChannel(camera) ?? camera.channel ?? 1;

  const cooldownKey = camera.id ?? `${ip}:${httpPort}:${ch}`;
  if (isHttpAuthPaused(cooldownKey)) return null;

  // Une même miniature est demandée plusieurs fois par écran : un cache très
  // court évite d'inonder le NVR, qui coupe les connexions en rafale.
  const cached = snapshotCache.get(cooldownKey);
  if (cached && Date.now() - cached.at < SNAPSHOT_CACHE_MS) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }

  // Chemin par défaut selon la marque.
  let defaultPath;
  if (brand.includes('hikvision') || brand.includes('ezviz')) {
    defaultPath = `/ISAPI/Streaming/channels/${ch}01/picture`;
  } else if (brand.includes('dahua') || brand.includes('amcrest')) {
    defaultPath = `/cgi-bin/snapshot.cgi?channel=${ch}`;
  } else if (brand.includes('axis')) {
    defaultPath = '/axis-cgi/jpg/image.cgi';
  } else {
    defaultPath = '/snapshot.jpg';
  }

  // Un chemin personnalisé peut être faux (marque changée, chemin recopié).
  // On l'essaie d'abord, puis le chemin par défaut de la marque.
  const paths = camera.snapshot_path
    ? [camera.snapshot_path, defaultPath].filter(
        (path, index, list) => list.indexOf(path) === index,
      )
    : [defaultPath];

  for (const path of paths) {
    const url = `http://${ip}:${httpPort}${path}`;
    try {
      const result = await withSnapshotSlot(async () => {
        await new Promise((resolve) => setTimeout(resolve, SNAPSHOT_GAP_MS));
        return requestSnapshotImage(url, user, pass);
      });
      if (!result) continue;
      if (result.authRefused) {
        noteHttpAuthRefusal(cooldownKey, `Snapshot ${camera.name}`);
        return null;
      }
      clearHttpAuthFailure(cooldownKey);
      snapshotCache.set(cooldownKey, { ...result, at: Date.now() });
      return result;
    } catch (e) {
      logger.warn(`Snapshot failed for ${camera.name} (${path}): ${e.message}`);
    }
  }
  return null;
}

// ── Commandes PTZ ──
export async function sendPTZCommand(camera, password, command, speed = 1) {
  const brand = (camera.brand || '').toLowerCase();
  const user = camera.username || 'admin';
  const pass = password || '';
  const ip = camera.ip;
  const httpPort = camera.http_port || 80;
  const authKey = `ptz:${camera.id ?? `${ip}:${httpPort}`}`;

  // Même règle que les captures : un refus répété verrouille le compte du NVR,
  // donc on n'insiste pas et le direct reste disponible.
  if (isHttpAuthPaused(authKey)) {
    logger.warn(`PTZ ${command} ignoré pour ${camera.name}: accès HTTP en pause`);
    return false;
  }

  try {
    let url,
      method = 'GET',
      body = null,
      headers = {};

    if (brand.includes('dahua') || brand.includes('amcrest')) {
      // Dahua CGI PTZ
      const codeMap = {
        left: 'Left',
        right: 'Right',
        up: 'Up',
        down: 'Down',
        zoomin: 'ZoomTele',
        zoomout: 'ZoomWide',
        stop: 'Stop',
      };
      const code = codeMap[command] || 'Stop';
      const ch = camera.channel || 1;
      url = `http://${ip}:${httpPort}/cgi-bin/ptz.cgi?action=start&channel=${ch}&code=${code}&arg1=0&arg2=${speed}&arg3=0`;
    } else if (brand.includes('hikvision') || brand.includes('ezviz')) {
      // Hikvision ISAPI PTZ continuous
      method = 'PUT';
      headers['Content-Type'] = 'application/xml';
      const panSpeed = command === 'left' ? -speed * 30 : command === 'right' ? speed * 30 : 0;
      const tiltSpeed = command === 'up' ? speed * 30 : command === 'down' ? -speed * 30 : 0;
      const zoomSpeed = command === 'zoomin' ? speed * 10 : command === 'zoomout' ? -speed * 10 : 0;
      body = `<PTZData><pan>${panSpeed}</pan><tilt>${tiltSpeed}</tilt><zoom>${zoomSpeed}</zoom></PTZData>`;
      const ch = camera.channel || 1;
      url = `http://${ip}:${httpPort}/ISAPI/PTZCtrl/channels/${ch}/continuous`;
    } else {
      // ONVIF fallback — basic HTTP PTZ
      const codeMap = {
        left: 'left',
        right: 'right',
        up: 'up',
        down: 'down',
        zoomin: 'zoomin',
        zoomout: 'zoomout',
        stop: 'stop',
      };
      url = `http://${ip}:${httpPort}/ptz/${codeMap[command] || 'stop'}?speed=${speed}`;
    }

    const res = await requestWithDigest(url, {
      method,
      headers,
      body,
      user,
      password: pass,
      timeoutMs: 5000,
      preferBasic: true,
    });

    if (res.status === 401 || res.status === 403) {
      noteHttpAuthRefusal(authKey, `PTZ ${camera.name}`);
      return false;
    }
    clearHttpAuthFailure(authKey);
    return res.ok;
  } catch (e) {
    logger.warn(`PTZ command ${command} failed for ${camera.name}: ${e.message}`);
    return false;
  }
}

// ── NVR Recordings (Dahua) ──

/** Extraire le numéro de channel (1-based) depuis l'URL RTSP de la caméra */
export function extractDahuaChannel(camera) {
  if (!camera.rtsp_url) return null;
  const match = camera.rtsp_url.match(/channel=(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/** Extraire le mot de passe embarqué dans l'URL RTSP (fallback si password_encrypted est null) */
export function extractPasswordFromRtspUrl(camera) {
  if (!camera.rtsp_url) return '';
  const match = camera.rtsp_url.match(/:\/\/[^:]+:([^@]+)@/);
  return match ? decodeURIComponent(match[1]) : '';
}

/** Mot de passe caméra : mot de passe chiffré en priorité, sinon celui embarqué dans l'URL RTSP. */
export function resolveCameraPassword(camera) {
  return decryptPassword(camera?.password_encrypted) || extractPasswordFromRtspUrl(camera) || '';
}

/** Chercher les enregistrements NVR via l'API mediaFileFind de Dahua */
export async function searchNvrRecordings(camera, password, channel, startTime, endTime) {
  const user = camera.username || '888888';
  const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  const baseUrl = `http://${camera.ip}:${camera.http_port || 80}`;
  const ch = channel - 1; // API Dahua = channel 0-based

  // 1. Créer un finder
  const createRes = await fetch(`${baseUrl}/cgi-bin/mediaFileFind.cgi?action=factory.create`, {
    headers: { Authorization: auth },
    signal: AbortSignal.timeout(5000),
  });
  const createText = await createRes.text();
  const idMatch = createText.match(/result=(\d+)/);
  if (!idMatch) throw new Error('Impossible de créer la session de recherche NVR');
  const finderId = idMatch[1];

  try {
    // 2. Lancer la recherche
    const startEnc = encodeURIComponent(startTime);
    const endEnc = encodeURIComponent(endTime);
    const findUrl =
      `${baseUrl}/cgi-bin/mediaFileFind.cgi?action=findFile&object=${finderId}` +
      `&condition.Channel=${ch}&condition.StartTime=${startEnc}&condition.EndTime=${endEnc}` +
      `&condition.Types[0]=dav&condition.Flags[0]=Timing`;

    await fetch(findUrl, {
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(10000),
    });

    // 3. Récupérer les résultats par blocs de 30
    const allRecordings = [];
    let hasMore = true;
    while (hasMore) {
      const nextRes = await fetch(
        `${baseUrl}/cgi-bin/mediaFileFind.cgi?action=findNextFile&object=${finderId}&count=30`,
        { headers: { Authorization: auth }, signal: AbortSignal.timeout(5000) },
      );
      const nextText = await nextRes.text();
      const foundMatch = nextText.match(/found=(\d+)/);
      const count = foundMatch ? parseInt(foundMatch[1], 10) : 0;
      if (count === 0) {
        hasMore = false;
        break;
      }

      for (let i = 0; i < count; i++) {
        const sM = nextText.match(new RegExp(`items\\[${i}\\]\\.StartTime=(.+)`));
        const eM = nextText.match(new RegExp(`items\\[${i}\\]\\.EndTime=(.+)`));
        const lM = nextText.match(new RegExp(`items\\[${i}\\]\\.Length=(\\d+)`));
        if (sM && eM) {
          allRecordings.push({
            startTime: sM[1].trim(),
            endTime: eM[1].trim(),
            size: lM ? parseInt(lM[1].trim(), 10) : 0,
          });
        }
      }
    }

    return allRecordings;
  } finally {
    // Nettoyage
    fetch(`${baseUrl}/cgi-bin/mediaFileFind.cgi?action=close&object=${finderId}`, {
      headers: { Authorization: auth },
    }).catch(() => {});
    fetch(`${baseUrl}/cgi-bin/mediaFileFind.cgi?action=destroy&object=${finderId}`, {
      headers: { Authorization: auth },
    }).catch(() => {});
  }
}

/** Construire l'URL RTSP de playback pour une caméra Dahua/NVR */
export function buildPlaybackRtspUrl(camera, password, channel, startTime, endTime) {
  const user = camera.username || '888888';
  const pass = password || '';
  const fmt = (t) => t.replace(/[-: ]/g, '_'); // 2026-03-25 10:00:00 → 2026_03_25_10_00_00
  return (
    `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${camera.ip}:554` +
    `/cam/playback?channel=${channel}&starttime=${fmt(startTime)}&endtime=${fmt(endTime)}`
  );
}

/** Enregistrer le stream playback dans MediaMTX (path séparé) */
export async function registerPlaybackInProxy(cameraId, rtspUrl) {
  const streamName = streamNameFor(cameraId, 'playback');
  const pathConfig = {
    source: rtspUrl,
    sourceOnDemand: true,
    sourceOnDemandStartTimeout: '15s',
    sourceOnDemandCloseAfter: '60s',
  };
  try {
    // Supprimer l'ancien path (force reconnexion propre si le précédent est en erreur)
    // MediaMTX expose `delete` (et non `remove`, qui répond 404).
    const delRes = await fetch(`${MEDIAMTX_API}/v3/config/paths/delete/${streamName}`, {
      method: 'DELETE',
      headers: mtxHeaders(),
    }).catch(() => null);
    if (delRes?.ok) {
      await new Promise((r) => setTimeout(r, 500));
    }

    // Créer le path frais
    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/add/${streamName}`, {
      method: 'POST',
      headers: mtxHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(pathConfig),
    });
    if (res.ok) {
      logger.info(`🎬 Playback ${streamName} enregistré dans MediaMTX`);
      return true;
    }

    // Si le runtime path existe encore (DELETE config ≠ runtime cleanup),
    // mettre à jour via PATCH pour changer l'URL source
    if (res.status === 400) {
      const patchRes = await fetch(`${MEDIAMTX_API}/v3/config/paths/patch/${streamName}`, {
        method: 'PATCH',
        headers: mtxHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(pathConfig),
      });
      if (patchRes.ok) {
        logger.info(`🎬 Playback ${streamName} mis à jour dans MediaMTX`);
        return true;
      }
    }

    const errText = await res.text().catch(() => '');
    logger.warn(`MediaMTX: impossible d'enregistrer ${streamName}: ${res.status} ${errText}`);
    return false;
  } catch (e) {
    logger.warn(`MediaMTX non disponible pour ${streamName}: ${e.message}`);
    return false;
  }
}

/** WHEP exchange pour un stream playback */
export async function whepPlaybackExchange(cameraId, clientOfferSdp) {
  const streamName = streamNameFor(cameraId, 'playback');
  try {
    const res = await fetch(`${MEDIAMTX_WEBRTC}/${streamName}/whep`, {
      method: 'POST',
      headers: mtxHeaders({ 'Content-Type': 'application/sdp' }),
      body: clientOfferSdp,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      logger.warn(`WHEP playback ${streamName} HTTP ${res.status}: ${errBody}`);
      return null;
    }
    const answerSdp = await res.text();
    const location = res.headers.get('location');
    return { answerSdp, location, streamName };
  } catch (e) {
    logger.warn(`WHEP playback exchange failed for ${streamName}: ${e.message}`);
    return null;
  }
}

// ── Statut MediaMTX ──
export async function getProxyStatus() {
  try {
    const res = await fetch(`${MEDIAMTX_API}/v3/paths/list`, {
      headers: mtxHeaders(),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { running: false, paths: [] };
    const data = await res.json();
    return { running: true, paths: data.items || [] };
  } catch {
    return { running: false, paths: [] };
  }
}
