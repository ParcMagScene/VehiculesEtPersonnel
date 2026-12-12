// ═══════════════════════════════════════════════════════════════
// videoRetention.js — entretien des traces vidéo
// Ferme les sessions restées ouvertes, purge le journal ancien et les
// segments de l'ancien dossier d'archive.
// Voir docs/03-Guides/PLAN-CORRECTIONS-VIDEO.md (lot 4).
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import { purgeLegacyArchiveSegments } from './videoArchiveService.js';

// Réglages : surchargeables par l'environnement.
export const SESSION_MAX_AGE_HOURS = Number(process.env.VIDEO_SESSION_MAX_AGE_HOURS) || 24;
export const LOG_RETENTION_DAYS = Number(process.env.VIDEO_LOG_RETENTION_DAYS) || 90;

const SESSION_SWEEP_MS = 30 * 60 * 1000; // 30 min
const LOG_SWEEP_MS = 24 * 60 * 60 * 1000; // 24 h
const ARCHIVE_SWEEP_MS = 24 * 60 * 60 * 1000; // 24 h

let sessionTimer = null;
let logTimer = null;
let archiveTimer = null;

/** Index utiles aux purges. Idempotent. */
export function ensureVideoRetentionIndexes() {
  try {
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_video_logs_created_at ON video_access_logs(created_at)',
    );
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_video_sessions_started_at ON video_sessions(started_at)',
    );
  } catch (e) {
    logger.warn(`Purge vidéo : création d'index impossible (${e.message})`);
  }
}

/**
 * Ferme les sessions `active` ou `pending` ouvertes depuis plus de `maxAgeHours`.
 * MediaMTX les a déjà oubliées : elles ne servent plus qu'à fausser le compteur.
 * @returns {number} nombre de sessions fermées
 */
export function closeStaleVideoSessions(maxAgeHours = SESSION_MAX_AGE_HOURS) {
  const hours = Math.max(1, Math.trunc(maxAgeHours));
  const info = db
    .prepare(
      `UPDATE video_sessions
          SET status = 'closed', ended_at = datetime('now')
        WHERE status IN ('active', 'pending')
          AND started_at < datetime('now', ?)`,
    )
    .run(`-${hours} hours`);
  if (info.changes > 0) {
    logger.info(`📹 Sessions vidéo fermées (ouvertes depuis plus de ${hours} h) : ${info.changes}`);
  }
  return info.changes;
}

/**
 * Supprime les lignes du journal plus vieilles que `days`.
 * @returns {number} nombre de lignes supprimées
 */
export function purgeOldVideoLogs(days = LOG_RETENTION_DAYS) {
  const keep = Math.max(1, Math.trunc(days));
  const info = db
    .prepare("DELETE FROM video_access_logs WHERE created_at < datetime('now', ?)")
    .run(`-${keep} days`);
  if (info.changes > 0) {
    logger.info(`📹 Journal vidéo purgé (lignes de plus de ${keep} j) : ${info.changes}`);
  }
  return info.changes;
}

/**
 * Purge les segments de l'ancien dossier `cam-<id>-sub` au-delà de la durée de
 * conservation. Ce chemin n'enregistre plus : MediaMTX n'y applique donc plus
 * `recordDeleteAfter`. Sans cet appel, les fichiers d'avant le préfixe
 * resteraient sur le disque.
 * @returns {Promise<object|null>} bilan, ou null si la lecture des caméras échoue
 */
export function purgeOldArchiveSegments() {
  let ids;
  try {
    ids = db
      .prepare('SELECT id FROM cameras')
      .all()
      .map((row) => row.id);
  } catch (e) {
    logger.warn(`Purge vidéo : lecture des caméras impossible (${e.message})`);
    return Promise.resolve(null);
  }
  return purgeLegacyArchiveSegments(ids).catch((e) => {
    logger.warn(`Purge vidéo : anciens segments d'archive non purgés (${e.message})`);
    return null;
  });
}

/** Démarre l'entretien : une passe au démarrage, puis des passages réguliers. */
export function startVideoRetention() {
  ensureVideoRetentionIndexes();
  logger.info(
    `🧹 Entretien vidéo actif : sessions de plus de ${SESSION_MAX_AGE_HOURS} h, ` +
      `journal de plus de ${LOG_RETENTION_DAYS} j`,
  );
  try {
    closeStaleVideoSessions();
  } catch (e) {
    logger.warn(`Purge vidéo : fermeture des sessions impossible (${e.message})`);
  }
  try {
    purgeOldVideoLogs();
  } catch (e) {
    logger.warn(`Purge vidéo : nettoyage du journal impossible (${e.message})`);
  }
  // Asynchrone : la lecture du disque ne retarde pas le démarrage du serveur.
  purgeOldArchiveSegments();

  sessionTimer = setInterval(() => {
    try {
      closeStaleVideoSessions();
    } catch (e) {
      logger.warn(`Purge vidéo : fermeture des sessions impossible (${e.message})`);
    }
  }, SESSION_SWEEP_MS);
  sessionTimer.unref?.();

  logTimer = setInterval(() => {
    try {
      purgeOldVideoLogs();
    } catch (e) {
      logger.warn(`Purge vidéo : nettoyage du journal impossible (${e.message})`);
    }
  }, LOG_SWEEP_MS);
  logTimer.unref?.();

  archiveTimer = setInterval(() => {
    purgeOldArchiveSegments();
  }, ARCHIVE_SWEEP_MS);
  archiveTimer.unref?.();
}

/** Arrête les passages réguliers (arrêt du serveur, tests). */
export function stopVideoRetention() {
  if (sessionTimer) {
    clearInterval(sessionTimer);
    sessionTimer = null;
  }
  if (logTimer) {
    clearInterval(logTimer);
    logTimer = null;
  }
  if (archiveTimer) {
    clearInterval(archiveTimer);
    archiveTimer = null;
  }
}
