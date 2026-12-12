// Zoom d'une détection : la boîte du modèle (carré de 640 px) est ramenée
// dans l'image d'origine, pour recadrer sans passer par ce carré.
import test from 'node:test';
import assert from 'node:assert/strict';

import { zoomCropBox } from '../apps/api/videoDetections.js';

test('image déjà carrée : seuls les 8 px de marge comptent', () => {
  const box = zoomCropBox([100, 100, 100, 100], 640, 640);
  assert.deepEqual(box, { x: 92, y: 92, w: 116, h: 116 });
});

test('archive 352x288 : la boîte revient à la taille réelle', () => {
  const box = zoomCropBox([100, 200, 120, 300], 352, 288);
  assert.deepEqual(box, { x: 51, y: 74, w: 75, h: 174 });
});

test('archive 352x288 : la boîte reste dans l image', () => {
  const box = zoomCropBox([0, 0, 640, 640], 352, 288);
  assert.equal(box.x, 0);
  assert.equal(box.y, 0);
  assert.equal(box.w, 352);
  assert.equal(box.h, 288);
});

test('boîte au bord haut : pas de coordonnée négative', () => {
  const box = zoomCropBox([-50, -80, 40, 40], 352, 288);
  assert.equal(box.x, 0);
  assert.equal(box.y, 0);
  assert.ok(box.w >= 1 && box.h >= 1);
});

test('entrée illisible : null au lieu d une erreur', () => {
  assert.equal(zoomCropBox(null, 352, 288), null);
  assert.equal(zoomCropBox([1, 2], 352, 288), null);
  assert.equal(zoomCropBox(['a', 'b', 'c', 'd'], 352, 288), null);
  assert.equal(zoomCropBox([1, 2, 3, 4], 0, 0), null);
});

test('image 1080p : la boîte garde ses proportions', () => {
  const box = zoomCropBox([0, 227, 640, 185], 1920, 1080);
  // Carré de 640 px : 1080p tient en 640x360, centré à 140 px du haut.
  assert.equal(box.x, 0);
  assert.equal(box.y, 237);
  assert.equal(box.w, 1920);
  assert.equal(box.h, 603);
});

// Largeur rendue : le curseur d'agrandissement doit garder un effet visible.
import { zoomOutputWidth } from '../apps/api/videoDetections.js';

test('petite découpe : chaque cran agrandit encore l image', () => {
  const widths = [1, 2, 3, 4, 5, 6].map((scale) => zoomOutputWidth(24, scale));
  assert.deepEqual(widths, [120, 240, 360, 480, 600, 720]);
});

test('grande découpe : la taille réelle est multipliée', () => {
  assert.equal(zoomOutputWidth(300, 2), 600);
  assert.equal(zoomOutputWidth(300, 6), 1080); // plafond
});

test('largeur illisible : zéro au lieu d une erreur', () => {
  assert.equal(zoomOutputWidth(0, 3), 0);
  assert.equal(zoomOutputWidth(-5, 3), 0);
  assert.equal(zoomOutputWidth('a', 3), 0);
});
