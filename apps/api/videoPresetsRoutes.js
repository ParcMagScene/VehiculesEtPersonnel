// ═══════════════════════════════════════════════════════════════
// Module Surveillance Vidéo — Routes Presets multi-caméras
// Extrait de videoRoutes.js
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { validate } from './schemas/imports.js';
import { presetCreateSchema, presetUpdateSchema } from './schemas/video.js';

export function setupVideoPresetRoutes(app, authenticateToken, requireAdmin) {
  // GET /api/video/presets — Presets partagés + perso de l'utilisateur
  // [AUDIT FIX V2] Filtrer par is_shared OU user_id
  app.get('/api/video/presets', authenticateToken, requireAdmin, (req, res) => {
    try {
      const presets = db
        .prepare(
          `
        SELECT id, name, camera_ids, size, user_id, is_shared, created_at, updated_at
        FROM camera_presets
        WHERE is_shared = 1 OR user_id = ?
        ORDER BY name
      `,
        )
        .all(req.user.id);
      res.json(presets.map((p) => ({ ...p, camera_ids: JSON.parse(p.camera_ids || '[]') })));
    } catch (error) {
      logger.error('GET /api/video/presets:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/presets — Créer un preset
  app.post(
    '/api/video/presets',
    authenticateToken,
    requireAdmin,
    validate(presetCreateSchema),
    (req, res) => {
      try {
        const { name, camera_ids } = req.body;
        if (!name?.trim()) return res.status(400).json({ success: false, error: 'Nom requis' });
        if (!Array.isArray(camera_ids) || camera_ids.length < 2 || camera_ids.length > 8) {
          return res.status(400).json({ success: false, error: 'Sélectionnez 2 à 8 caméras' });
        }
        const size = Number(req.body.size) || Math.max(2, Math.min(8, camera_ids.length));
        if (size < 2 || size > 8) {
          return res
            .status(400)
            .json({ success: false, error: 'La taille doit être comprise entre 2 et 8' });
        }
        if (camera_ids.length > size) {
          return res
            .status(400)
            .json({ success: false, error: 'Le nombre de caméras dépasse la taille du preset' });
        }
        const result = db
          .prepare(
            `
        INSERT INTO camera_presets (name, camera_ids, size, user_id, is_shared)
        VALUES (?, ?, ?, ?, 1)
      `,
          )
          .run(name.trim(), JSON.stringify(camera_ids), size, req.user.id);
        const preset = db
          .prepare('SELECT * FROM camera_presets WHERE id = ?')
          .get(result.lastInsertRowid);
        res.status(201).json({ ...preset, camera_ids: JSON.parse(preset.camera_ids) });
      } catch (error) {
        logger.error('POST /api/video/presets:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/video/presets/:id — Modifier un preset
  // Route réservée aux administrateurs (comme l'écran vidéo)
  app.put(
    '/api/video/presets/:id',
    authenticateToken,
    requireAdmin,
    validate(presetUpdateSchema),
    (req, res) => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
        const existing = db.prepare('SELECT * FROM camera_presets WHERE id = ?').get(id);
        if (!existing) return res.status(404).json({ success: false, error: 'Preset introuvable' });
        const { name, camera_ids } = req.body;
        if (
          camera_ids &&
          (!Array.isArray(camera_ids) || camera_ids.length < 2 || camera_ids.length > 8)
        ) {
          return res.status(400).json({ success: false, error: 'Sélectionnez 2 à 8 caméras' });
        }
        const nextCameraIds = camera_ids || JSON.parse(existing.camera_ids || '[]');
        const size =
          Number(req.body.size) ||
          Number(existing.size) ||
          Math.max(2, Math.min(8, nextCameraIds.length));
        if (size < 2 || size > 8) {
          return res
            .status(400)
            .json({ success: false, error: 'La taille doit être comprise entre 2 et 8' });
        }
        if (nextCameraIds.length > size) {
          return res
            .status(400)
            .json({ success: false, error: 'Le nombre de caméras dépasse la taille du preset' });
        }
        db.prepare(
          `
        UPDATE camera_presets SET name = ?, camera_ids = ?, size = ?, updated_at = datetime('now') WHERE id = ?
      `,
        ).run(
          name?.trim() || existing.name,
          camera_ids ? JSON.stringify(camera_ids) : existing.camera_ids,
          size,
          id,
        );
        const updated = db.prepare('SELECT * FROM camera_presets WHERE id = ?').get(id);
        res.json({ ...updated, camera_ids: JSON.parse(updated.camera_ids) });
      } catch (error) {
        logger.error('PUT /api/video/presets/:id:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/video/presets/:id — Supprimer un preset
  // Route réservée aux administrateurs (comme l'écran vidéo)
  app.delete('/api/video/presets/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      const existing = db.prepare('SELECT * FROM camera_presets WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ success: false, error: 'Preset introuvable' });
      db.prepare('DELETE FROM camera_presets WHERE id = ?').run(id);
      res.json({ success: true });
    } catch (error) {
      logger.error('DELETE /api/video/presets/:id:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
