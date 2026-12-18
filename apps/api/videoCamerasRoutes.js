// ═══════════════════════════════════════════════════════════════
// Module Vidéo — Routes caméras (/api/video/cameras) et
// surveillance (/api/video/surveillance). Extraites de videoRoutes.js.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { cameraCreateSchema, cameraPasswordSchema, cameraUpdateSchema } from './schemas/video.js';
import { removeDetectionFiles } from './videoAiService.js';
import { ensureArchivePath, removeArchiveFiles, removeArchivePath } from './videoArchiveService.js';
import { liveWatcherEnabled, liveWatchMax } from './videoLiveEvents.js';
import { refreshCameraWatch } from './videoLiveWatcher.js';
import { readAlertWindows } from './videoPlateAlertWindows.js';
import { readNextPlatePurgeAt, readPlateRetentionDays } from './videoPlateRetention.js';
import { readUnknownRules } from './videoPlateUnknownRules.js';
import {
  buildRtspUrl,
  decryptPassword,
  encryptPassword,
  extractDahuaChannel,
  extractPasswordFromRtspUrl,
  registerStreamInProxy,
  removeStreamFromProxy,
} from './videoProxyService.js';
import {
  launchOrphanPathPurgeOnce,
  resolveCameraUpdate,
  toClientCamera,
} from './videoRouteHelpers.js';
import { surveillanceFlags, surveillancePatch } from './videoSurveillance.js';

export function setupVideoCamerasRoutes(app, authenticateToken, requireAdmin) {
  // ════════════════════════════════════════
  // CAMERAS CRUD
  // ════════════════════════════════════════

  // GET /api/video/cameras — Liste toutes les caméras
  app.get('/api/video/cameras', authenticateToken, requireAdmin, (_req, res) => {
    launchOrphanPathPurgeOnce();
    try {
      const cameras = db
        .prepare(
          `
        SELECT id, name, brand, model, ip, rtsp_url, rtsp_port, http_port,
               username, password_encrypted, ptz_supported, location, affaire_id,
               zone, enabled, stream_profile, channel, status, sort_order, notes,
               plan_floor, plan_x, plan_y, plan_angle,
               last_seen, created_at, updated_at
        FROM cameras ORDER BY sort_order, name
      `,
        )
        .all();
      // `toClientCamera` retire le secret et l'URL complète, mais conserve
      // l'identifiant et les drapeaux nécessaires à la fiche de configuration.
      const result = cameras.map((c) => ({
        ...toClientCamera(c),
        supports_playback: !!extractDahuaChannel(c),
      }));
      res.json(result);
    } catch (error) {
      logger.error('GET /api/video/cameras:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/cameras/:id — fiche de configuration (admin uniquement)
  app.get('/api/video/cameras/:id', authenticateToken, requireAdmin, (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      const camera = db
        .prepare(
          `
        SELECT id, name, brand, model, ip, rtsp_url, rtsp_port, http_port,
               username, password_encrypted, ptz_supported, location, affaire_id,
               zone, enabled, stream_profile, snapshot_path, channel, status,
               sort_order, notes, plan_floor, plan_x, plan_y, plan_angle,
               last_seen, created_at, updated_at
        FROM cameras WHERE id = ?
      `,
        )
        .get(id);
      if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });
      res.json(toClientCamera(camera));
    } catch (error) {
      logger.error('GET /api/video/cameras/:id:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/cameras — Créer une caméra
  app.post(
    '/api/video/cameras',
    authenticateToken,
    requireAdmin,
    validate(cameraCreateSchema),
    (req, res) => {
      try {
        const {
          name,
          brand,
          model,
          ip,
          rtsp_url,
          rtsp_port,
          http_port,
          username,
          password,
          ptz_supported,
          location,
          affaire_id,
          zone,
          enabled,
          stream_profile,
          snapshot_path,
          notes,
          channel,
          plan_floor,
          plan_x,
          plan_y,
          plan_angle,
        } = req.body;

        if (!name || !ip)
          return res.status(400).json({ success: false, error: 'name et ip sont requis' });

        // Validation IP basique
        if (!/^[\d.]+$/.test(ip) && !/^[a-zA-Z0-9.-]+$/.test(ip)) {
          return res.status(400).json({ success: false, error: 'Adresse IP invalide' });
        }

        const passwordEncrypted = password ? encryptPassword(password) : null;
        // Interrupteurs envoyes a la creation ; sans valeur, tout reste actif.
        const flags = surveillancePatch(req.body);

        const result = db
          .prepare(
            `
        INSERT INTO cameras (name, brand, model, ip, rtsp_url, rtsp_port, http_port,
          username, password_encrypted, ptz_supported, location, affaire_id, zone,
          enabled, stream_profile, snapshot_path, notes, channel,
          plan_floor, plan_x, plan_y, plan_angle,
          record_enabled, person_detect_enabled, plate_detect_enabled, alert_notify_enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?)
      `,
          )
          .run(
            name,
            brand || 'generic',
            model || null,
            ip,
            rtsp_url || null,
            rtsp_port || 554,
            http_port || 80,
            username || 'admin',
            passwordEncrypted,
            ptz_supported ? 1 : 0,
            location || null,
            affaire_id || null,
            zone || null,
            enabled !== false ? 1 : 0,
            stream_profile || 'main',
            snapshot_path || null,
            notes || null,
            channel || 1,
            plan_floor || 'RDC',
            plan_x ?? null,
            plan_y ?? null,
            plan_angle ?? 0,
            flags.record_enabled ?? 1,
            flags.person_detect_enabled ?? 1,
            flags.plate_detect_enabled ?? 1,
            flags.alert_notify_enabled ?? 1,
          );

        const camera = db.prepare('SELECT * FROM cameras WHERE id = ?').get(result.lastInsertRowid);
        // Enregistrer dans le proxy si activée
        if (camera.enabled) {
          const pwd = password || '';
          const rtsp = buildRtspUrl(camera, pwd);
          registerStreamInProxy(camera.id, rtsp).catch(() => {});
        }

        logger.info(`📹 Caméra créée: ${name} (${ip})`);
        res.status(201).json(toClientCamera(camera));
      } catch (error) {
        logger.error('POST /api/video/cameras:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // POST /api/video/cameras/password — Mot de passe commun à toutes les caméras
  // Le compte du NVR est le même pour toutes les caméras. Sans ce mot de passe,
  // le NVR refuse les accès HTTP (captures, PTZ, relecture) et le compte finit
  // par se verrouiller.
  app.post(
    '/api/video/cameras/password',
    authenticateToken,
    requireAdmin,
    validate(cameraPasswordSchema),
    (req, res) => {
      try {
        const { password } = req.body;
        const passwordEncrypted = encryptPassword(password);
        const result = db
          .prepare(`UPDATE cameras SET password_encrypted = ?, updated_at = datetime('now')`)
          .run(passwordEncrypted);

        // Les flux RTSP portent le mot de passe : on les réenregistre.
        const cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
        for (const camera of cameras) {
          try {
            const rtsp = buildRtspUrl(camera, password);
            registerStreamInProxy(camera.id, rtsp).catch(() => {});
          } catch (e) {
            logger.warn(`Mot de passe commun: flux ${camera.name} non mis à jour (${e.message})`);
          }
        }

        logger.info(`📹 Mot de passe commun appliqué à ${result.changes} caméra(s)`);
        res.json({ success: true, updated: result.changes });
      } catch (error) {
        logger.error('POST /api/video/cameras/password:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // ════════════════════════════════════════
  // SURVEILLANCE — réglages par caméra
  // ════════════════════════════════════════
  // Un seul appel donne tout ce que l'écran de réglages affiche : les caméras
  // avec leurs quatre interrupteurs, puis les règles d'alerte en cours.

  // GET /api/video/surveillance
  app.get('/api/video/surveillance', authenticateToken, requireAdmin, (_req, res) => {
    try {
      const cameras = db
        .prepare('SELECT * FROM cameras ORDER BY sort_order, id')
        .all()
        .map((camera) => ({
          id: camera.id,
          name: camera.name,
          enabled: Boolean(camera.enabled),
          status: camera.status,
          ...surveillanceFlags(camera),
        }));
      res.json({
        success: true,
        cameras,
        watcher: { enabled: liveWatcherEnabled(), limit: liveWatchMax() },
        alerts: {
          plateRetentionDays: readPlateRetentionDays(db),
          nextPurgeAt: readNextPlatePurgeAt(),
          unknownRules: readUnknownRules(db),
          watchWindows: readAlertWindows(db, 'watch'),
          unknownWindows: readAlertWindows(db, 'unknown'),
        },
      });
    } catch (error) {
      logger.error('GET /api/video/surveillance:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // PUT /api/video/cameras/:id/surveillance — un ou plusieurs interrupteurs.
  // Applique tout de suite : l'archive et la surveillance suivent sans
  // redemarrer le serveur.
  app.put(
    '/api/video/cameras/:id/surveillance',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    async (req, res) => {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

      const patch = surveillancePatch(req.body);
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ success: false, error: 'Aucun réglage reconnu' });
      }
      try {
        const columns = Object.keys(patch);
        db.prepare(
          `UPDATE cameras SET ${columns.map((column) => `${column} = ?`).join(', ')},
           updated_at = datetime('now') WHERE id = ?`,
        ).run(...columns.map((column) => patch[column]), id);

        const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);

        // Enregistrement : le chemin MediaMTX suit le réglage tout de suite.
        if (patch.record_enabled !== undefined) {
          try {
            const pwd =
              decryptPassword(updated.password_encrypted) ||
              extractPasswordFromRtspUrl(updated) ||
              '';
            const subUrl = buildRtspUrl({ ...updated, stream_profile: 'sub' }, pwd);
            await ensureArchivePath(updated, subUrl);
          } catch (error) {
            logger.warn(`Surveillance ${updated.name}: archive non mise à jour (${error.message})`);
          }
        }

        // Détections : la liste analysée est recalculée, sans redémarrage.
        if (patch.person_detect_enabled !== undefined || patch.plate_detect_enabled !== undefined) {
          const ids = refreshCameraWatch(updated.id);
          logger.info(
            `Surveillance ${updated.name}: caméras analysées ${ids.map((camera) => camera.id).join(',') || 'aucune'}`,
          );
        }

        logger.info(`🎛️ Surveillance caméra ${updated.name} (id=${id}) mise à jour`);
        res.json({ success: true, camera: toClientCamera(updated) });
      } catch (error) {
        logger.error('PUT /api/video/cameras/:id/surveillance:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // PUT /api/video/cameras/:id — Modifier une caméra
  app.put(
    '/api/video/cameras/:id',
    authenticateToken,
    requireAdmin,
    validate(cameraUpdateSchema),
    (req, res) => {
      try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });

        const existing = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
        if (!existing) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

        const {
          name,
          brand,
          model,
          ip,
          rtsp_url,
          rtsp_port,
          http_port,
          username,
          password,
          ptz_supported,
          location,
          affaire_id,
          zone,
          enabled,
          stream_profile,
          snapshot_path,
          notes,
          sort_order,
          channel,
          plan_floor,
          plan_x,
          plan_y,
          plan_angle,
        } = req.body;

        // Chiffrer le nouveau mot de passe seulement s'il est fourni.
        // Une chaîne vide signifie « conserver le secret existant ».
        let passwordEncrypted = existing.password_encrypted;
        if (password !== undefined && password !== null && password !== '') {
          passwordEncrypted = encryptPassword(password);
        }

        const resolved = resolveCameraUpdate(existing, { rtsp_url, username });
        const flags = surveillancePatch(req.body);

        db.prepare(
          `
        UPDATE cameras SET
          name = ?, brand = ?, model = ?, ip = ?, rtsp_url = ?, rtsp_port = ?,
          http_port = ?, username = ?, password_encrypted = ?, ptz_supported = ?,
          location = ?, affaire_id = ?, zone = ?, enabled = ?, stream_profile = ?,
          snapshot_path = ?, notes = ?, sort_order = ?, channel = ?,
          plan_floor = ?, plan_x = ?, plan_y = ?, plan_angle = ?,
          record_enabled = ?, person_detect_enabled = ?, plate_detect_enabled = ?,
          alert_notify_enabled = ?, updated_at = datetime('now')
        WHERE id = ?
      `,
        ).run(
          name ?? existing.name,
          brand ?? existing.brand,
          model ?? existing.model,
          ip ?? existing.ip,
          resolved.rtsp_url,
          rtsp_port ?? existing.rtsp_port,
          http_port ?? existing.http_port,
          resolved.username,
          passwordEncrypted,
          ptz_supported !== undefined ? (ptz_supported ? 1 : 0) : existing.ptz_supported,
          location ?? existing.location,
          affaire_id ?? existing.affaire_id,
          zone ?? existing.zone,
          enabled !== undefined ? (enabled ? 1 : 0) : existing.enabled,
          stream_profile ?? existing.stream_profile,
          snapshot_path ?? existing.snapshot_path,
          notes ?? existing.notes,
          sort_order ?? existing.sort_order,
          channel ?? existing.channel ?? 1,
          plan_floor ?? existing.plan_floor ?? 'RDC',
          plan_x ?? existing.plan_x ?? null,
          plan_y ?? existing.plan_y ?? null,
          plan_angle ?? existing.plan_angle ?? 0,
          flags.record_enabled ?? existing.record_enabled ?? 1,
          flags.person_detect_enabled ?? existing.person_detect_enabled ?? 1,
          flags.plate_detect_enabled ?? existing.plate_detect_enabled ?? 1,
          flags.alert_notify_enabled ?? existing.alert_notify_enabled ?? 1,
          id,
        );

        // Re-enregistrer dans le proxy
        const updated = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
        if (updated.enabled) {
          const pwd =
            password ||
            decryptPassword(passwordEncrypted) ||
            extractPasswordFromRtspUrl(updated) ||
            '';
          const rtsp = buildRtspUrl(updated, pwd);
          registerStreamInProxy(id, rtsp).catch(() => {});
        }

        // Cette route écrit aussi les quatre interrupteurs : la surveillance
        // suit le changement, sans redémarrage du serveur.
        if (Object.keys(flags).length > 0) {
          refreshCameraWatch(id);
        }

        logger.info(`📹 Caméra modifiée: ${updated.name} (id=${id})`);
        res.json(toClientCamera(updated));
      } catch (error) {
        logger.error('PUT /api/video/cameras/:id:', error);
        res.status(500).json({ success: false, error: 'Erreur serveur' });
      }
    },
  );

  // DELETE /api/video/cameras/:id
  app.delete('/api/video/cameras/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });

      const camera = db.prepare('SELECT name FROM cameras WHERE id = ?').get(id);
      if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

      // Zones et détections dépendent de la caméra : sans ces lignes elles
      // resteraient en base, orphelines et jamais relues.
      db.transaction(() => {
        db.prepare('DELETE FROM video_zones WHERE camera_id = ?').run(id);
        db.prepare('DELETE FROM video_detections WHERE camera_id = ?').run(id);
        db.prepare('DELETE FROM cameras WHERE id = ?').run(id);
      })();

      // Nettoyer le proxy : sinon le path `cam-<id>` continue de vivre dans MediaMTX.
      const proxyCleanup = await removeStreamFromProxy(id);

      // Le chemin d'enregistrement `cam-<id>-sub` vit à part du flux direct :
      // `removeStreamFromProxy` ne le retire pas. Sans ce retrait, MediaMTX
      // recrée le dossier qu'on supprime juste après.
      const archivePath = await removeArchivePath(id);

      // Les fichiers restent sur le disque sinon : vignettes des détections et
      // segments archivés. On les retire après les paths, pour que MediaMTX ne
      // les récrée pas.
      const [thumbnails, archive] = await Promise.all([
        removeDetectionFiles(id),
        removeArchiveFiles(id),
      ]);

      logger.info(
        `📹 Caméra supprimée: ${camera.name} (id=${id}) — ${thumbnails.removed} vignette(s) retirée(s), archive ${archive.removed ? 'retirée' : 'conservée'}`,
      );
      res.json({
        success: true,
        proxyCleanup,
        files: {
          thumbnails: thumbnails.removed,
          archive: archive.removed,
          // Dossier commun à DEV et PROD : gardé, jamais effacé.
          archiveKept: archive.kept,
          archivePath: archivePath.removed,
        },
      });
    } catch (error) {
      logger.error('DELETE /api/video/cameras/:id:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });
}
