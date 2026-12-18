// ═══════════════════════════════════════════════════════════════
// Module Surveillance Vidéo — Routes Événements du direct
// Extrait de videoRoutes.js
// ═══════════════════════════════════════════════════════════════

import { join } from 'node:path';

import db from './database.js';
import logger from './logger.js';
import { cleanCameraIds, liveWatcherEnabled, liveWatchMax } from './videoLiveEvents.js';
import { readWatchList, saveWatchList } from './videoLiveSettings.js';
import { applyWatchList, LIVE_CLIP_DIR, watchedCameraIds } from './videoLiveWatcher.js';

export function setupVideoLiveRoutes(app, authenticateToken, requireAdmin) {
  // ── Événements du direct (détection automatique) ──

  // GET /api/video/live-events — personnes vues sur le direct
  app.get('/api/video/live-events', authenticateToken, requireAdmin, (req, res) => {
    try {
      const date = String(req.query.date || '').trim();
      const cameraId = Number.parseInt(req.query.cameraId, 10);
      const cameraFilter = Number.isInteger(cameraId) ? cameraId : null;
      const rows = db
        .prepare(
          `SELECT e.id, e.camera_id, e.detected_at, e.score, e.bbox, e.still, e.clip,
                  c.name AS camera_name
           FROM video_live_events e
           LEFT JOIN cameras c ON c.id = e.camera_id
           WHERE (? = '' OR date(e.detected_at, 'localtime') = ?)
             AND (? IS NULL OR e.camera_id = ?)
           ORDER BY e.detected_at DESC
           LIMIT 200`,
        )
        .all(date, date, cameraFilter, cameraFilter);
      res.json({
        success: true,
        events: rows.map((row) => ({
          id: row.id,
          cameraId: row.camera_id,
          cameraName: row.camera_name,
          detectedAt: row.detected_at,
          score: row.score,
          bbox: row.bbox ? JSON.parse(row.bbox) : null,
          still: Boolean(row.still),
          clip: Boolean(row.clip),
        })),
      });
    } catch (error) {
      logger.error('GET /api/video/live-events:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/live-events/:id/still — image fixe 1080p de l'événement
  app.get('/api/video/live-events/:id/still', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    const row = db.prepare('SELECT still FROM video_live_events WHERE id = ?').get(id);
    if (!row || !row.still) {
      return res.status(404).json({ success: false, error: 'Image absente' });
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(join(LIVE_CLIP_DIR, row.still), (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: 'Fichier absent' });
      }
    });
  });

  // GET /api/video/live-events/:id/clip — extrait 1080p de l'événement
  app.get('/api/video/live-events/:id/clip', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    const row = db.prepare('SELECT clip FROM video_live_events WHERE id = ?').get(id);
    if (!row || !row.clip) {
      return res.status(404).json({ success: false, error: 'Extrait absent' });
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(join(LIVE_CLIP_DIR, row.clip), (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ success: false, error: 'Fichier absent' });
      }
    });
  });

  // GET /api/video/live-watch — caméras surveillées par l'IA, et choix possible
  app.get('/api/video/live-watch', authenticateToken, requireAdmin, (req, res) => {
    const limit = liveWatchMax();
    try {
      const cameras = db
        .prepare('SELECT id, name FROM cameras WHERE enabled = 1 ORDER BY sort_order, id')
        .all();
      const watching = watchedCameraIds();
      const stored = readWatchList(db, limit);
      res.json({
        success: true,
        enabled: liveWatcherEnabled(),
        limit: limit,
        cameraIds: watching,
        stored: stored,
        cameras: cameras.map((camera) => ({
          id: camera.id,
          name: camera.name,
          watched: watching.includes(camera.id),
        })),
      });
    } catch (error) {
      logger.error('GET /api/video/live-watch:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/video/live-watch — change les caméras surveillées, sans redémarrage
  app.put('/api/video/live-watch', authenticateToken, requireAdmin, (req, res) => {
    const limit = liveWatchMax();
    const body = req.body || {};
    const ids = cleanCameraIds(body.cameraIds ?? body.camera_ids);
    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Choisissez au moins une caméra' });
    }
    if (ids.length > limit) {
      return res.status(400).json({ success: false, error: `${limit} caméras au maximum` });
    }
    try {
      const known = db
        .prepare(
          `SELECT id FROM cameras WHERE enabled = 1 AND id IN (${ids.map(() => '?').join(',')})`,
        )
        .all(...ids)
        .map((row) => row.id);
      const unknown = ids.filter((id) => !known.includes(id));
      if (unknown.length > 0) {
        return res
          .status(400)
          .json({ success: false, error: `Caméra inactive ou inconnue: ${unknown.join(', ')}` });
      }
      saveWatchList(db, ids, limit);
      const applied = applyWatchList(ids);
      logger.info(
        `IA direct: réglage ${ids.join(',')} appliqué -> ${applied.map((camera) => camera.id).join(',') || 'aucune caméra'}`,
      );
      res.json({
        success: true,
        enabled: liveWatcherEnabled(),
        limit: limit,
        cameraIds: applied.map((camera) => camera.id),
      });
    } catch (error) {
      logger.error('PUT /api/video/live-watch:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
