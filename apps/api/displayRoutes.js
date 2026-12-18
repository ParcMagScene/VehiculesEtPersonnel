// ═══════════════════════════════════════════════════════════════
// apps/api/displayRoutes.js — Routes API pour le module Dashboard
// (Affichage dynamique : écrans, playlists, médias, messages, templates, logs)
// ═══════════════════════════════════════════════════════════════

import rateLimit from 'express-rate-limit';
import fs from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import db from './database.js';
import { setupDisplayConfigRoutes } from './display/configRoutes.js';
import { setupDisplayContentRoutes } from './display/contentRoutes.js';
import { setupDisplayLegacyTvRoutes } from './display/legacyTvRoutes.js';
import { setupDisplaySneakyRoutes } from './display/sneakyRoutes.js';
import { setupDisplayTvPublicRoutes } from './display/tvPublicRoutes.js';
import { setupDisplayTvStateRoutes } from './display/tvStateRoutes.js';
import { setupDisplayWeatherGifsRoutes } from './display/weatherGifsRoutes.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { optionalTvToken, verifyTvToken } from './middleware/tvAuth.js';

// Rate limiter dédié pour les endpoints TV publics (écriture)
const tvWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes TV, réessayez dans un instant' },
});

// Validation stricte d'eventId (alphanumérique + tirets/underscores, max 200 chars)
function isValidEventId(id) {
  return (
    typeof id === 'string' && id.length > 0 && id.length <= 200 && /^[a-zA-Z0-9_\-:.]+$/.test(id)
  );
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ── Répertoires Dashboard TV ──────────────────────────────────
const displayDataDir = join(__dirname, 'display-data');
const gifsDir = join(__dirname, '..', '..', 'public', 'display-gifs');
const logoDir = join(__dirname, '..', '..', 'public', 'display-logo');
const sneakyDir = join(__dirname, '..', '..', 'public', 'display-sneaky');
[displayDataDir, gifsDir, logoDir, sneakyDir].forEach((d) => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// ── Nettoyage titre tâche pour affichage TV (retire emojis, label section, numéro AF) ──
/* eslint-disable no-misleading-character-class */
const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}\u2700-\u27BF]/gu;
/* eslint-enable no-misleading-character-class */
const SECTION_LABEL_RE =
  /^(Pr[eé]paration|Chargement|D[eé]part|Enl[eè]vement|Retour|R[eé]cup[eé]ration|Installation|Livraison|Montage|D[eé]montage|Prioritaires?|Secondaires?|Courses?|Divers)\s*[—–\-:]?\s*/i;

// Retire toute occurrence "AF<digits>" du texte (fournie via affaire_num si connue, sinon détectée génériquement).
function stripAfFromText(text, affaireNum) {
  if (!text) return text;
  let out = text;
  const applyStrip = (num) => {
    if (!num) return;
    const digits = num.replace(/^AF/i, '');
    if (!digits) return;
    const flexDigits = digits.split('').join('\\s*');
    const pattern = new RegExp('\\bAF\\s*' + flexDigits + '\\b', 'gi');
    out = out.replace(pattern, '');
  };
  applyStrip(affaireNum);
  // Filet de sécurité : toute AF\d{3,} restante
  out = out.replace(/\bAF\s*\d{3,}\b/gi, '');
  return out;
}

function cleanTvTitle(t) {
  // Priorité : titre édité par l'utilisateur > titre Google
  let title = (t.title || t.google_event_title || '').replace(EMOJI_RE, '').trim();
  title = title.replace(SECTION_LABEL_RE, '').trim();
  const affNum = t.affaire_num || '';
  title = stripAfFromText(title, affNum);
  title = title
    .replace(/\s*[—–-]\s*(?=[—–-]|$)/g, '')
    .replace(/^[\s—–-]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  // Fallback : nom de l'affaire > client de l'événement > notes
  if (!title)
    title =
      (t.affaire_nom || '').trim() ||
      (t.affaire_titre || '').trim() ||
      (t.affaire_client || '').trim() ||
      (t.event_client || '').trim() ||
      t.notes ||
      '-';
  // Le fallback peut lui aussi contenir le numéro AF : re-nettoyage final.
  title = stripAfFromText(title, affNum)
    .replace(/\s*[—–-]\s*(?=[—–-]|$)/g, '')
    .replace(/^[\s—–-]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!title) title = '-';
  // Auto-majuscule
  return title.charAt(0).toUpperCase() + title.slice(1);
}

// ── Helper : lire/écrire fichier JSON config ──────────────────
function readJsonFile(filePath, fallback = {}) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    logger.warn('JSON read error:', e.message);
  }
  return fallback;
}

// ── Helper : écriture log ──────────────────────────────────────
function logAction(screenId, action, details, userId) {
  try {
    db.prepare(
      `
      INSERT INTO display_logs (screen_id, action, details, user_id)
      VALUES (?, ?, ?, ?)
    `,
    ).run(screenId, action, JSON.stringify(details), userId);
  } catch (e) {
    logger.warn('Display log write error:', e.message);
  }
}

// ════════════════════════════════════════════════════════════════
export function setupDisplayRoutes(app, authenticateToken, requireAdmin) {
  // ═══ Garde d'écriture ═══
  // Écrans, playlists, templates et configuration d'affichage sont réservés aux
  // administrateurs (`requireAdmin`). Les médias, messages et l'alarme de test
  // portent `requireNotReadOnly` : un compte en lecture seule ne peut pas les
  // modifier. Restent ouverts, volontairement, le heartbeat d'écran (télémétrie
  // `last_seen`) et `POST /api/display/sonos-config` (route dépréciée qui répond
  // 410 sans rien écrire).

  // ════════════════════════════════════════
  // CONTENU (écrans, playlists, médias, messages, templates, logs, stats)
  // ════════════════════════════════════════
  setupDisplayContentRoutes(app, authenticateToken, requireAdmin, { logAction });

  logger.info('✅ Routes Display (Dashboard) configurées');

  // ═══════════════════════════════════════════════════════════════
  //  DASHBOARD TV — Routes intégrées depuis calendar-dashboard
  // ═══════════════════════════════════════════════════════════════

  // ════════════════════════════════════════
  // CONFIGURATION TV (apparence, messages d'accueil, règles, icônes, logo)
  // ════════════════════════════════════════
  setupDisplayConfigRoutes(app, authenticateToken, requireAdmin, {
    logAction,
    displayDataDir,
    readJsonFile,
  });

  // ════════════════════════════════════════
  // PHOTO FURTIVE ET MESSAGE FURTIF
  // ════════════════════════════════════════
  setupDisplaySneakyRoutes(app, authenticateToken, requireAdmin, {
    logAction,
    displayDataDir,
    readJsonFile,
  });

  // ════════════════════════════════════════
  // MÉTÉO ET GIFS STATIQUES
  // ════════════════════════════════════════
  setupDisplayWeatherGifsRoutes(app, { optionalTvToken, gifsDir });

  // ──────────────────── SONOS → voir sonosRoutes.js ──────────

  // ════════════════════════════════════════
  // ÉTAT TV ADMIN (aperçu TV)
  // ════════════════════════════════════════
  setupDisplayTvStateRoutes(app, authenticateToken, {
    cleanTvTitle,
    displayDataDir,
    logoDir,
  });

  // ════════════════════════════════════════
  // ENDPOINTS TV PUBLICS ET ALARME DE TEST
  // ════════════════════════════════════════
  setupDisplayTvPublicRoutes(app, {
    authenticateToken,
    requireNotReadOnly,
    optionalTvToken,
    verifyTvToken,
    tvWriteLimiter,
    cleanTvTitle,
    displayDataDir,
    logoDir,
  });

  // [S2-1] Routes /api/... legacy TV extraites dans display/legacyTvRoutes.js
  setupDisplayLegacyTvRoutes(app, {
    optionalTvToken,
    verifyTvToken,
    tvWriteLimiter,
    displayDataDir,
    sneakyDir,
    logoDir,
    readJsonFile,
    isValidEventId,
  });

  logger.info(
    '✅ Routes Dashboard TV (apparence, messages, couleurs, icônes, Sonos, TV public, compat legacy) configurées',
  );
}
