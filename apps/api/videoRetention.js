// ═══════════════════════════════════════════════════════════════
// videoRetention.js — entretien des traces vidéo
// Ferme les sessions restées ouvertes, purge le journal ancien et les
// segments de l'ancien dossier d'archive.
// Voir docs/03-Guides/PLAN-CORRECTIONS-VIDEO.md (lot 4).
// ═══════════════════════════════════════════════════════════════

import db from './database.js';
import logger from './logger.js';
import {
  archiveRecordingEnabled,
  missingArchivePaths,
  purgeLegacyArchiveSegments,
} from './videoArchiveService.js';

// Réglages : surchargeables par l'environnement.
export const SESSION_MAX_AGE_HOURS = Number(process.env.VIDEO_SESSION_MAX_AGE_HOURS) || 24;
export const LOG_RETENTION_DAYS = Number(process.env.VIDEO_LOG_RETENTION_DAYS) || 90;

const SESSION_SWEEP_MS = 30 * 60 * 1000; // 30 min
const LOG_SWEEP_MS = 24 * 60 * 60 * 1000; // 24 h
const ARCHIVE_SWEEP_MS = 24 * 60 * 60 * 1000; // 24 h
// Surveillance des chemins d'enregistrement : toutes les 5 min, premier passage
// 90 s après le démarrage (le temps que la synchronisation crée les chemins).
const ARCHIVE_WATCH_MS = 5 * 60 * 1000;
const ARCHIVE_WATCH_FIRST_MS = 90 * 1000;

let sessionTimer = null;
let logTimer = null;
let archiveTimer = null;
let archiveWatchTimer = null;
let archiveWatchFirstTimer = null;
// Dernier état signalé : évite une alerte toutes les 5 min pour le même chemin.
let watchedBroken = null;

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

/**
 * Compare les chemins d'enregistrement attendus à ceux du proxy MediaMTX, puis
 * lit les fichiers réellement écrits.
 * Écrit une alerte quand un chemin disparaît, perd son enregistrement
 * (`record=false`) ou n'écrit plus de fichier récent. Une ligne de retour dit
 * quand tout est revenu. Rien n'est recréé : le redémarrage de l'API le fait.
 * @returns {Promise<string[]|null>} problèmes constatés, ou null si la liste est illisible
 */
export async function checkArchivePaths() {
  let ids;
  try {
    ids = db
      .prepare('SELECT id FROM cameras WHERE enabled = 1')
      .all()
      .map((row) => row.id);
  } catch (e) {
    logger.warn(`Surveillance archive : lecture des caméras impossible (${e.message})`);
    return null;
  }
  if (!archiveRecordingEnabled()) {
    if (watchedBroken === null) {
      watchedBroken = '';
      logger.info(
        '📼 Surveillance des chemins d’enregistrement sans objet : enregistrement local désactivé',
      );
    }
    return [];
  }
  let missing;
  let notRecording;
  let stale;
  let expected;
  try {
    ({ missing, notRecording, stale, expected } = await missingArchivePaths(ids));
  } catch (e) {
    logger.warn(`Surveillance archive : ${e.message}`);
    return null;
  }
  // Ces trois cas ont la même conséquence : l'archive n'écrit plus.
  const broken = [
    ...missing.map((name) => `${name} (absent)`),
    ...notRecording.map((name) => `${name} (record=false)`),
    ...(stale || []).map(
      (item) =>
        `${item.name} (${item.newestAt ? `dernier fichier ${new Date(item.newestAt).toLocaleString('fr-FR')}` : 'aucun fichier écrit'})`,
    ),
  ];
  const key = broken.join(', ');
  if (key === watchedBroken) return broken;
  watchedBroken = key;
  if (!broken.length) {
    logger.info(
      `📼 Chemins d’enregistrement : ${expected.length}/${expected.length} présents, actifs et récents`,
    );
  } else {
    // Le conseil dépend du cas : un chemin absent se recrée au redémarrage,
    // un chemin muet demande de regarder la caméra et le disque.
    const conseil =
      missing.length || notRecording.length
        ? 'redémarrer l’API pour recréer les chemins'
        : 'vérifier la source de la caméra et l’espace disque';
    logger.warn(`⚠️ Chemin(s) d’enregistrement hors service : ${broken.join(', ')} — ${conseil}`);
  }
  return broken;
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

  archiveWatchFirstTimer = setTimeout(() => {
    checkArchivePaths();
    archiveWatchTimer = setInterval(checkArchivePaths, ARCHIVE_WATCH_MS);
    archiveWatchTimer.unref?.();
  }, ARCHIVE_WATCH_FIRST_MS);
  archiveWatchFirstTimer.unref?.();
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
  if (archiveWatchFirstTimer) {
    clearTimeout(archiveWatchFirstTimer);
    archiveWatchFirstTimer = null;
  }
  if (archiveWatchTimer) {
    clearInterval(archiveWatchTimer);
    archiveWatchTimer = null;
  }
}
