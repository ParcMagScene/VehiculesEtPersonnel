// ═══════════════════════════════════════════════════════��═══════════
// magtris.js — Logique du jeu Magtris (chargement de véhicules)
// ═══════════════════════════════════════════════════════════════════
// La grille est l'espace de chargement d'un véhicule. Les pièces sont
// des flight-cases et des poutres. Une ligne pleine est chargée et
// quitte le véhicule. Le niveau est gagné quand le nombre de lignes
// chargées atteint la capacité du véhicule.
//
// Aucun accès au DOM : tout est testable.

/** Véhicules jouables, du plus petit au plus grand. */
export const MAGTRIS_LEVELS = [
  { id: 'vl', label: 'VL', detail: 'Fourgon 4,20 m', cols: 6, rows: 10, target: 6 },
  { id: 'vl17', label: 'VL 17 m³', detail: 'Fourgon 3,5 T', cols: 7, rows: 12, target: 8 },
  { id: 'vl20', label: 'VL 20 m³', detail: 'Grand fourgon', cols: 8, rows: 12, target: 10 },
  { id: 'porteur', label: 'Porteur 19T', detail: 'Caisse 7,50 m', cols: 9, rows: 14, target: 12 },
  { id: 'semi', label: 'Semi-remorque', detail: '13,60 m', cols: 10, rows: 16, target: 14 },
];

export const MAGTRIS_LEVEL_IDS = MAGTRIS_LEVELS.map((level) => level.id);

/** @returns {object|null} */
export const findLevel = (id) => MAGTRIS_LEVELS.find((level) => level.id === id) || null;

/**
 * Pièces du jeu. `matrix` : 1 = case occupée.
 * Flight-cases : formes pleines. Poutres : longues et fines.
 */
export const MAGTRIS_PIECES = [
  { id: 'case-s', label: 'Flight-case S', tone: 'case-a', matrix: [[1, 1]] },
  {
    id: 'case-m',
    label: 'Flight-case M',
    tone: 'case-b',
    matrix: [
      [1, 1],
      [1, 1],
    ],
  },
  {
    id: 'case-l',
    label: 'Flight-case L',
    tone: 'case-c',
    matrix: [
      [1, 1, 1],
      [1, 1, 1],
    ],
  },
  { id: 'case-tall', label: 'Flight-case haut', tone: 'case-d', matrix: [[1], [1], [1]] },
  { id: 'beam-h4', label: 'Poutre 4 m', tone: 'beam-a', matrix: [[1, 1, 1, 1]] },
  { id: 'beam-v4', label: 'Poutre debout', tone: 'beam-b', matrix: [[1], [1], [1], [1]] },
  { id: 'beam-h3', label: 'Poutre 3 m', tone: 'beam-c', matrix: [[1, 1, 1]] },
  {
    id: 'beam-corner',
    label: 'Poutre en L',
    tone: 'beam-d',
    matrix: [
      [1, 0],
      [1, 1],
    ],
  },
];

/** Grille vide : `rows` lignes de `cols` cases nulles. */
export const createBoard = (cols, rows) =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));

export const cloneMatrix = (matrix) => matrix.map((row) => row.slice());

/** Quart de tour horaire. Une matrice non carrée change de dimensions. */
export const rotateMatrix = (matrix) =>
  matrix[0].map((_, index) => matrix.map((row) => row[index]).reverse());

export const pieceWidth = (matrix) => matrix[0].length;
export const pieceHeight = (matrix) => matrix.length;

/** Pièce neuve, sans position. `definition` absente = tirage aléatoire. */
export const createPiece = (definition, rand = Math.random) => {
  const source = definition || MAGTRIS_PIECES[Math.floor(rand() * MAGTRIS_PIECES.length)];
  return {
    id: source.id,
    label: source.label,
    tone: source.tone,
    matrix: cloneMatrix(source.matrix),
    x: 0,
    y: 0,
  };
};

/** Abscisse de départ : pièce centrée dans le véhicule. */
export const centeredX = (cols, matrix) => Math.max(0, Math.floor((cols - pieceWidth(matrix)) / 2));

/**
 * La pièce tient-elle à cette position ?
 * Hors grille ou case déjà prise : non.
 */
export const canPlace = (board, matrix, x, y) => {
  const rows = board.length;
  const cols = rows ? board[0].length : 0;
  for (let row = 0; row < matrix.length; row += 1) {
    for (let col = 0; col < matrix[row].length; col += 1) {
      if (!matrix[row][col]) continue;
      const boardRow = y + row;
      const boardCol = x + col;
      if (boardCol < 0 || boardCol >= cols || boardRow >= rows) return false;
      if (boardRow >= 0 && board[boardRow][boardCol]) return false;
    }
  }
  return true;
};

/** Pose la pièce sur la grille. Retourne une nouvelle grille. */
export const mergePiece = (board, piece) => {
  const next = board.map((row) => row.slice());
  piece.matrix.forEach((row, rowIndex) => {
    row.forEach((cell, colIndex) => {
      if (!cell) return;
      const boardRow = piece.y + rowIndex;
      const boardCol = piece.x + colIndex;
      if (next[boardRow] && boardCol >= 0 && boardCol < next[boardRow].length) {
        next[boardRow][boardCol] = piece.tone;
      }
    });
  });
  return next;
};

/** Retire les lignes pleines. Les lignes vides arrivent par le haut. */
export const clearFullRows = (board) => {
  const kept = board.filter((row) => row.some((cell) => !cell));
  const lines = board.length - kept.length;
  if (!lines) return { board: board.map((row) => row.slice()), lines: 0 };
  const empty = Array.from({ length: lines }, () => board[0].map(() => null));
  return { board: [...empty, ...kept], lines };
};

/** Place une pièce neuve en haut de la grille. `null` si la place manque. */
export const spawnPiece = (board, cols, piece) => {
  const x = centeredX(cols, piece.matrix);
  if (!canPlace(board, piece.matrix, x, 0)) return null;
  return { ...piece, matrix: cloneMatrix(piece.matrix), x, y: 0 };
};

/** Position la plus basse atteignable depuis `y`. */
export const dropY = (board, matrix, x, y) => {
  let target = y;
  while (canPlace(board, matrix, x, target + 1)) target += 1;
  return target;
};

/** Points d'un placement : cases posées + bonus par ligne chargée. */
export const scoreForPlacement = (piece, lines) => {
  const cells = piece.matrix.flat().filter(Boolean).length;
  return cells * 5 + lines * 100;
};

/** Le niveau est-il terminé ? */
export const isLevelDone = (rowsLoaded, level) => rowsLoaded >= level.target;

/**
 * Déblocage : le premier véhicule est ouvert, les autres s'ouvrent quand
 * le précédent est terminé.
 * @param {string[]} completedIds
 */
export const unlockedLevelIds = (completedIds = []) => {
  const done = new Set(completedIds);
  return MAGTRIS_LEVELS.filter(
    (level, index) => index === 0 || done.has(MAGTRIS_LEVELS[index - 1].id),
  ).map((level) => level.id);
};
