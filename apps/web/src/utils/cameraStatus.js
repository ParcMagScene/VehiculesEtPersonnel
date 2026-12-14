// ═══════════════════════════════════════════════════════════
// cameraStatus.js — État lisible d'une caméra
// ═══════════════════════════════════════════════════════════
// L'API écrit `online` quand la sonde RTSP réussit, `offline` quand le
// port ne répond pas et `error` quand le test de la caméra échoue. Le plan
// et la liste montrent les mêmes mots : une pastille de couleur seule ne
// dit pas à l'utilisateur ce qui se passe.

export const CAMERA_UNREACHABLE = 'Caméra injoignable';
export const CAMERA_ONLINE = 'En ligne';
export const CAMERA_UNKNOWN = 'État inconnu';

export function cameraStatusTone(camera) {
  const status = camera?.status;
  if (status === 'online') return 'online';
  if (status === 'offline' || status === 'error') return 'unreachable';
  return 'unknown';
}

export function isCameraUnreachable(camera) {
  return cameraStatusTone(camera) === 'unreachable';
}

export function cameraStatusLabel(camera) {
  const tone = cameraStatusTone(camera);
  if (tone === 'online') return CAMERA_ONLINE;
  return tone === 'unreachable' ? CAMERA_UNREACHABLE : CAMERA_UNKNOWN;
}
