// ═══════════════════════════════════════════════════════════════
// Module Surveillance Vidéo — Routes Archive des segments
// Extrait de videoRoutes.js
// ═══════════════════════════════════════════════════════════════

import { Readable } from 'node:stream';

import db from './database.js';
import logger from './logger.js';
import {
  archiveStatus,
  ensureArchivePath,
  listArchiveSegments,
  openArchiveSegment,
} from './videoArchiveService.js';
import { buildRtspUrl, decryptPassword, extractPasswordFromRtspUrl } from './videoProxyService.js';

export function setupVideoArchiveRoutes(app, authenticateToken, requireAdmin) {
  // ── Archive des segments sur le serveur ──
  // Le NVR ne garde que quelques jours. MediaMTX enregistre le sous-flux de
  // chaque caméra et supprime les segments au-delà de la durée de conservation.
  const syncArchivePaths = async () => {
    const cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
    let ok = 0;
    for (const camera of cameras) {
      try {
        const pwd =
          decryptPassword(camera.password_encrypted) || extractPasswordFromRtspUrl(camera) || '';
        const subUrl = buildRtspUrl({ ...camera, stream_profile: 'sub' }, pwd);
        if (await ensureArchivePath(camera, subUrl)) ok += 1;
      } catch (e) {
        logger.warn(`Archive ${camera.name}: ${e.message}`);
      }
    }
    logger.info(`📼 Archive : ${ok}/${cameras.length} caméra(s) enregistrée(s)`);
    return ok;
  };

  // État de l'archive : espace libre, durée de conservation, caméras suivies.
  app.get('/api/video/archive/status', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const cameras = db.prepare('SELECT id, name FROM cameras WHERE enabled = 1').all();
      res.json(await archiveStatus(cameras));
    } catch (error) {
      logger.error('GET /api/video/archive/status:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Active ou met à jour l'enregistrement pour toutes les caméras activées.
  app.post('/api/video/archive/sync', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const count = await syncArchivePaths();
      res.json({ success: true, cameras: count });
    } catch (error) {
      logger.error('POST /api/video/archive/sync:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Segments archivés d'une caméra pour une date.
  app.get('/api/video/cameras/:id/archive', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const date = String(req.query.date || '');
    if (isNaN(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    try {
      const result = await listArchiveSegments(id, date);
      res.json({ cameraId: id, date, ...result });
    } catch (error) {
      logger.error('GET /api/video/cameras/:id/archive:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // Flux d'un segment archivé (fMP4 lisible par le navigateur).
  app.get('/api/video/cameras/:id/archive/segment', authenticateToken, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const start = String(req.query.start || '');
    const duration = Number(req.query.duration) || 0;
    if (isNaN(id) || !start || !duration) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    try {
      const upstream = await openArchiveSegment(id, start, duration);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Cache-Control', 'no-store');
      Readable.fromWeb(upstream.body).pipe(res);
    } catch (error) {
      logger.warn(`Archive segment ${id}: ${error.message}`);
      res.status(502).json({ success: false, error: error.message });
    }
  });

  return { syncArchivePaths };
}
