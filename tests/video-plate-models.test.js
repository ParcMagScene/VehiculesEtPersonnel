// Plaques : tuiles, boîtes, lecture des caractères et découpes.
import assert from 'node:assert/strict';
import test from 'node:test';

import { jpegSize } from '../apps/api/videoPlateReader.js';
import {
  OCR_ALPHABET,
  OCR_HEIGHT,
  OCR_WIDTH,
  boxIou,
  decodePlate,
  detectorTensor,
  expandBox,
  mergeBoxes,
  ocrTensor,
  selectPlateBoxes,
  tileRects,
} from '../apps/api/videoPlateModels.js';

test('tuiles : 2 × 2 sur une image 1080p, avec recouvrement', () => {
  const rects = tileRects(1920, 1080);
  assert.equal(rects.length, 4);
  assert.equal(rects[0].x, 0);
  assert.equal(rects[0].y, 0);
  assert.ok(rects[0].w >= 960);
  const last = rects[3];
  assert.equal(last.x + last.w, 1920);
  assert.equal(last.y + last.h, 1080);
  // Deux tuiles voisines se chevauchent.
  assert.ok(rects[0].x + rects[0].w > rects[1].x);
});

test('tuiles : une seule tuile si l image est petite', () => {
  const rects = tileRects(8, 8, { cols: 2, rows: 2 });
  assert.equal(rects.length, 0);
  assert.equal(tileRects(64, 64, { cols: 1, rows: 1 }).length, 1);
});

test('boîtes : seuil appliqué, centre converti en coins', () => {
  const scores = [0.9, 0.2, 0.5];
  const boxes = [0.5, 0.5, 0.2, 0.1, 0.1, 0.1, 0.05, 0.05, 0.3, 0.3, 0.2, 0.1];
  const found = selectPlateBoxes(scores, boxes, { threshold: 0.4 });
  assert.equal(found.length, 2);
  assert.equal(found[0].score, 0.9);
  assert.deepEqual(found[0].box, { x1: 0.4, y1: 0.45, x2: 0.6, y2: 0.55 });
});

test('boîtes : doublons fusionnés, meilleures gardées', () => {
  const near = { x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.2 };
  const same = { x1: 0.11, y1: 0.1, x2: 0.31, y2: 0.2 };
  const other = { x1: 0.6, y1: 0.6, x2: 0.8, y2: 0.7 };
  assert.ok(boxIou(near, same) > 0.5);
  assert.equal(boxIou(near, other), 0);
  const kept = mergeBoxes([
    { score: 0.5, box: near },
    { score: 0.9, box: same },
    { score: 0.7, box: other },
  ]);
  assert.equal(kept.length, 2);
  assert.equal(kept[0].score, 0.9);
  assert.equal(kept[1].score, 0.7);
  assert.equal(
    mergeBoxes(
      [
        { score: 0.9, box: near },
        { score: 0.8, box: other },
      ],
      { max: 1 },
    ).length,
    1,
  );
});

test('lecture : meilleure case de chaque position, arrêt à la case vide', () => {
  const size = OCR_ALPHABET.length;
  const letter = (char) => OCR_ALPHABET.indexOf(char);
  const values = new Float32Array(size * 9);
  // AB123CD puis case vide.
  const expected = 'AB123CD';
  for (let slot = 0; slot < 9; slot += 1) {
    const char = expected[slot] || '_';
    values[slot * size + letter(char)] = 0.9;
    values[slot * size + letter('0')] = 0.05;
  }
  const reading = decodePlate(values);
  assert.equal(reading.text, 'AB123CD');
  assert.ok(reading.score > 0.85);
  assert.deepEqual(decodePlate(null), { text: '', score: 0 });
});

test('découpe : marge autour de la plaque, bornée à l image', () => {
  const box = expandBox({ x1: 0.5, y1: 0.5, x2: 0.6, y2: 0.55 }, 1000, 500, 0.1);
  assert.equal(box.x, 490);
  assert.equal(box.y, 247);
  assert.equal(box.w, 120);
  assert.equal(box.h, 31);
  const edge = expandBox({ x1: 0, y1: 0, x2: 0.1, y2: 0.1 }, 1000, 500, 0.5);
  assert.equal(edge.x, 0);
  assert.equal(edge.y, 0);
});

test('tensions du détecteur : 640 × 640 RVB entre 0 et 1', () => {
  const rgb = Buffer.alloc(4 * 2 * 3, 255);
  const tensor = detectorTensor(rgb, 4, 2, { x: 0, y: 0, w: 4, h: 2 });
  assert.equal(tensor.length, 640 * 640 * 3);
  assert.equal(tensor[0], 1);
  assert.equal(tensor[640 * 640], 1);
});

test('tension du lecteur : gris 140 × 70', () => {
  const rgb = Buffer.alloc(4 * 2 * 3);
  rgb[0] = 255; // rouge pur
  const tensor = ocrTensor(rgb, 4, 2, { x: 0, y: 0, w: 4, h: 2 });
  assert.equal(tensor.length, OCR_WIDTH * OCR_HEIGHT);
  assert.equal(tensor[0], Math.round(0.299 * 255));
});

test('taille JPEG : lue dans l en-tête', () => {
  const jpeg = Buffer.from([
    0xff,
    0xd8, // début d'image
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00, // segment sans intérêt
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    0x04,
    0x38,
    0x07,
    0x80,
    0x03, // entête de trame
    0x01,
    0x01,
    0x11,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
  assert.deepEqual(jpegSize(jpeg), { width: 1920, height: 1080 });
  assert.equal(jpegSize(Buffer.from('pas une image')), null);
});
