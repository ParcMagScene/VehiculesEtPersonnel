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

/** Nombre de caméras surveillées en même temps, au plus, si rien n'est réglé. */
export const LIVE_WATCH_MAX = 4;

/**
 * Lecture des plaques sur un événement : active par défaut.
 * Coût mesuré : 1 s et 1,7 s de processeur par image 1080p, une lecture à la
 * fois. `VIDEO_AI_PLATES=0` l'arrête.
 */
export function platesWatcherEnabled(env = process.env) {
  return String(env.VIDEO_AI_PLATES ?? '').trim() !== '0';
}

/** Plafond retenu : VIDEO_AI_LIVE_MAX, 4 par défaut, entre 1 et 16. */
export function liveWatchMax(env = process.env) {
  const value = Number.parseInt(env.VIDEO_AI_LIVE_MAX, 10);
  if (!Number.isFinite(value)) return LIVE_WATCH_MAX;
  return Math.min(Math.max(value, 1), 16);
}

/** Identifiants de caméras propres : entiers positifs, sans doublon, dans l'ordre reçu. */
export function cleanCameraIds(ids) {
  if (!Array.isArray(ids)) return [];
  return [
    ...new Set(
      ids.map((item) => Number.parseInt(item, 10)).filter((id) => Number.isInteger(id) && id > 0),
    ),
  ];
}

/** Même liste, plafonnée au nombre de caméras autorisées. */
export function limitCameraIds(ids, max = LIVE_WATCH_MAX) {
  const ceiling = Math.min(Math.max(Number.parseInt(max, 10) || LIVE_WATCH_MAX, 1), 16);
  return cleanCameraIds(ids).slice(0, ceiling);
}

/** Liste lue en base (« 4 » ou « 1,4 ») : identifiants, plafonnés. */
export function watchListFromStored(value, max = LIVE_WATCH_MAX) {
  return limitCameraIds(parseCameraIds(value), max);
}

/** Texte rangé en base pour une liste d'identifiants. */
export function watchListToStored(ids, max = LIVE_WATCH_MAX) {
  return limitCameraIds(ids, max).join(',');
}
