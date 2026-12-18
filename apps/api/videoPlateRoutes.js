// ═══════════════════════════════════════════════════════════════
// Module Surveillance Vidéo — Routes Plaques lues
// Extrait de videoRoutes.js
// ═══════════════════════════════════════════════════════════════

import { basename, join } from 'node:path';

import db from './database.js';
import logger from './logger.js';
import { requireNotReadOnly } from './middleware/authorize.js';
import { validate } from './schemas/imports.js';
import { plateCreateSchema } from './schemas/video.js';
import { captureLiveFrame } from './videoAiService.js';
import { LIVE_CLIP_DIR } from './videoLiveWatcher.js';
import { countBlockedPlateAlerts } from './videoPlateAlertBlocks.js';
import {
  ALERT_WINDOW_KINDS,
  defaultAlertWindows,
  readAlertWindows,
  saveAlertWindows,
} from './videoPlateAlertWindows.js';
import {
  ackAllPlateAlerts,
  ackPlateAlert,
  attachVehicle,
  cleanLabel,
  countPlateAlerts,
  getPlateMark,
  listPlateAlerts,
  parkIndex,
  setPlateMark,
} from './videoPlateMarks.js';
import { modelsInstalled } from './videoPlateModels.js';
import { readPlates } from './videoPlateReader.js';
import {
  previewPlatePurge,
  purgePlateData,
  readNextPlatePurgeAt,
  readPlateRetentionDays,
  savePlateRetentionDays,
} from './videoPlateRetention.js';
import { formatPlate, normalizePlate, recordPlate } from './videoPlates.js';
import { readUnknownRules, saveUnknownRules } from './videoPlateUnknownRules.js';
import { ensureMainStreamPath, proxyRtspUrl, streamNameFor } from './videoProxyService.js';
import { cameraNotifies } from './videoSurveillance.js';

export function setupVideoPlateRoutes(app, authenticateToken, requireAdmin, { checkStreamRate }) {
  // ── Plaques lues (étape 4 du plan) ──
  // Aucun modèle n'est installé : une lecture arrive par POST, à la main ou
  // plus tard par le modèle. La route range, fusionne et relit.

  // GET /api/video/plates — lectures de plaques, les plus récentes d'abord
  app.get('/api/video/plates', authenticateToken, requireAdmin, (req, res) => {
    try {
      const date = String(req.query.date || '').trim();
      const cameraId = Number.parseInt(req.query.cameraId, 10);
      const cameraFilter = Number.isInteger(cameraId) ? cameraId : null;
      const plate = normalizePlate(req.query.plate);
      const plateFilter = plate ? `%${plate}%` : null;
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 200);
      const rows = db
        .prepare(
          `SELECT p.id, p.camera_id, p.plate, p.score, p.image, p.vehicle_id,
                  p.detected_at, p.seen_at, p.hits, p.source, c.name AS camera_name,
                  m.plate AS mark_plate, m.label, m.user_id, m.alert, m.alert_at,
                  u.name AS user_name
           FROM video_plates p
           LEFT JOIN cameras c ON c.id = p.camera_id
           LEFT JOIN video_plate_marks m ON m.plate = p.plate
           LEFT JOIN users u ON u.id = m.user_id
           WHERE (? = '' OR date(p.detected_at, 'localtime') = ?)
             AND (? IS NULL OR p.camera_id = ?)
             AND (? IS NULL OR p.plate LIKE ?)
           ORDER BY p.detected_at DESC
           LIMIT ?`,
        )
        .all(date, date, cameraFilter, cameraFilter, plateFilter, plateFilter, limit);
      // Le parc est lu une fois : l'immatriculation est comparée sans tiret.
      const park = parkIndex(db);
      res.json({
        success: true,
        plates: rows.map((row) => ({
          id: row.id,
          cameraId: row.camera_id,
          cameraName: row.camera_name,
          plate: formatPlate(row.plate),
          plateRaw: row.plate,
          score: row.score,
          image: row.image,
          vehicleId: row.vehicle_id,
          detectedAt: row.detected_at,
          seenAt: row.seen_at,
          hits: row.hits,
          source: row.source,
          // Véhicule du parc reconnu, ou null.
          vehicle: park.get(row.plate) || null,
          // Fiche de la plaque : texte, utilisateur, alerte de suivi.
          mark: row.mark_plate
            ? {
                label: row.label || null,
                userId: row.user_id ?? null,
                userName: row.user_name || null,
                alert: Boolean(row.alert),
                alertAt: row.alert_at || null,
              }
            : null,
        })),
      });
    } catch (error) {
      logger.error('GET /api/video/plates:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // POST /api/video/cameras/:id/scan-plates — lit les plaques de l'image 1080p
  // Le détecteur trouve les plaques, le lecteur lit les caractères, la forme
  // est contrôlée, puis chaque plaque passe par `recordPlate` (même règle de
  // fusion que POST /api/video/plates).
  app.post(
    '/api/video/cameras/:id/scan-plates',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    async (req, res) => {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ success: false, error: 'ID invalide' });
      if (!checkStreamRate(req.user.id)) {
        return res.status(429).json({ success: false, error: 'Trop de requêtes' });
      }
      if (!modelsInstalled()) {
        return res
          .status(503)
          .json({ success: false, error: 'Modèles de plaques absents (npm run ai:plates)' });
      }
      const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(id);
      if (!camera) return res.status(404).json({ success: false, error: 'Caméra introuvable' });

      try {
        await ensureMainStreamPath(camera);
        const image = await captureLiveFrame(proxyRtspUrl(streamNameFor(id, 'cam')));
        const reads = await readPlates(image);
        const saved = reads.map((read) => {
          const result = recordPlate(db, {
            cameraId: id,
            plate: read.text,
            score: read.score,
            source: 'live',
            notify: cameraNotifies(camera),
          });
          return {
            id: result.id,
            created: result.created,
            plate: result.plate,
            score: read.score,
            detectionScore: read.detectionScore,
            box: read.box,
          };
        });
        logger.info(`Plaques caméra ${id}: ${saved.length} plaque(s) lue(s) sur l'image 1080p`);
        res.json({ success: true, count: saved.length, plates: saved });
      } catch (error) {
        logger.warn(`POST /api/video/cameras/${id}/scan-plates: ${error.message}`);
        res.status(502).json({ success: false, error: 'Lecture des plaques impossible' });
      }
    },
  );

  // POST /api/video/plates — range une lecture, ou la fusionne si elle est proche
  app.post(
    '/api/video/plates',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    validate(plateCreateSchema),
    (req, res) => {
      const body = req.body || {};
      const cameraId = Number.parseInt(body.camera_id, 10);
      const camera = db.prepare('SELECT * FROM cameras WHERE id = ? AND enabled = 1').get(cameraId);
      if (!camera) {
        return res.status(404).json({ success: false, error: 'Caméra introuvable' });
      }
      try {
        const result = recordPlate(db, {
          cameraId,
          plate: body.plate,
          score: body.score,
          image: body.image,
          vehicleId: body.vehicle_id,
          detectedAt: body.detected_at,
          source: body.source,
          notify: cameraNotifies(camera),
        });
        res
          .status(result.created ? 201 : 200)
          .json({ success: true, ...result, cameraId, cameraName: camera.name });
      } catch (error) {
        logger.warn(`POST /api/video/plates: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // Retrouve une lecture par son numéro : `null` si le numéro est faux.
  const plateReading = (rawId) => {
    const id = Number.parseInt(rawId, 10);
    if (!Number.isInteger(id) || id <= 0) return null;
    return db.prepare('SELECT id, plate, image FROM video_plates WHERE id = ?').get(id) || null;
  };

  // GET /api/video/plates/:id/image — image fixe de la lecture, en JPEG
  app.get('/api/video/plates/:id/image', authenticateToken, requireAdmin, (req, res) => {
    const reading = plateReading(req.params.id);
    if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
    const name = reading.image ? basename(String(reading.image)) : '';
    if (!name || name.startsWith('.')) {
      return res.status(404).json({ success: false, error: 'Image absente' });
    }
    res.sendFile(join(LIVE_CLIP_DIR, name), (error) => {
      if (!error || res.headersSent) return;
      logger.warn(`GET /api/video/plates/${reading.id}/image: ${error.message}`);
      res.status(404).json({ success: false, error: 'Image introuvable' });
    });
  });

  // POST /api/video/plates/:id/vehicle — enregistre le véhicule dans le parc
  // et l'attribue à un utilisateur (facultatif).
  app.post(
    '/api/video/plates/:id/vehicle',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const reading = plateReading(req.params.id);
      if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
      const body = req.body || {};
      try {
        const result = attachVehicle(db, reading.plate, {
          name: body.name,
          userId: body.userId ?? body.user_id,
          label: body.label,
          createdBy: req.user.id,
        });
        logger.info(`Plaque ${result.mark.plate}: véhicule ${result.vehicle.id} créé`);
        res.status(201).json({ success: true, ...result });
      } catch (error) {
        logger.warn(`POST /api/video/plates/${reading.id}/vehicle: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // POST /api/video/plates/:id/label — attribue une fiche à la plaque
  app.post(
    '/api/video/plates/:id/label',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const reading = plateReading(req.params.id);
      if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
      const body = req.body || {};
      const label = cleanLabel(body.label);
      if (!label) return res.status(400).json({ success: false, error: 'Fiche vide' });
      const mark = setPlateMark(db, reading.plate, {
        label,
        userId: body.userId ?? body.user_id,
      });
      logger.info(`Plaque ${mark.plate}: fiche « ${label} »`);
      res.json({ success: true, mark });
    },
  );

  // POST /api/video/plates/:id/alert — active ou arrête l'alerte de suivi
  app.post(
    '/api/video/plates/:id/alert',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const reading = plateReading(req.params.id);
      if (!reading) return res.status(404).json({ success: false, error: 'Lecture introuvable' });
      const active = req.body?.active !== false;
      const mark = setPlateMark(db, reading.plate, { alert: active });
      logger.info(`Plaque ${mark.plate}: suivi ${active ? 'activé' : 'arrêté'}`);
      res.json({ success: true, mark });
    },
  );

  /** Genre de plages demandé : `?kind=watch` ou `?kind=unknown`. */
  const windowKind = (req, res) => {
    const raw = String(req.query.kind ?? req.body?.kind ?? 'watch').trim();
    const kind = raw || 'watch';
    if (!ALERT_WINDOW_KINDS.includes(kind)) {
      res.status(400).json({ success: false, error: 'Genre de plages inconnu' });
      return null;
    }
    return kind;
  };

  // GET /api/video/plate-alert-windows — plages horaires des alertes
  app.get('/api/video/plate-alert-windows', authenticateToken, requireAdmin, (req, res) => {
    const kind = windowKind(req, res);
    if (!kind) return;
    res.json({
      success: true,
      kind,
      windows: readAlertWindows(db, kind),
      defaults: defaultAlertWindows(kind),
    });
  });

  // PUT /api/video/plate-alert-windows — change les plages, sans redémarrage
  app.put(
    '/api/video/plate-alert-windows',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      const kind = windowKind(req, res);
      if (!kind) return;
      try {
        const windows = saveAlertWindows(db, req.body?.windows, kind);
        logger.info(
          `Alertes plaques (${kind}): plages ${windows.map((item) => `${item.start}-${item.end}`).join(', ') || 'toute la journée'}`,
        );
        res.json({ success: true, kind, windows });
      } catch (error) {
        logger.warn(`PUT /api/video/plate-alert-windows: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-retention — délai, prochaine purge et lignes à venir
  app.get('/api/video/plate-retention', authenticateToken, requireAdmin, (req, res) => {
    const days = readPlateRetentionDays(db);
    try {
      // Avec `?days=`, le décompte porte sur le délai essayé.
      const preview = previewPlatePurge(db, {
        days: req.query.days === undefined ? days : Number(req.query.days),
      });
      res.json({
        success: true,
        days,
        nextPurgeAt: readNextPlatePurgeAt(),
        pending: { readings: preview.readings, alerts: preview.alerts },
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // PUT /api/video/plate-retention — change le délai ; la purge attend `confirm`
  app.put(
    '/api/video/plate-retention',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      try {
        const jours = Number(req.body?.days);
        // Rien ne part sans un accord explicite : on compte d'abord.
        const { readings, alerts } = previewPlatePurge(db, { days: jours });
        const pending = { readings, alerts };
        if ((readings > 0 || alerts > 0) && req.body?.confirm !== true) {
          logger.info(
            `Plaques: purge en attente de confirmation (${pending.readings} lecture(s), ${pending.alerts} alerte(s))`,
          );
          return res.status(409).json({
            success: false,
            error: 'Confirmation requise avant la purge',
            pending,
          });
        }
        const days = savePlateRetentionDays(db, jours);
        const purged = purgePlateData(db, { days });
        res.json({ success: true, days, purged });
      } catch (error) {
        logger.warn(`PUT /api/video/plate-retention: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-unknown-rules — plafond et délai des inconnues
  app.get('/api/video/plate-unknown-rules', authenticateToken, requireAdmin, (_req, res) => {
    res.json({ success: true, rules: readUnknownRules(db) });
  });

  // PUT /api/video/plate-unknown-rules — change les deux réglages
  app.put(
    '/api/video/plate-unknown-rules',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      try {
        const rules = saveUnknownRules(db, req.body);
        logger.info(
          `Alertes plaques inconnues: plafond ${rules.maxPerHour}/h, délai ${rules.cooldownMinutes} min`,
        );
        res.json({ success: true, rules });
      } catch (error) {
        logger.warn(`PUT /api/video/plate-unknown-rules: ${error.message}`);
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-alerts — plaques suivies vues récemment
  app.get('/api/video/plate-alerts', authenticateToken, requireAdmin, (req, res) => {
    try {
      const unreadOnly = String(req.query.unread ?? '1') !== '0';
      const alerts = listPlateAlerts(db, { limit: req.query.limit, unreadOnly });
      res.json({
        success: true,
        unread: countPlateAlerts(db),
        // Plaques inconnues bloquées par le plafond pendant cette heure.
        blocked: countBlockedPlateAlerts(db),
        alerts,
      });
    } catch (error) {
      logger.error('GET /api/video/plate-alerts:', error);
      res.status(500).json({ success: false, error: 'Erreur serveur' });
    }
  });

  // GET /api/video/plate-alerts/:id/image — image fixe de l'alerte
  app.get('/api/video/plate-alerts/:id/image', authenticateToken, requireAdmin, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, error: 'ID invalide' });
    }
    const row = db.prepare('SELECT id, image FROM video_plate_alerts WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ success: false, error: 'Alerte introuvable' });
    const name = row.image ? basename(String(row.image)) : '';
    if (!name || name.startsWith('.')) {
      return res.status(404).json({ success: false, error: 'Image absente' });
    }
    res.sendFile(join(LIVE_CLIP_DIR, name), (error) => {
      if (!error || res.headersSent) return;
      res.status(404).json({ success: false, error: 'Image introuvable' });
    });
  });

  // POST /api/video/plate-alerts/ack-all — toutes les alertes sont vues
  app.post(
    '/api/video/plate-alerts/ack-all',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (_req, res) => {
      const changed = ackAllPlateAlerts(db);
      logger.info(`Alertes plaques: ${changed} marquée(s) comme vue(s)`);
      res.json({ success: true, changed, unread: countPlateAlerts(db) });
    },
  );

  // POST /api/video/plate-alerts/:id/ack — une alerte est vue
  app.post(
    '/api/video/plate-alerts/:id/ack',
    authenticateToken,
    requireAdmin,
    requireNotReadOnly,
    (req, res) => {
      try {
        const changed = ackPlateAlert(db, req.params.id);
        res.json({ success: true, changed, unread: countPlateAlerts(db) });
      } catch (error) {
        res.status(400).json({ success: false, error: error.message });
      }
    },
  );

  // GET /api/video/plate-marks/:plate — fiche connue d'une plaque
  app.get('/api/video/plate-marks/:plate', authenticateToken, requireAdmin, (req, res) => {
    res.json({ success: true, mark: getPlateMark(db, req.params.plate) });
  });
}
