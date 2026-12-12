// ═══════════════════════════════════════════════════════════════
// videoPlateReader.js — Lire les plaques d'une image 1080p
// ═══════════════════════════════════════════════════════════════
// Une image JPEG entre, des plaques sortent. Tout reste sur le serveur :
// ffmpeg décode une fois, les tuiles et les découpes sont faites en mémoire,
// ONNX Runtime lit, et une forme de plaque inconnue est jetée.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import logger from './logger.js';
import {
  DETECT_SIZE,
  MAX_PLATES,
  OCR_HEIGHT,
  OCR_WIDTH,
  PLATE_SCORE,
  decodePlate,
  detectorTensor,
  expandBox,
  getPlateSessions,
  mergeBoxes,
  ocrTensor,
  selectPlateBoxes,
  tileRects,
} from './videoPlateModels.js';
import { formatPlate, isValidPlate, normalizePlate } from './videoPlates.js';

const require = createRequire(import.meta.url);
const ffmpegPath = require('ffmpeg-static');
const ort = require('onnxruntime-node');

function runFfmpeg(args, input) {
  return new Promise((done, fail) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', fail);
    child.on('close', (code) => {
      if (code === 0) done(Buffer.concat(chunks));
      else fail(new Error(stderr.trim() || `ffmpeg a rendu ${code}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** Largeur et hauteur d'un JPEG, lues dans son en-tête. */
export function jpegSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const isFrameHeader =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    if (length <= 0) return null;
    offset += 2 + length;
  }
  return null;
}

/** Image entière en RVB, une seule fois : 3 octets par pixel. */
export async function decodeRgb(image, width, height) {
  const raw = await runFfmpeg(
    ['-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    image,
  );
  const expected = width * height * 3;
  if (raw.length < expected) throw new Error('Image incomplète après décodage');
  return raw.subarray(0, expected);
}

/**
 * Lit les plaques d'une image JPEG.
 * Rend une liste `{ plate, text, score, detectionScore, box }`, meilleure d'abord.
 */
export async function readPlates(image) {
  const size = jpegSize(image);
  if (!size) throw new Error('Image illisible : JPEG attendu');

  const { det, ocr } = await getPlateSessions();
  const rgb = await decodeRgb(image, size.width, size.height);

  const tiles = tileRects(size.width, size.height);
  const candidates = [];
  for (const tile of tiles) {
    const input = detectorTensor(rgb, size.width, size.height, tile);
    const output = await det.run({
      pixel_values: new ort.Tensor('float32', input, [1, 3, DETECT_SIZE, DETECT_SIZE]),
    });
    for (const found of selectPlateBoxes(output.scores.data, output.boxes.data, {
      threshold: PLATE_SCORE,
    })) {
      // Boîte de la tuile ramenée dans l'image entière.
      const box = {
        x1: (tile.x + found.box.x1 * tile.w) / size.width,
        y1: (tile.y + found.box.y1 * tile.h) / size.height,
        x2: (tile.x + found.box.x2 * tile.w) / size.width,
        y2: (tile.y + found.box.y2 * tile.h) / size.height,
      };
      candidates.push({ score: found.score, box });
    }
  }

  const best = mergeBoxes(candidates, { max: MAX_PLATES });
  if (best.length === 0) return [];

  const plates = [];
  for (const candidate of best) {
    const box = expandBox(candidate.box, size.width, size.height);
    if (box.w < 12 || box.h < 6) continue;
    try {
      const crop = ocrTensor(rgb, size.width, size.height, box);
      const reading = await ocr.run({
        input: new ort.Tensor('uint8', crop, [1, OCR_HEIGHT, OCR_WIDTH, 1]),
      });
      const decoded = decodePlate(reading.concatenate.data);
      const text = normalizePlate(decoded.text);
      if (!isValidPlate(text)) continue;
      plates.push({
        plate: formatPlate(text),
        text,
        score: Number(decoded.score.toFixed(3)),
        detectionScore: Number(candidate.score.toFixed(3)),
        box,
      });
    } catch (error) {
      logger.warn(`Plaques: découpe impossible (${error.message})`);
    }
  }

  return plates.sort((a, b) => b.score - a.score).slice(0, MAX_PLATES);
}
