// ═══════════════════════════════════════════════════════════════
// videoLiveSettings.js — Réglage des caméras surveillées par l'IA
// ═══════════════════════════════════════════════════════════════
// Le choix est rangé en base (une seule ligne), pour être appliqué au démarrage
// et modifiable depuis le module Vidéo, sans variable d'environnement ni
// redémarrage du backend.

import logger from './logger.js';
import { ensureLiveSettingsTable } from './migrations/video-v1.js';
import {
  LIVE_WATCH_MAX,
  limitCameraIds,
  watchListFromStored,
  watchListToStored,
} from './videoLiveEvents.js';

/**
 * Liste enregistrée, ou [] si aucun réglage n'existe encore.
 * [] n'est pas « aucune caméra » : l'appelant retombe alors sur VIDEO_AI_LIVE_CAMERAS.
 */
export function readWatchList(db, max = LIVE_WATCH_MAX) {
  try {
    ensureLiveSettingsTable(db);
    const row = db.prepare('SELECT live_cameras FROM video_ai_settings WHERE id = 1').get();
    return watchListFromStored(row?.live_cameras, max);
  } catch (error) {
    logger.warn(`IA direct: réglage illisible (${error.message})`);
    return [];
  }
}

/** Enregistre la liste et la rend telle qu'elle a été rangée. */
export function saveWatchList(db, ids, max = LIVE_WATCH_MAX) {
  ensureLiveSettingsTable(db);
  const list = limitCameraIds(ids, max);
  db.prepare(
    `INSERT INTO video_ai_settings (id, live_cameras, updated_at)
     VALUES (1, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(id) DO UPDATE SET live_cameras = excluded.live_cameras, updated_at = CURRENT_TIMESTAMP`,
  ).run(watchListToStored(list, max));
  return list;
}
