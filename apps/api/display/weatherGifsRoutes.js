// ═══════════════════════════════════════════════════════════════
// apps/api/display/weatherGifsRoutes.js
// Météo (proxy OpenWeatherMap) et GIFs statiques du Dashboard TV.
// Extraits de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import { basename, resolve } from 'node:path';

import fs from 'fs';

import db from '../database.js';
import logger from '../logger.js';

/**
 * @param {import('express').Application} app
 * @param {{
 *   optionalTvToken: import('express').RequestHandler,
 *   gifsDir: string,
 * }} deps
 */
export function setupDisplayWeatherGifsRoutes(app, { optionalTvToken, gifsDir }) {
  // ──────────────────── MÉTÉO ───────────────────────────────────

  // GET /api/display/weather — Proxy OpenWeatherMap (auth TV ou admin)
  app.get('/api/display/weather', optionalTvToken, async (_req, res) => {
    try {
      const apiKeyRow = db
        .prepare("SELECT value FROM display_config WHERE key = 'weatherApiKey'")
        .get();
      const cityRow = db
        .prepare("SELECT value FROM display_config WHERE key = 'weatherCity'")
        .get();
      const apiKey = apiKeyRow ? JSON.parse(apiKeyRow.value) : '';
      const city = cityRow ? JSON.parse(cityRow.value) : 'Saint-Denis,RE,FR';

      if (!apiKey)
        return res.status(503).json({ success: false, error: 'Clé API météo non configurée' });

      const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${apiKey}&units=metric&lang=fr`;
      const response = await fetch(url);
      const data = await response.json();
      if (!response.ok) return res.status(response.status).json(data);
      res.json(data);
    } catch (error) {
      logger.error('Display weather:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // ── Servir les GIFs statiques (accès public pour l'écran TV) ──
  // [AUDIT FIX CRIT-2 + B3] Protection path traversal renforcée (path.resolve)
  app.get('/api/display/gifs/:filename', (req, res) => {
    const sanitized = basename(req.params.filename);
    const normalizedBase = resolve(gifsDir);
    const filePath = resolve(gifsDir, sanitized);
    // Vérifier que le chemin résolu reste dans gifsDir
    if (!filePath.startsWith(normalizedBase + '/') && filePath !== normalizedBase) {
      return res.status(403).json({ success: false, error: 'Accès interdit' });
    }
    if (fs.existsSync(filePath)) {
      res.sendFile(filePath);
    } else {
      res.status(404).json({ success: false, error: 'Fichier introuvable' });
    }
  });
}
