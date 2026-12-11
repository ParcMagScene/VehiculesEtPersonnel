// ═══════════════════════════════════════════════════════════════
// videoDetections.js — clé naturelle d'une détection IA
// Une détection = une personne, à un instant, dans un fichier :
// caméra + nom du fichier + heure arrondie à la seconde + boîte.
// ═══════════════════════════════════════════════════════════════

import { basename } from 'node:path';

/** Heure de détection arrondie à la seconde, en ISO UTC. */
export function detectionTime(value) {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return String(value);
  return new Date(Math.round(at.getTime() / 1000) * 1000).toISOString();
}

/** Boîte arrondie au millième : deux passages identiques donnent le même texte. */
export function detectionBox(value) {
  let box = value;
  if (typeof box === 'string') {
    try {
      box = JSON.parse(box);
    } catch {
      return String(value);
    }
  }
  if (!Array.isArray(box)) return String(value);
  return JSON.stringify(box.map((item) => Number(Number(item).toFixed(3))));
}

/** Nom du fichier, sans son dossier. */
export function segmentName(filePath) {
  return filePath ? basename(String(filePath)) : null;
}

// Taille du carré envoyé au modèle. Les boîtes stockées sont dans cet espace.
// Une seule définition : `videoAiService.js` l'importe comme taille d'entrée.
export const DETECTION_FRAME_SIZE = 640;

/**
 * Une boîte `[x, y, w, h]` tombe-t-elle dans une zone active ?
 * Les zones sont en 0..1 sur le carré du modèle ; on compare le centre.
 * Sans zone active, tout est gardé.
 */
export function isInZones(zones, bbox) {
  const active = (zones || []).filter((zone) => zone.enabled !== 0 && zone.enabled !== false);
  if (active.length === 0) return true;
  if (!Array.isArray(bbox) || bbox.length < 4) return false;
  const cx = (bbox[0] + bbox[2] / 2) / DETECTION_FRAME_SIZE;
  const cy = (bbox[1] + bbox[3] / 2) / DETECTION_FRAME_SIZE;
  return active.some(
    (zone) => cx >= zone.x && cx <= zone.x + zone.w && cy >= zone.y && cy <= zone.y + zone.h,
  );
}
