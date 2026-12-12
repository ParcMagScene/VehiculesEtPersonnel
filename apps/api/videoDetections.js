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

/**
 * Boîte d'une détection remise à l'échelle de l'image source.
 *
 * Le modèle voit un carré de `DETECTION_FRAME_SIZE` : l'image y est réduite
 * puis centrée, avec des bandes vides. Pour recadrer dans le fichier d'origine
 * sans repasser par ce carré, on défait la réduction et les bandes.
 * Rend `null` si la boîte est illisible.
 */
export function zoomCropBox(
  bbox,
  sourceWidth,
  sourceHeight,
  frameSize = DETECTION_FRAME_SIZE,
  pad = 8,
) {
  if (!Array.isArray(bbox) || bbox.length < 4) return null;
  const width = Number(sourceWidth);
  const height = Number(sourceHeight);
  if (!(width > 0) || !(height > 0)) return null;
  const values = bbox.slice(0, 4).map(Number);
  if (values.some((value) => !Number.isFinite(value))) return null;

  const fit = Math.min(frameSize / width, frameSize / height);
  if (!(fit > 0)) return null;
  const padX = (frameSize - width * fit) / 2;
  const padY = (frameSize - height * fit) / 2;

  const [bx, by, bw, bh] = values;
  const x = Math.max(0, Math.round((bx - padX - pad) / fit));
  const y = Math.max(0, Math.round((by - padY - pad) / fit));
  const w = Math.min(Math.round((bw + pad * 2) / fit), width - x);
  const h = Math.min(Math.round((bh + pad * 2) / fit), height - y);
  if (w < 1 || h < 1) return null;
  return { x, y, w, h };
}

// Largeur de base du zoom : une personne de l'archive fait souvent une
// vingtaine de pixels de large. En dessous de cette base, le navigateur
// étirerait une image minuscule. Le curseur multiplie cette base, donc
// chaque cran agrandit encore l'image, même pour une petite découpe.
export const ZOOM_BASE_WIDTH = 120;
export const ZOOM_MAX_WIDTH = 1080;

/** Largeur rendue pour un agrandissement `scale` (1 à 6), bornée. */
export function zoomOutputWidth(cropWidth, scale) {
  const width = Number(cropWidth);
  const factor = Math.max(1, Math.min(Number(scale) || 1, 6));
  if (!(width > 0)) return 0;
  return Math.min(Math.round(Math.max(width, ZOOM_BASE_WIDTH) * factor), ZOOM_MAX_WIDTH);
}
