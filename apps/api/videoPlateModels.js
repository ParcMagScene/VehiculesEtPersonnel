// ═══════════════════════════════════════════════════════════════
// videoPlateModels.js — Détection et lecture des plaques (étape 4)
// ═══════════════════════════════════════════════════════════════
// Deux modèles locaux, ONNX Runtime, sans réseau :
// - détection : tinylens/license-plate-detector-base (Apache-2.0), D-FINE,
//   entrée 640 × 640 RVB, 300 boîtes candidates ;
// - lecture : fast-plate-ocr « european_mobile_vit_v2_ocr » (MIT), entrée
//   140 × 70 en niveaux de gris, 9 cases de 37 caractères.
// Licences vérifiées avant installation : voir docs/03-Guides/IA-DETECTION-VIDEO-PLAN.md.
// L'image 1080p est découpée en tuiles : une plaque lointaine n'occupe que
// quelques pixels sur l'image entière, et passe alors sous le seuil.

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ort = require('onnxruntime-node');

const here = dirname(fileURLToPath(import.meta.url));

export const MODELS_DIR = process.env.VIDEO_AI_PLATE_DIR
  ? resolve(process.env.VIDEO_AI_PLATE_DIR)
  : resolve(here, 'models/plates');
export const DETECTOR_PATH = join(MODELS_DIR, 'plate_detector_int8.onnx');
export const OCR_PATH = join(MODELS_DIR, 'plate_ocr_eu.onnx');

/** Taille d'entrée du détecteur, en pixels. */
export const DETECT_SIZE = 640;
/** Taille d'entrée du lecteur : largeur, puis hauteur. */
export const OCR_WIDTH = 140;
export const OCR_HEIGHT = 70;
/** Nombre de caractères lus d'un coup, et alphabet du modèle. */
export const OCR_SLOTS = 9;
export const OCR_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
export const OCR_PAD = '_';

/** Score minimum d'une boîte de plaque. */
export const PLATE_SCORE = 0.4;
/** Recouvrement au-delà duquel deux boîtes ne font qu'une. */
export const PLATE_IOU = 0.5;
/** Marge autour de la boîte, en part de sa taille. */
export const PLATE_MARGIN = 0.12;
/** Nombre de plaques lues au plus sur une image. */
export const MAX_PLATES = 4;
/** Découpage de l'image : 2 × 2 tuiles qui se chevauchent un peu. */
export const TILE_COLS = 2;
export const TILE_ROWS = 2;
export const TILE_OVERLAP = 0.12;

/** Fils de calcul au plus par modèle : le serveur filme aussi. */
export const PLATE_THREADS = Math.max(
  1,
  Math.min(Number.parseInt(process.env.VIDEO_AI_PLATE_THREADS, 10) || 2, 8),
);

/** Les deux fichiers de poids sont-ils là ? */
export function modelsInstalled() {
  return existsSync(DETECTOR_PATH) && existsSync(OCR_PATH);
}

let sessionsPromise = null;

/** Charge les deux modèles, une seule fois. */
export function getPlateSessions() {
  if (!sessionsPromise) {
    if (!modelsInstalled()) {
      return Promise.reject(new Error('Modèles de plaques absents. Lancez « npm run ai:plates ».'));
    }
    const options = { logSeverityLevel: 3, intraOpNumThreads: PLATE_THREADS };
    sessionsPromise = Promise.all([
      ort.InferenceSession.create(DETECTOR_PATH, options),
      ort.InferenceSession.create(OCR_PATH, options),
    ])
      .then(([det, ocr]) => ({ det, ocr }))
      .catch((error) => {
        sessionsPromise = null;
        throw error;
      });
  }
  return sessionsPromise;
}

/** Recouvrement de deux boîtes, entre 0 et 1. */
export function boxIou(a, b) {
  const width = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const height = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const overlap = width * height;
  if (overlap <= 0) return 0;
  const areaA = Math.max(0, a.x2 - a.x1) * Math.max(0, a.y2 - a.y1);
  const areaB = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
  const total = areaA + areaB - overlap;
  return total > 0 ? overlap / total : 0;
}

/** Garde les meilleures boîtes, sans doublon, dans l'ordre du score. */
export function mergeBoxes(candidates, { iou = PLATE_IOU, max = MAX_PLATES } = {}) {
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const candidate of sorted) {
    if (kept.some((other) => boxIou(other.box, candidate.box) > iou)) continue;
    kept.push(candidate);
    if (kept.length >= max) break;
  }
  return kept;
}

/**
 * Boîtes du modèle au-dessus du seuil, sur une image entière.
 * Entrées : `scores` (300 valeurs), `boxes` (300 × 4 : centre x, centre y,
 * largeur, hauteur, en part de l'image).
 */
export function selectPlateBoxes(scores, boxes, { threshold = PLATE_SCORE } = {}) {
  const candidates = [];
  for (let index = 0; index < scores.length; index += 1) {
    const score = Number(scores[index]);
    if (!(score >= threshold)) continue;
    const [cx, cy, width, height] = boxes.slice(index * 4, index * 4 + 4);
    if (!(width > 0) || !(height > 0)) continue;
    candidates.push({
      score,
      box: {
        x1: cx - width / 2,
        y1: cy - height / 2,
        x2: cx + width / 2,
        y2: cy + height / 2,
      },
    });
  }
  return candidates;
}

/** Tuiles d'une image, avec un léger recouvrement. */
export function tileRects(
  width,
  height,
  { cols = TILE_COLS, rows = TILE_ROWS, overlap = TILE_OVERLAP } = {},
) {
  const columns = Math.max(1, Math.round(cols));
  const lines = Math.max(1, Math.round(rows));
  const tileWidth = Math.ceil(width / columns);
  const tileHeight = Math.ceil(height / lines);
  const dx = Math.round(tileWidth * overlap);
  const dy = Math.round(tileHeight * overlap);
  const rects = [];
  for (let row = 0; row < lines; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const x = Math.max(0, col * tileWidth - dx);
      const y = Math.max(0, row * tileHeight - dy);
      const w = Math.min(width - x, tileWidth + 2 * dx);
      const h = Math.min(height - y, tileHeight + 2 * dy);
      if (w > 8 && h > 8) rects.push({ x, y, w, h });
    }
  }
  return rects;
}

/** Pixel RVB avec interpolation bilinéaire, borné à l'image. */
function sampleRgb(rgb, width, height, x, y) {
  const x0 = Math.min(width - 1, Math.max(0, Math.floor(x)));
  const y0 = Math.min(height - 1, Math.max(0, Math.floor(y)));
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = Math.min(1, Math.max(0, x - x0));
  const fy = Math.min(1, Math.max(0, y - y0));
  const i00 = (y0 * width + x0) * 3;
  const i10 = (y0 * width + x1) * 3;
  const i01 = (y1 * width + x0) * 3;
  const i11 = (y1 * width + x1) * 3;
  const mix = (a, b, t) => a + (b - a) * t;
  return [0, 1, 2].map((c) =>
    mix(mix(rgb[i00 + c], rgb[i10 + c], fx), mix(rgb[i01 + c], rgb[i11 + c], fx), fy),
  );
}

/** Zone RVB décodée, puis mise à l'échelle du détecteur : 640 × 640, 0 à 1. */
export function detectorTensor(rgb, width, height, rect, { size = DETECT_SIZE } = {}) {
  const plane = size * size;
  const out = new Float32Array(plane * 3);
  for (let y = 0; y < size; y += 1) {
    const sy = rect.y + ((y + 0.5) * rect.h) / size;
    for (let x = 0; x < size; x += 1) {
      const sx = rect.x + ((x + 0.5) * rect.w) / size;
      const [r, g, b] = sampleRgb(rgb, width, height, sx - 0.5, sy - 0.5);
      const index = y * size + x;
      out[index] = r / 255;
      out[plane + index] = g / 255;
      out[plane * 2 + index] = b / 255;
    }
  }
  return out;
}

/** Zone RVB décodée, puis niveaux de gris 140 × 70 : entrée du lecteur. */
export function ocrTensor(rgb, width, height, rect, { w = OCR_WIDTH, h = OCR_HEIGHT } = {}) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = rect.y + ((y + 0.5) * rect.h) / h;
    for (let x = 0; x < w; x += 1) {
      const sx = rect.x + ((x + 0.5) * rect.w) / w;
      const [r, g, b] = sampleRgb(rgb, width, height, sx - 0.5, sy - 0.5);
      out[y * w + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return out;
}

/** Lecture : un caractère par case. La première case vide arrête la lecture. */
export function decodePlate(values, { alphabet = OCR_ALPHABET, slots = OCR_SLOTS } = {}) {
  const size = alphabet.length;
  if (!values || values.length < size) return { text: '', score: 0 };
  let text = '';
  let total = 0;
  let used = 0;
  const count = Math.min(slots, Math.floor(values.length / size));
  for (let slot = 0; slot < count; slot += 1) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    for (let index = 0; index < size; index += 1) {
      const value = values[slot * size + index];
      if (value > bestValue) {
        bestValue = value;
        bestIndex = index;
      }
    }
    const char = alphabet[bestIndex];
    if (char === OCR_PAD) break;
    text += char;
    total += bestValue;
    used += 1;
  }
  return { text, score: used > 0 ? total / used : 0 };
}

/** Boîte agrandie d'une marge, puis ramenée dans l'image, en pixels entiers. */
export function expandBox(box, width, height, margin = PLATE_MARGIN) {
  const boxWidth = box.x2 - box.x1;
  const boxHeight = box.y2 - box.y1;
  const dx = boxWidth * margin;
  const dy = boxHeight * margin;
  const x1 = Math.max(0, Math.floor((box.x1 - dx) * width));
  const y1 = Math.max(0, Math.floor((box.y1 - dy) * height));
  const x2 = Math.min(width, Math.ceil((box.x2 + dx) * width));
  const y2 = Math.min(height, Math.ceil((box.y2 + dy) * height));
  return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
}
