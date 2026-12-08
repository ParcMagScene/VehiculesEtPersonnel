// Taille et mise en page des presets vidéo multi-caméras.
// La taille est le nombre d'emplacements du preset (2 à 8 caméras), indépendant
// du nombre de caméras réellement renseignées : les emplacements vides restent
// visibles dans la mosaïque.

export const PRESET_SIZE_MIN = 2;
export const PRESET_SIZE_MAX = 8;
export const PRESET_SIZES = Array.from(
  { length: PRESET_SIZE_MAX - PRESET_SIZE_MIN + 1 },
  (_, i) => PRESET_SIZE_MIN + i,
);

/** Normalise une taille de preset, avec repli sur le nombre de caméras ou 4. */
export function normalizePresetSize(value, cameraCount = 0) {
  const parsed = Number.parseInt(value, 10);
  if (Number.isInteger(parsed) && parsed >= PRESET_SIZE_MIN && parsed <= PRESET_SIZE_MAX) {
    return parsed;
  }
  const count = Number(cameraCount);
  if (Number.isInteger(count) && count > 0) {
    return Math.max(PRESET_SIZE_MIN, Math.min(PRESET_SIZE_MAX, count));
  }
  return 4;
}

/** Nombre de colonnes de la mosaïque selon la taille du preset. */
export function presetColumns(value) {
  const size = normalizePresetSize(value);
  if (size === 2 || size === 4) return 2;
  if (size <= 6) return 3;
  return 4;
}

/** Construit les emplacements du preset (null = emplacement vide). */
export function presetSlots(cameraIds = [], size = 4) {
  const normalizedSize = normalizePresetSize(size, cameraIds.length);
  return Array.from({ length: normalizedSize }, (_, index) => cameraIds[index] ?? null);
}
