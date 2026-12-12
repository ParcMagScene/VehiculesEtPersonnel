// ═══════════════════════════════════════════════════════════════
// videoLiveEvents.js — règles des événements du direct (sans effet de bord)
// ═══════════════════════════════════════════════════════════════
// Ce fichier ne lit ni la base ni le réseau : il décide seulement ce qu'est un
// événement du direct. La boucle de surveillance vit dans videoLiveWatcher.js.

/** La surveillance du direct est-elle activée ? */
export function liveWatcherEnabled(env = process.env) {
  return String(env.VIDEO_AI_LIVE ?? '').trim() === '1';
}

/** Liste de caméras `"1,4,9"` ; les valeurs douteuses sont écartées. */
export function parseCameraIds(value) {
  if (value === undefined || value === null) return [];
  return [
    ...new Set(
      String(value)
        .split(',')
        .map((item) => Number.parseInt(item.trim(), 10))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  ];
}

/** Durée de l'extrait, bornée entre 3 et 30 secondes. */
export function clipSeconds(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return 8;
  return Math.min(Math.max(Math.round(seconds), 3), 30);
}

/** Délai d'attente avant un nouvel extrait pour la même caméra, en ms. */
export function cooldownMs(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return 30_000;
  return Math.min(seconds, 3600) * 1000;
}

/** Jours de conservation des extraits, bornés entre 1 et 60. */
export function retentionDays(value) {
  const days = Number(value);
  if (!Number.isFinite(days)) return 7;
  return Math.min(Math.max(Math.round(days), 1), 60);
}

/** Nom de fichier d'un événement : caméra + heure, sans caractère interdit. */
export function liveClipName(cameraId, at, extension = 'mp4') {
  const date = at instanceof Date ? at : new Date(at);
  const stamp = Number.isNaN(date.getTime())
    ? String(Date.now())
    : date.toISOString().replace(/[:.]/g, '-');
  return `cam-${Number(cameraId)}-${stamp}.${extension}`;
}

/** Un événement trop récent bloque-t-il un nouvel enregistrement ? */
export function isCoolingDown(lastAt, now, delayMs = 30_000) {
  const previous = Number(lastAt);
  if (!Number.isFinite(previous) || previous <= 0) return false;
  return Number(now) - previous < delayMs;
}
