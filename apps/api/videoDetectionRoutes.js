// ═══════════════════════════════════════════════════════════════
// Module Surveillance Vidéo — Routes Détections locales (IA)
// Extrait de videoRoutes.js
// ═══════════════════════════════════════════════════════════════

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import db from './database.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { zonesUpdateSchema } from './schemas/video.js';
import {
  analyzeSegment,
  cropImage,
  detectImage,
  DETECTION_RETENTION_DAYS,
  DETECTIONS_DIR,
  exportClip,
  purgeDetectionFiles,
  writeThumbnail,
} from './videoAiService.js';
import {
  archiveDirForName,
  archiveStreamName,
  legacyArchiveStreamName,
} from './videoArchiveService.js';
import { detectionBox, detectionTime, isInZones, segmentName } from './videoDetections.js';

export function setupVideoDetectionRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { analyze = analyzeSegment } = {},
) {
  // ── Détections locales (IA) ──
  // Un modèle YOLOX tourne sur le serveur. Aucune image ne sort du réseau.
  // L'analyse se fait sur les segments archivés, puis le résultat est rangé
  // dans `video_detections`. Le suivi donne un numéro par personne.

  /**
   * Retrouve le fichier d'archive qui contient un instant donné.
   * Cherche dans le dossier préfixé, puis dans l'ancien `cam-<id>-sub`.
   */
  const findArchiveFile = async (cameraId, startIso) => {
    const target = new Date(startIso).getTime();
    if (Number.isNaN(target)) return null;
    const dirs = [
      archiveDirForName(archiveStreamName(cameraId)),
      archiveDirForName(legacyArchiveStreamName(cameraId)),
    ];
    let best = null;
    for (const dir of dirs) {
      let names;
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith('.mp4')) continue;
        const match = name.match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
        if (!match) continue;
        const fileStart = new Date(
          Number(match[1]),
          Number(match[2]) - 1,
          Number(match[3]),
          Number(match[4]),
          Number(match[5]),
          Number(match[6]),
        ).getTime();
        if (fileStart <= target && (!best || fileStart > best.start)) {
          best = { start: fileStart, path: join(dir, name), name };
        }
      }
    }
    return best;
  };

  const detectionById = (req) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return null;
    return db.prepare('SELECT * FROM video_detections WHERE id = ?').get(id) || null;
  };

  // Purge des vignettes et des détections au-delà de la rétention.
  // Une vignette pèse quelques dizaines de Ko : sans purge, le dossier
  // grossit sans fin. Les lignes sans vignette partent aussi.
  const purgeOldDetections = async () => {
    const cutoff = new Date(
      Date.now() - DETECTION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    try {
      const files = await purgeDetectionFiles();
      const rows = db.prepare('DELETE FROM video_detections WHERE detected_at < ?').run(cutoff);
      // Une tâche terminée reste lisible une journée, puis part.
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      db.prepare('DELETE FROM video_ai_jobs WHERE finished_at IS NOT NULL AND finished_at < ?').run(
        dayAgo,
      );
      if (files.removed || rows.changes) {
        logger.info(
          `🧹 IA: purge de plus de ${DETECTION_RETENTION_DAYS} jours — ` +
            `${files.removed} vignette(s), ${rows.changes} détection(s)`,
        );
      }
    } catch (error) {
      logger.warn(`Purge des détections IA impossible: ${error.message}`);
    }
  };
  purgeOldDetections();
  // unref() : ne pas retenir le processus en fin de test.
  setInterval(purgeOldDetections, 6 * 60 * 60 * 1000).unref();

  // Analyses en fond. L'état vit dans `video_ai_jobs` : un redémarrage ne
  // perd pas la tâche et le web retrouve son état.
  const jobById = (id) => db.prepare('SELECT * FROM video_ai_jobs WHERE id = ?').get(id) || null;

  const jobView = (row) => ({
    id: row.id,
    cameraId: row.camera_id,
    start: row.start,
    status: row.status,
    frames: row.frames,
    persons: row.persons,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  });

  /** Zones de détection d'une caméra. */
  const zonesOfCamera = (cameraId) =>
    db
      .prepare(
        `SELECT id, camera_id, name, x, y, w, h, enabled
         FROM video_zones WHERE camera_id = ? ORDER BY id`,
      )
      .all(cameraId);

  /** Range les détections d'une analyse terminée. */
  const saveAnalysis = async (job, events) => {
    // Une détection est une personne, à un instant, dans un fichier. La clé
    // est la caméra, le nom du fichier, l'heure arrondie à la seconde et la
    // boîte : deux analyses du même fichier écrivent la même ligne, même si
    // leur départ diffère, et deux personnes ou deux instants restent deux
    // lignes. L'index unique de la table tranche.
    const segment = segmentName(job.file_path);
    const zones = zonesOfCamera(job.camera_id);
    // Lignes écrites avant la colonne `segment_file` : pas de clé, donc on
    // efface celles dont l'heure tombe dans la fenêtre analysée.
    const startMs = new Date(job.start).getTime();
    const stale = db
      .prepare(
        `SELECT id, detected_at FROM video_detections
         WHERE camera_id = ? AND segment_file IS NULL`,
      )
      .all(job.camera_id)
      .filter((row) => {
        const at = new Date(row.detected_at).getTime();
        return at >= startMs && at < startMs + job.duration * 1000;
      })
      .map((row) => row.id);
    if (stale.length) {
      db.prepare(
        `DELETE FROM video_detections WHERE id IN (${stale.map(() => '?').join(', ')})`,
      ).run(...stale);
    }
    const insert = db.prepare(`INSERT OR REPLACE INTO video_detections
      (camera_id, label, track_id, detected_at, segment_start, segment_file, segment_sec,
       score, bbox, thumbnail)
      VALUES (?, 'person', ?, ?, ?, ?, ?, ?, ?, ?)`);
    let saved = 0;
    for (const event of events) {
      // Une zone active limite ce qu'on garde ; sans zone, tout passe.
      if (!isInZones(zones, event.bbox)) continue;
      let thumbnail = null;
      try {
        thumbnail = await writeThumbnail(event, job.file_path);
      } catch (error) {
        logger.warn(`Vignette IA ${job.camera_id}: ${error.message}`);
      }
      insert.run(
        job.camera_id,
        event.trackId,
        detectionTime(event.detectedAt),
        job.start,
        segment,
        job.start_sec,
        event.score,
        detectionBox(event.bbox),
        thumbnail,
      );
      saved += 1;
    }
    return saved;
  };

  /** Travail de fond : l'état en base suit l'avancement. */
  const runAnalysis = async (job) => {
    const updateFrames = db.prepare('UPDATE video_ai_jobs SET frames = ? WHERE id = ?');
    try {
      const result = await analyze({
        cameraId: job.camera_id,
        filePath: job.file_path,
        segmentStart: job.start,
        startSec: job.start_sec,
        fps: 1,
        maxFrames: job.duration,
        onProgress: (frames) => {
          // Écriture régulière plutôt qu'à chaque image.
          if (frames % 10 === 0) updateFrames.run(frames, job.id);
        },
      });
      const persons = await saveAnalysis(job, result.events);
      db.prepare(
        `UPDATE video_ai_jobs SET status = 'termine', frames = ?, persons = ?, finished_at = ?
         WHERE id = ?`,
      ).run(result.frames, persons, new Date().toISOString(), job.id);
      logger.info(`IA ${job.camera_id}: analyse terminée, ${persons} personne(s)`);
    } catch (error) {
      db.prepare(
        `UPDATE video_ai_jobs SET status = 'echec', error = ?, finished_at = ? WHERE id = ?`,
      ).run(error.message, new Date().toISOString(), job.id);
      logger.error(`Analyse IA ${job.camera_id}: ${error.message}`);
    }
  };

  // Une analyse interrompue par un redémarrage reprend au démarrage : son
  // travail est court et ses détections sont réécrites par la clé naturelle.
  // Une tâche qui échoue vraiment repasse en `echec` et n'est pas relancée.
  const resumeInterrupted = () => {
    const rows = db.prepare(`SELECT * FROM video_ai_jobs WHERE status = 'en_cours'`).all();
    for (const row of rows) {
      db.prepare(`UPDATE video_ai_jobs SET frames = 0, error = NULL WHERE id = ?`).run(row.id);
      logger.info(`♻️ IA ${row.camera_id}: reprise de l'analyse interrompue (${row.id})`);
      runAnalysis({ ...row, frames: 0 });
    }
  };
  resumeInterrupted();

  // Analyse d'une fenêtre d'enregistrement : personnes + suivi.
  app.post('/api/video/cameras/:id/analyze', authenticateToken, requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const start = String(req.body?.start || '');
    const duration = Math.min(Math.max(Number(req.body?.duration) || 120, 5), 1800);
    if (isNaN(id) || !start || Number.isNaN(new Date(start).getTime())) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    const running = db
      .prepare(`SELECT * FROM video_ai_jobs WHERE camera_id = ? AND status = 'en_cours'`)
      .get(id);
    if (running) {
      return res.status(409).json({
        success: false,
        error: 'Analyse déjà en cours pour cette caméra',
        job: jobView(running),
      });
    }
    try {
      const found = await findArchiveFile(id, start);
      if (!found) {
        return res
          .status(404)
          .json({ success: false, error: 'Aucun segment archivé pour cet instant' });
      }
      const job = {
        id: `${id}-${Date.now()}`,
        camera_id: id,
        start,
        duration,
        start_sec: Math.max(0, (new Date(start).getTime() - found.start) / 1000),
        file_path: found.path,
        started_at: new Date().toISOString(),
      };
      db.prepare(
        `INSERT INTO video_ai_jobs
        (id, camera_id, start, duration, start_sec, file_path, started_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        job.id,
        job.camera_id,
        job.start,
        job.duration,
        job.start_sec,
        job.file_path,
        job.started_at,
      );
      runAnalysis(job);
      res.status(202).json({ success: true, job: jobView(jobById(job.id)) });
    } catch (error) {
      logger.error('POST /api/video/cameras/:id/analyze:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // État d'une analyse : le web interroge cette route jusqu'à la fin.
  app.get('/api/video/cameras/:id/analyze/:jobId', authenticateToken, requireAdmin, (req, res) => {
    const job = jobById(req.params.jobId);
    if (!job || job.camera_id !== parseInt(req.params.id, 10)) {
      return res.status(404).json({ success: false, error: 'Analyse inconnue' });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, job: jobView(job) });
  });

  // Détections enregistrées pour une caméra et une date (heure locale).
  app.get('/api/video/cameras/:id/detections', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const date = String(req.query.date || '');
    if (isNaN(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, error: 'Paramètres invalides' });
    }
    try {
      const rows = db
        .prepare(
          `SELECT id, camera_id, label, track_id, detected_at, score, bbox, thumbnail
           FROM video_detections
           WHERE camera_id = ?
             AND substr(datetime(detected_at, 'localtime'), 1, 10) = ?
           ORDER BY detected_at`,
        )
        .all(id, date);
      // Pas de cache : une analyse ajoute des lignes a chaque passage.
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        cameraId: id,
        date,
        detections: rows.map((row) => ({ ...row, bbox: JSON.parse(row.bbox) })),
      });
    } catch (error) {
      logger.error('GET /api/video/cameras/:id/detections:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/cameras/:id/zones — zones de détection
  app.get('/api/video/cameras/:id/zones', authenticateToken, requireAdmin, (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
    try {
      if (!db.prepare('SELECT id FROM cameras WHERE id = ?').get(id)) {
        return res.status(404).json({ success: false, error: 'Caméra introuvable' });
      }
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, zones: zonesOfCamera(id) });
    } catch (error) {
      logger.error('GET /api/video/cameras/:id/zones:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/video/cameras/:id/zones — remplace la liste des zones
  app.put(
    '/api/video/cameras/:id/zones',
    authenticateToken,
    requireAdmin,
    validate(zonesUpdateSchema),
    (req, res) => {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      try {
        if (!db.prepare('SELECT id FROM cameras WHERE id = ?').get(id)) {
          return res.status(404).json({ success: false, error: 'Caméra introuvable' });
        }
        const zones = req.body.zones;
        db.transaction(() => {
          db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(id);
          const insert = db.prepare(
            `INSERT INTO video_zones (camera_id, name, x, y, w, h, enabled)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          );
          for (const zone of zones) {
            insert.run(
              id,
              zone.name || null,
              zone.x,
              zone.y,
              zone.w,
              zone.h,
              zone.enabled === false || zone.enabled === 0 ? 0 : 1,
            );
          }
        })();
        res.json({ success: true, zones: zonesOfCamera(id) });
      } catch (error) {
        logger.error('PUT /api/video/cameras/:id/zones:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // Vignette d'une détection.
  app.get('/api/video/detections/:id/thumbnail', authenticateToken, requireAdmin, (req, res) => {
    const row = detectionById(req);
    if (!row || !row.thumbnail) {
      return res.status(404).json({ success: false, error: 'Vignette absente' });
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(join(DETECTIONS_DIR, row.thumbnail));
  });

  // Zoom : recadrage autour de la personne, agrandi sans perte visible.
  app.get('/api/video/detections/:id/zoom', authenticateToken, requireAdmin, async (req, res) => {
    const row = detectionById(req);
    if (!row) return res.status(404).json({ success: false, error: 'Détection inconnue' });
    const scale = Math.min(Math.max(Number(req.query.scale) || 3, 1), 6);
    try {
      const found = await findArchiveFile(row.camera_id, row.segment_start || row.detected_at);
      if (!found) return res.status(404).json({ success: false, error: 'Segment absent' });
      const offset = (new Date(row.detected_at).getTime() - found.start) / 1000;
      const image = await cropImage(found.path, offset, JSON.parse(row.bbox), scale);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(image);
    } catch (error) {
      logger.error('GET /api/video/detections/:id/zoom:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Export d'une séquence autour de la détection (fichier MP4).
  app.get('/api/video/detections/:id/clip', authenticateToken, requireAdmin, async (req, res) => {
    const row = detectionById(req);
    if (!row) return res.status(404).json({ success: false, error: 'Détection inconnue' });
    const seconds = Math.min(Math.max(Number(req.query.seconds) || 10, 2), 120);
    try {
      const found = await findArchiveFile(row.camera_id, row.segment_start || row.detected_at);
      if (!found) return res.status(404).json({ success: false, error: 'Segment absent' });
      const offset = Math.max(0, (new Date(row.detected_at).getTime() - found.start) / 1000 - 2);
      const clip = await exportClip(found.path, offset, seconds);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="detection-${row.id}.mp4"`);
      res.setHeader('Content-Length', String(clip.length));
      res.send(clip);
    } catch (error) {
      logger.error('GET /api/video/detections/:id/clip:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Détection sur une image fournie : sert aux autres modules d'eM@g.
  app.post('/api/video/ai/detect', authenticateToken, requireAdmin, async (req, res) => {
    const image = String(req.body?.image || '');
    const match = image.match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ success: false, error: 'Image base64 attendue' });
    }
    try {
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 8 * 1024 * 1024) {
        return res.status(413).json({ success: false, error: 'Image trop lourde (8 Mo max)' });
      }
      const detections = await detectImage(buffer, match[1]);
      res.json({
        success: true,
        detections: detections.map((item) => ({
          label: 'person',
          score: Number(item.score.toFixed(3)),
          bbox: item.bbox.map((value) => Math.round(value)),
        })),
      });
    } catch (error) {
      logger.error('POST /api/video/ai/detect:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });
}
