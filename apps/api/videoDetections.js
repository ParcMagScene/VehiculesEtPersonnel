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
