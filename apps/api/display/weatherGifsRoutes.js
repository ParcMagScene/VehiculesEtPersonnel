// ═══════════════════════════════════════════════════════════════
// apps/api/display/weatherGifsRoutes.js
// Météo (proxy OpenWeatherMap) et GIFs statiques du Dashboard TV.
// Extraits de displayRoutes.js.
// ═══════════════════════════════════════════════════════════════

import fs from 'fs';

import { createWeatherProxyHandler, resolveSafePath } from './shared.js';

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
  app.get('/api/display/weather', optionalTvToken, createWeatherProxyHandler('Display weather:'));

  // ── Servir les GIFs statiques (accès public pour l'écran TV) ──
  // [AUDIT FIX CRIT-2 + B3] Protection path traversal renforcée (path.resolve)
  app.get('/api/display/gifs/:filename', (req, res) => {
    const filePath = resolveSafePath(gifsDir, req.params.filename);
    // Vérifier que le chemin résolu reste dans gifsDir
    if (!filePath) {
      return res.status(403).json({ success: false, error: 'Accès interdit' });
    }
    if (fs.existsSync(filePath)) {
      res.sendFile(filePath);
    } else {
      res.status(404).json({ success: false, error: 'Fichier introuvable' });
    }
  });
}
