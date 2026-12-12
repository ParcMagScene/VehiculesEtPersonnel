// ═══════════════════════════════════════════════════════════════
// videoAiService.js — Détection locale sur les enregistrements
// ═══════════════════════════════════════════════════════════════
// Modèle YOLOX-s (Apache-2.0) exécuté par ONNX Runtime, sur le serveur.
// Aucune image ne sort du réseau : pas de service en ligne, pas de quota.
// Les images sont extraites des segments archivés par ffmpeg, puis passées
// au modèle une par une. Le suivi garde un numéro par personne.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import logger from './logger.js';
import {
  DETECTION_FRAME_SIZE as INPUT_SIZE,
  zoomCropBox,
  zoomOutputWidth,
} from './videoDetections.js';

const require = createRequire(import.meta.url);
const ffmpegPath = require('ffmpeg-static');
const ort = require('onnxruntime-node');

const __dirname = dirname(fileURLToPath(import.meta.url));

const MODEL_PATH = process.env.VIDEO_AI_MODEL || resolve(__dirname, 'models/yolox_s.onnx');
export const DETECTIONS_DIR = process.env.VIDEO_AI_DIR
  ? resolve(process.env.VIDEO_AI_DIR)
  : resolve(__dirname, '../../archive/detections');

const FRAME_BYTES = INPUT_SIZE * INPUT_SIZE * 3;
const PLANE = INPUT_SIZE * INPUT_SIZE;
const PERSON_CLASS = 0;
const SCORE_THRESHOLD = Number(process.env.VIDEO_AI_SCORE) || 0.35;
const IOU_THRESHOLD = 0.45;
const TRACK_IOU = 0.3;
const TRACK_MAX_AGE = 5;

let sessionPromise = null;

/** Charge le modèle une seule fois. */
export function getSession() {
  if (!sessionPromise) {
    if (!existsSync(MODEL_PATH)) {
      return Promise.reject(
        new Error(`Modèle IA absent (${MODEL_PATH}). Lancez « npm run ai:model ».`),
      );
    }
    sessionPromise = ort.InferenceSession.create(MODEL_PATH).catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

/** Grille de décodage YOLOX : 80x80, 40x40 et 20x20 cellules. */
const GRID = (() => {
  const cells = [];
  for (const stride of [8, 16, 32]) {
    const size = INPUT_SIZE / stride;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) cells.push([x, y, stride]);
    }
  }
  return cells;
})();

/**
 * Lance ffmpeg et rend les images brutes (RGB 640x640) une par une.
 * `live` lit un flux RTSP (direct) au lieu d'un fichier.
 */
async function* readFrames(source, fps, startSec = 0, live = false) {
  const filter = [
    `fps=${fps}`,
    `scale=${INPUT_SIZE}:${INPUT_SIZE}:force_original_aspect_ratio=decrease`,
    `pad=${INPUT_SIZE}:${INPUT_SIZE}:(ow-iw)/2:(oh-ih)/2`,
  ].join(',');
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (live) args.push('-rtsp_transport', 'tcp');
  else if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-i', source, '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
  const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  // Écoute posée tout de suite : un enfant déjà terminé ne rendrait
  // jamais l'événement et l'attente resterait bloquée.
  const closed = new Promise((done) => child.on('close', done));

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  let buffer = Buffer.alloc(0);
  try {
    for await (const chunk of child.stdout) {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= FRAME_BYTES) {
        yield buffer.subarray(0, FRAME_BYTES);
        buffer = buffer.subarray(FRAME_BYTES);
      }
    }
  } finally {
    // Analyse arrêtée avant la fin : on coupe ffmpeg.
    if (child.exitCode === null) child.kill('SIGKILL');
  }

  const code = await closed;
  if (code !== 0 && code !== null) {
    throw new Error(`ffmpeg a échoué (${code}) : ${stderr.slice(0, 200)}`);
  }
}

/** Intersection sur union de deux rectangles [x, y, w, h]. */
function iou(a, b) {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/** Supprime les boîtes qui se recouvrent trop. */
function nonMaxSuppression(boxes) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const box of sorted) {
    if (kept.every((other) => iou(box.bbox, other.bbox) < IOU_THRESHOLD)) kept.push(box);
  }
  return kept;
}

/**
 * Décode la sortie YOLOX [1, 8400, 85] et garde les personnes.
 * Le modèle rend les scores déjà passés par sigmoïde, mais les boîtes
 * restent relatives à la cellule : il faut ajouter la grille et le pas.
 */
function decodePersons(output) {
  const data = output.data;
  const stride = output.dims[2];
  const count = output.dims[1];
  const found = [];
  for (let i = 0; i < count; i += 1) {
    const base = i * stride;
    const score = data[base + 4] * data[base + 5 + PERSON_CLASS];
    if (score < SCORE_THRESHOLD) continue;
    const [gx, gy, step] = GRID[i];
    const cx = (data[base] + gx) * step;
    const cy = (data[base + 1] + gy) * step;
    const w = Math.exp(data[base + 2]) * step;
    const h = Math.exp(data[base + 3]) * step;
    const x = Math.max(0, cx - w / 2);
    const y = Math.max(0, cy - h / 2);
    found.push({
      bbox: [x, y, Math.min(INPUT_SIZE - x, w), Math.min(INPUT_SIZE - y, h)],
      score,
    });
  }
  return nonMaxSuppression(found);
}

/** Prépare une image RGB 640x640 pour le modèle (tenseur planaire 0-255). */
function buildInput(frame) {
  const input = new Float32Array(FRAME_BYTES);
  for (let i = 0; i < PLANE; i += 1) {
    input[i] = frame[i * 3];
    input[PLANE + i] = frame[i * 3 + 1];
    input[PLANE * 2 + i] = frame[i * 3 + 2];
  }
  return input;
}

/** Détecte les personnes d'une image RGB 640x640. */
async function detectPersons(session, frame) {
  const tensor = new ort.Tensor('float32', buildInput(frame), [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const outputs = await session.run({ images: tensor });
  return decodePersons(outputs.output);
}

/**
 * Suivi simple : chaque personne garde son numéro tant qu'elle se recouvre
 * d'une image à l'autre. Suffisant pour compter et suivre un passage.
 */
function updateTracks(tracks, detections, frameIndex) {
  const used = new Set();
  for (const track of tracks) {
    let best = null;
    let bestIou = TRACK_IOU;
    detections.forEach((detection, index) => {
      if (used.has(index)) return;
      const value = iou(track.bbox, detection.bbox);
      if (value > bestIou) {
        bestIou = value;
        best = index;
      }
    });
    if (best !== null) {
      used.add(best);
      track.bbox = detections[best].bbox;
      track.lastFrame = frameIndex;
      detections[best].trackId = track.id;
    }
  }
  for (let index = 0; index < detections.length; index += 1) {
    if (used.has(index)) continue;
    const track = { id: tracks.length + 1, bbox: detections[index].bbox, lastFrame: frameIndex };
    tracks.push(track);
    detections[index].trackId = track.id;
  }
  for (let i = tracks.length - 1; i >= 0; i -= 1) {
    if (frameIndex - tracks[i].lastFrame > TRACK_MAX_AGE) tracks.splice(i, 1);
  }
}

/** Filtre ffmpeg qui recadre une personne puis agrandit l'image. */
function cropFilter(bbox, scale) {
  const [x, y, w, h] = bbox.map((value) => Math.round(value));
  const pad = 8;
  const cx = Math.max(0, x - pad);
  const cy = Math.max(0, y - pad);
  const cw = Math.min(INPUT_SIZE - cx, w + pad * 2);
  const ch = Math.min(INPUT_SIZE - cy, h + pad * 2);
  return [
    `scale=${INPUT_SIZE}:${INPUT_SIZE}:force_original_aspect_ratio=decrease`,
    `pad=${INPUT_SIZE}:${INPUT_SIZE}:(ow-iw)/2:(oh-ih)/2`,
    `crop=${cw}:${ch}:${cx}:${cy}`,
    `scale=iw*${scale}:ih*${scale}:flags=lanczos`,
  ].join(',');
}

/** Exécute ffmpeg et rend la sortie en mémoire (image ou vidéo courte). */
function runFfmpeg(args, input = null) {
  return new Promise((done, fail) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...args], {
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (code) => {
      if (code === 0) done(Buffer.concat(chunks));
      else fail(new Error(`ffmpeg ${code} : ${stderr.slice(0, 200)}`));
    });
    if (input) child.stdin.end(input);
  });
}

// Taille réelle d'une image, gardée par fichier : une même caméra écrit
// toujours la même résolution, et la sonde coûte un lancement de ffmpeg.
// Le cache est borné : un fichier d'archive par minute et par caméra
// remplirait la mémoire sans limite sur quatorze jours.
const FRAME_SIZE_CACHE_MAX = 200;
const frameSizeCache = new Map();

/** Garde la taille d'un fichier, et retire la plus ancienne au-delà du plafond. */
function rememberFrameSize(filePath, size) {
  frameSizeCache.set(filePath, size);
  while (frameSizeCache.size > FRAME_SIZE_CACHE_MAX) {
    frameSizeCache.delete(frameSizeCache.keys().next().value);
  }
}

/** Taille réelle de l'image d'un fichier (`null` si ffmpeg ne la donne pas). */
async function probeFrameSize(filePath) {
  if (frameSizeCache.has(filePath)) return frameSizeCache.get(filePath);
  const size = await new Promise((done) => {
    const child = spawn(
      ffmpegPath,
      ['-hide_banner', '-i', filePath, '-frames:v', '1', '-f', 'null', '-'],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', () => done(null));
    child.on('close', () => {
      const match = stderr.match(/Video:.*?,\s*(\d{2,5})x(\d{2,5})/);
      done(match ? { width: Number(match[1]), height: Number(match[2]) } : null);
    });
  });
  rememberFrameSize(filePath, size);
  return size;
}

// Une image du direct doit arriver vite : au-delà de ce délai, le flux est
// considéré comme muet et ffmpeg est coupé.
const LIVE_FRAME_TIMEOUT_MS = 5000;

/**
 * Image fixe du flux en direct, en JPEG.
 *
 * Le flux principal (1920 x 1080) est lu depuis MediaMTX, pas depuis la
 * caméra : une image nette sans coût de stockage.
 */
export async function captureLiveFrame(streamUrl, { timeoutMs = LIVE_FRAME_TIMEOUT_MS } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-rtsp_transport',
        'tcp',
        '-i',
        streamUrl,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        '-f',
        'image2',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const chunks = [];
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error('Flux principal muet'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const buffer = Buffer.concat(chunks);
      if (code === 0 && buffer.length > 0) done(buffer);
      else fail(new Error(`Flux principal indisponible : ${stderr.slice(0, 200)}`));
    });
  });
}

/**
 * Image d'une personne, recadrée et agrandie (zoom).
 *
 * Le recadrage se fait dans le fichier d'origine, à sa taille réelle, puis
 * l'image est agrandie une seule fois. Passer par le carré de 640 px du
 * modèle ajoutait une réduction puis une bande vide : le détail était perdu
 * avant même l'agrandissement.
 */
export async function cropImage(filePath, timeSec, bbox, scale = 3) {
  const size = await probeFrameSize(filePath);
  const box = size ? zoomCropBox(bbox, size.width, size.height) : null;
  // Le curseur multiplie une largeur de base : chaque cran agrandit l'image,
  // même quand la découpe ne fait qu'une vingtaine de pixels de large.
  const width = box ? zoomOutputWidth(box.w, scale) : 0;
  return runFfmpeg([
    '-ss',
    String(Math.max(0, timeSec)),
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-vf',
    box
      ? `crop=${box.w}:${box.h}:${box.x}:${box.y},scale=${width}:-2:flags=lanczos`
      : cropFilter(bbox, Math.min(Math.max(scale, 1), 6)),
    '-q:v',
    '2',
    '-f',
    'image2',
    'pipe:1',
  ]);
}

/** Enregistre une vignette recadrée sur la personne (zoom x2). */
async function saveCrop(filePath, timeSec, bbox, outPath) {
  const buffer = await cropImage(filePath, timeSec, bbox, 2);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, buffer);
}

/** Extrait une séquence autour d'une détection, sans réencodage. */
export function exportClip(filePath, startSec, seconds) {
  return runFfmpeg([
    '-ss',
    String(Math.max(0, startSec)),
    '-i',
    filePath,
    '-t',
    String(seconds),
    '-c',
    'copy',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ]);
}

const INPUT_FORMATS = {
  'image/png': 'png_pipe',
  'image/webp': 'webp_pipe',
};

/** Détecte les personnes d'une image fournie en mémoire (JPEG ou PNG). */
export async function detectImage(buffer, mime = 'image/jpeg') {
  const raw = await runFfmpeg(
    [
      '-f',
      INPUT_FORMATS[mime] || 'jpeg_pipe',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-vf',
      `scale=${INPUT_SIZE}:${INPUT_SIZE}:force_original_aspect_ratio=decrease,pad=${INPUT_SIZE}:${INPUT_SIZE}:(ow-iw)/2:(oh-ih)/2`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    buffer,
  );
  return detectPersons(await getSession(), raw.subarray(0, FRAME_BYTES));
}

/**
 * Analyse une fenêtre d'un segment : détecte les personnes, suit chaque
 * personne et rend un événement par piste (meilleure boîte).
 */
export async function analyzeSegment({
  cameraId,
  filePath,
  segmentStart,
  startSec = 0,
  fps = 1,
  maxFrames = 3600,
  onProgress = null,
}) {
  const session = await getSession();
  const tracks = [];
  const events = [];
  let frameIndex = 0;

  for await (const frame of readFrames(filePath, fps, startSec)) {
    const detections = await detectPersons(session, frame);
    updateTracks(tracks, detections, frameIndex);
    for (const detection of detections) {
      events.push({
        cameraId,
        trackId: detection.trackId,
        frameIndex,
        timeSec: startSec + frameIndex / fps,
        detectedAt: new Date(
          new Date(segmentStart).getTime() + (frameIndex / fps) * 1000,
        ).toISOString(),
        offsetSec: startSec,
        bbox: detection.bbox.map((value) => Math.round(value)),
        score: Number(detection.score.toFixed(3)),
      });
    }
    frameIndex += 1;
    if (onProgress) onProgress(frameIndex);
    if (frameIndex >= maxFrames) break;
  }

  // Une seule ligne par piste : la meilleure détection (score le plus haut).
  const best = new Map();
  for (const event of events) {
    const current = best.get(event.trackId);
    if (!current || event.score > current.score) best.set(event.trackId, event);
  }
  logger.info(`IA ${cameraId}: ${frameIndex} images analysées, ${best.size} personne(s) suivie(s)`);
  return { frames: frameIndex, events: [...best.values()] };
}

/**
 * Détection continue sur un flux en direct : une image par seconde.
 *
 * Le flux est décodé par un seul ffmpeg, et le modèle tourne sur chaque image.
 * `onPersons` n'est appelé que si l'image contient au moins une personne.
 * `signal` arrête la boucle (changement de caméra, arrêt du serveur).
 */
export async function watchLiveStream(streamUrl, { fps = 1, onPersons, onFrame, signal } = {}) {
  const session = await getSession();
  let frames = 0;
  for await (const frame of readFrames(streamUrl, fps, 0, true)) {
    if (signal?.aborted) break;
    const persons = await detectPersons(session, frame);
    frames += 1;
    if (onFrame) await onFrame(frames);
    if (persons.length > 0 && onPersons) await onPersons(persons);
  }
}

/** Écrit la vignette d'un événement et rend son nom de fichier. */
export async function writeThumbnail(event, filePath) {
  const name = `${event.cameraId}-${event.detectedAt.replace(/[:.]/g, '-')}-${event.trackId}.jpg`;
  await saveCrop(filePath, event.timeSec, event.bbox, join(DETECTIONS_DIR, name));
  return name;
}

// ── Purge des vignettes ─────────────────────────────────────────
// Une vignette garde la trace d'une personne. Au-delà de la rétention,
// on la supprime pour garder de la place sur le disque.

export const DETECTION_RETENTION_DAYS = 14;

/** Supprime les vignettes d'une caméra (toutes celles nommées `<id>-...`). */
export async function removeDetectionFiles(cameraId) {
  let names;
  try {
    names = await readdir(DETECTIONS_DIR);
  } catch {
    return { removed: 0 };
  }

  const prefix = `${cameraId}-`;
  let removed = 0;
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    try {
      await unlink(join(DETECTIONS_DIR, name));
      removed += 1;
    } catch (error) {
      logger.warn(`Suppression de la vignette ${name}: ${error.message}`);
    }
  }
  return { removed };
}

/** Supprime les vignettes plus vieilles que `maxAgeDays`. */
export async function purgeDetectionFiles() {
  const cutoff = Date.now() - DETECTION_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  let names;
  try {
    names = await readdir(DETECTIONS_DIR);
  } catch {
    return { removed: 0 };
  }

  let removed = 0;
  for (const name of names) {
    if (!name.endsWith('.jpg')) continue;
    const filePath = join(DETECTIONS_DIR, name);
    try {
      const info = await stat(filePath);
      if (info.mtimeMs >= cutoff) continue;
      await unlink(filePath);
      removed += 1;
    } catch (error) {
      logger.warn(`Purge de la vignette ${name}: ${error.message}`);
    }
  }

  return { removed };
}
