// ═══════════════════════════════════════════════════════════════
// MODULE SURVEILLANCE VIDÉO — eM@g
// Montage des sous-modules + état réel des caméras et tâches planifiées.
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { ensureCameraPlanColumns, ensurePlatesTable } from './migrations/video-v1.js';
import { setupVideoAdminRoutes } from './videoAdminRoutes.js';
import { analyzeSegment } from './videoAiService.js';
import { setupVideoArchiveRoutes } from './videoArchiveRoutes.js';
import { setupVideoCamerasRoutes } from './videoCamerasRoutes.js';
import { setupVideoCaptureRoutes } from './videoCaptureRoutes.js';
import { setupVideoDetectionRoutes } from './videoDetectionRoutes.js';
import { setupVideoLiveRoutes } from './videoLiveRoutes.js';
import { startLiveWatcher } from './videoLiveWatcher.js';
import { ensurePlateAlertBlocksTable } from './videoPlateAlertBlocks.js';
import { ensurePlateAlertsTable, ensurePlateMarksTable } from './videoPlateMarks.js';
import {
  previewPlatePurge,
  purgePlateData,
  readPlateRetentionDays,
  setNextPlatePurgeAt,
} from './videoPlateRetention.js';
import { setupVideoPlateRoutes } from './videoPlateRoutes.js';
import { setupVideoPresetRoutes } from './videoPresetsRoutes.js';
import { getRtspTarget, probeRtspEndpoint } from './videoProxyService.js';
import { checkStreamRate } from './videoRouteHelpers.js';
import { setupVideoTvRoutes } from './videoTvRoutes.js';
import { setupVideoWebrtcRoutes } from './videoWebrtcRoutes.js';

export { maskRtspUri, resolveCameraUpdate, toClientCamera } from './videoRouteHelpers.js';

export function setupVideoRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { analyze = analyzeSegment } = {},
) {
  // Les colonnes de position sur le plan doivent exister, meme sur une base
  // creee sans migration (tests). L appel est idempotent.
  ensureCameraPlanColumns(db);
  // Tables des plaques lues (étape 4) : idempotent, utile sans migration.
  ensurePlatesTable(db);
  ensurePlateMarksTable(db);
  ensurePlateAlertsTable(db);
  ensurePlateAlertBlocksTable(db);

  // Surveillance du direct : ne démarre que si VIDEO_AI_LIVE=1.
  startLiveWatcher();

  // ═══ Garde d'accès ═══
  // Le module est réservé aux administrateurs dans l'interface : toutes les
  // routes utilisateur portent `requireAdmin`, y compris le cycle de vie du
  // flux (`cameras/:id/whep`, `sessions/:token/close`), les captures et les
  // presets. La variante TV (`tv/...`) s'authentifie par jeton d'écran.
  // `requireNotReadOnly` reste utilisé par l'édition d'une caméra.

  // ════════════════════════════════════════
  // CAMERAS CRUD + SURVEILLANCE
  // ════════════════════════════════════════
  setupVideoCamerasRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // SESSIONS WEBRTC (WHEP) ET RELECTURE
  // ════════════════════════════════════════
  setupVideoWebrtcRoutes(app, authenticateToken, requireAdmin);
  // ════════════════════════════════════════
  // PTZ, SNAPSHOT ET IMAGE DU FLUX
  // ════════════════════════════════════════
  setupVideoCaptureRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // ÉVÉNEMENTS DU DIRECT ET SURVEILLANCE IA
  // ════════════════════════════════════════
  setupVideoLiveRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // PLAQUES LUES
  // ════════════════════════════════════════
  setupVideoPlateRoutes(app, authenticateToken, requireAdmin, { checkStreamRate });

  // ════════════════════════════════════════
  // LOGS, PROXY, TESTS CAMÉRAS ET ENREGISTREMENTS
  // ════════════════════════════════════════
  setupVideoAdminRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // ROUTES TV (authentifiées par token TV)
  // ════════════════════════════════════════
  setupVideoTvRoutes(app);

  // ════════════════════════════════════════
  // PRESETS — Vues multi-caméras (2 à 8 caméras)
  // ════════════════════════════════════════
  setupVideoPresetRoutes(app, authenticateToken, requireAdmin);
  // ════════════════════════════════════════
  // ÉTAT RÉEL DES CAMÉRAS
  // ════════════════════════════════════════
  // Le statut en base n'était écrit qu'au démarrage d'un flux ou sur « Tester ».
  // Une caméra débranchée restait donc « en ligne ». Une sonde RTSP périodique
  // remet le statut à jour, pour que les compteurs des Paramètres soient justes.
  const healthIntervalMs = Number(process.env.VIDEO_HEALTH_INTERVAL_MS ?? 60000);

  const refreshCameraStatuses = async () => {
    let cameras;
    try {
      cameras = db.prepare('SELECT * FROM cameras WHERE enabled = 1').all();
    } catch (error) {
      logger.warn(`Contrôle des caméras impossible : ${error.message}`);
      return;
    }

    const results = await Promise.all(
      cameras.map(async (camera) => {
        const target = getRtspTarget(camera);
        const probe = await probeRtspEndpoint(target.host, target.port);
        return { id: camera.id, name: camera.name, online: probe.reachable };
      }),
    );

    const update = db.prepare(
      `UPDATE cameras SET status = ?, last_seen = datetime('now') WHERE id = ?`,
    );
    for (const result of results) {
      if (!result.online) update.run('offline', result.id);
      else update.run('online', result.id);
    }
  };

  // ════════════════════════════════════════
  // ARCHIVE — Segments sur le serveur
  // ════════════════════════════════════════
  const { syncArchivePaths } = setupVideoArchiveRoutes(app, authenticateToken, requireAdmin);

  // ════════════════════════════════════════
  // DÉTECTIONS LOCALES (IA)
  // ════════════════════════════════════════
  setupVideoDetectionRoutes(app, authenticateToken, requireAdmin, { analyze });

  if (healthIntervalMs > 0 && process.env.NODE_ENV !== 'test') {
    const start = () => {
      refreshCameraStatuses().catch((error) =>
        logger.warn(`Contrôle des caméras : ${error.message}`),
      );
      const timer = setInterval(() => {
        refreshCameraStatuses().catch((error) =>
          logger.warn(`Contrôle des caméras : ${error.message}`),
        );
      }, healthIntervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    };
    const bootTimer = setTimeout(start, 5000);
    if (typeof bootTimer.unref === 'function') bootTimer.unref();
  }

  // Purge des lectures et alertes de plaques : au démarrage, puis chaque heure.
  if (process.env.NODE_ENV !== 'test') {
    const purgeEveryMs = 60 * 60_000;
    const runPurge = () => {
      try {
        // Une ligne avant chaque passe : la trace existe même sans effacement.
        const { readings, alerts } = previewPlatePurge(db);
        logger.info(
          `Plaques: purge automatique ${readPlateRetentionDays(db)} j — ${readings} lecture(s), ${alerts} alerte(s) à effacer`,
        );
        purgePlateData(db);
      } catch (error) {
        logger.warn(`Purge des plaques : ${error.message}`);
      }
    };
    // L'écran des plaques annonce l'heure de la prochaine passe.
    const schedulePurge = (delay) => {
      setNextPlatePurgeAt(new Date(Date.now() + delay));
      const timer = setTimeout(() => {
        runPurge();
        schedulePurge(purgeEveryMs);
      }, delay);
      if (typeof timer.unref === 'function') timer.unref();
    };
    schedulePurge(60_000);
  }

  // Activation de l'archive au démarrage, après le contrôle des caméras.
  if (process.env.NODE_ENV !== 'test') {
    const archiveTimer = setTimeout(() => {
      syncArchivePaths().catch((error) => logger.warn(`Archive : ${error.message}`));
    }, 8000);
    if (typeof archiveTimer.unref === 'function') archiveTimer.unref();
  }
}
