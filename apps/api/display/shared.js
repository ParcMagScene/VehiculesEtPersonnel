// ═══════════════════════════════════════════════════════════════
// Module Display — Helpers partagés des sous-modules display/.
// Extraits de displayRoutes.js et des routes display/.
// ═══════════════════════════════════════════════════════════════

import fs from 'fs';
import { basename, resolve, sep } from 'path';

import db from '../database.js';
import logger from '../logger.js';

// MIME acceptés par l'upload de la photo furtive et des logos/images.
export const DISPLAY_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

// Libellés des sections de tâches affichés sur les écrans TV.
export const SECTION_LABELS = Object.freeze({
  rdv: 'RDV',
  evenements: 'Événement',
  taches_prioritaires: 'Prioritaire',
  courses: 'Courses',
  prep_locations: 'Prépa Location',
  prep_prestations: 'Prépa Prestation',
  prep_ventes: 'Prépa Vente',
  prep_installations: 'Prépa Installation',
  prep_tournees: 'Prépa Tournée',
  chargement: 'Chargement',
  depart: 'Départ',
  enlevement: 'Enlèvement',
  retour: 'Retour',
  recuperation: 'Récupération',
  retrait_client: 'Retrait Client',
  retour_client: 'Retour Client',
  installation: 'Installation',
  taches_secondaires: 'Secondaire',
  manual: 'Divers',
});

// ── Helper : lire/écrire fichier JSON config ──────────────────
export function readJsonFile(filePath, fallback = {}) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    logger.warn('JSON read error:', e.message);
  }
  return fallback;
}

export function writeJsonFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

// Lit toutes les clés/valeurs de display_config (JSON parsé, repli sur la chaîne brute).
export function readDisplayConfigMap() {
  const rows = db.prepare('SELECT key, value FROM display_config').all();
  const config = {};
  rows.forEach((r) => {
    try {
      config[r.key] = JSON.parse(r.value);
    } catch {
      config[r.key] = r.value;
    }
  });
  return config;
}

// Lit une clé de display_config (JSON parsé) avec valeur de repli.
export function getDisplayConfigValue(key, fallback = '') {
  const row = db.prepare('SELECT value FROM display_config WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

// Résout un nom de fichier dans un dossier de base en bloquant toute sortie de dossier.
export function resolveSafePath(baseDir, filename) {
  const safeName = basename(String(filename || ''));
  if (!safeName || safeName === '.' || safeName === '..') return null;
  const baseResolved = resolve(baseDir);
  const filePath = resolve(baseDir, safeName);
  if (filePath !== baseResolved && !filePath.startsWith(baseResolved + sep)) return null;
  return filePath;
}

// Photos d'un flux furtif : format actuel (photos[]) ou ancien (path).
export function normalizeSneakyPhotos(config) {
  if (!config || typeof config !== 'object') return [];
  const source =
    Array.isArray(config.photos) && config.photos.length > 0 ? config.photos : [config];
  return source
    .filter((photo) => photo && typeof photo.path === 'string' && photo.path)
    .map((photo) => ({
      filename:
        typeof photo.filename === 'string' && photo.filename
          ? photo.filename
          : basename(photo.path),
      path: photo.path,
    }));
}

// Chemins du flux s'il est actif et non expiré.
export function getActiveSneakyPhotoPaths(config, now = new Date()) {
  const expiresAt = new Date(config?.expiresAt).getTime();
  if (!config?.active || !Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return [];
  return normalizeSneakyPhotos(config).map((photo) => photo.path);
}

// Handler commun du proxy météo OpenWeatherMap (/api/weather et /api/display/weather).
export function createWeatherProxyHandler(logLabel, { propagateErrorStatus = true } = {}) {
  return async (_req, res) => {
    try {
      const apiKey = getDisplayConfigValue('weatherApiKey', '');
      const city = getDisplayConfigValue('weatherCity', 'Saint-Denis,RE,FR');
      if (!apiKey)
        return res.status(503).json({ success: false, error: 'Clé API météo non configurée' });
      const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${apiKey}&units=metric&lang=fr`;
      const response = await fetch(url);
      const data = await response.json();
      if (propagateErrorStatus && !response.ok) return res.status(response.status).json(data);
      res.json(data);
    } catch (error) {
      logger.error(logLabel, error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  };
}
