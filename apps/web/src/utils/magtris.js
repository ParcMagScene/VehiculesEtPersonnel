// ═══════════════════════════════════════════════════════════════════
// magtris.js — Logique du jeu Magtris (chargement de véhicules)
// ═══════════════════════════════════════════════════════════════════
// La grille est l'espace de chargement d'un véhicule vu de dessus : la
// cabine est en haut, les portes arrière en bas. Les éléments entrent
// donc par le bas et montent vers la cabine. Une ligne pleine reste
// chargée dans le véhicule ; quand plus aucun élément du quai ne peut
// entrer, les cases vides coûtent des points.
//
// Les éléments attendent sur un quai, collé aux portes arrière (voir
// `createQuai`). Le joueur choisit celui qu'il pousse dans le véhicule.
// La partie est gagnée quand assez de lignes sont chargées avant le
// départ du véhicule (`timeLimit`).
//
// Aucun accès au DOM : tout est testable.

/** Véhicules jouables, du plus petit au plus grand. */
export const MAGTRIS_LEVELS = [
  {
    id: 'vl',
    label: 'VL',
    detail: 'Fourgon 4,20 m',
    cols: 6,
    rows: 10,
    target: 6,
    timeLimit: 150,
    cab: 'van',
  },
  {
    id: 'vl17',
    label: 'VL 17 m³',
    detail: 'Fourgon 3,5 T',
    cols: 7,
    rows: 12,
    target: 8,
    timeLimit: 165,
    cab: 'van',
  },
  {
    id: 'vl20',
    label: 'VL 20 m³',
    detail: 'Grand fourgon',
    cols: 8,
    rows: 12,
    target: 10,
    timeLimit: 175,
    cab: 'van',
  },
  {
    id: 'porteur',
    label: 'Porteur 19T',
    detail: 'Caisse 7,50 m',
    cols: 9,
    rows: 14,
    target: 12,
    timeLimit: 190,
    cab: 'truck',
  },
  {
    id: 'semi',
    label: 'Semi-remorque',
    detail: '13,60 m',
    cols: 10,
    rows: 16,
    target: 14,
    timeLimit: 200,
    cab: 'semi',
  },
];

export const MAGTRIS_LEVEL_IDS = MAGTRIS_LEVELS.map((level) => level.id);

/** @returns {object|null} */
export const findLevel = (id) => MAGTRIS_LEVELS.find((level) => level.id === id) || null;

/**
 * Secondes accordées par ligne à charger. Elle baisse quand la
 * difficulté monte, même si le temps total augmente.
 */
export const secondsPerLine = (level) =>
  level ? Math.round((level.timeLimit / level.target) * 10) / 10 : 0;

/**
 * Éléments chargés. `matrix` : 1 = case occupée.
 *   - `case`  : flight-case en bois (rectangle ou carré, vue de dessus).
 *   - `beam`  : poutre alu de pont (longue et fine).
 */
export const MAGTRIS_PIECES = [
  { id: 'case-s', label: 'Flight-case S', kind: 'case', tone: 'case-a', matrix: [[1, 1]] },
  {
    id: 'case-m',
    label: 'Flight-case M',
    kind: 'case',
    tone: 'case-b',
    matrix: [
      [1, 1],
      [1, 1],
    ],
  },
  {
    id: 'case-l',
    label: 'Flight-case L',
    kind: 'case',
    tone: 'case-c',
    matrix: [
      [1, 1, 1],
      [1, 1, 1],
    ],
  },
  {
    id: 'case-tall',
    label: 'Flight-case haut',
    kind: 'case',
    tone: 'case-d',
    matrix: [[1], [1], [1]],
  },
  { id: 'beam-h4', label: 'Poutre alu 4 m', kind: 'beam', tone: 'beam-a', matrix: [[1, 1, 1, 1]] },
  {
    id: 'beam-v4',
    label: 'Poutre debout',
    kind: 'beam',
    tone: 'beam-b',
    matrix: [[1], [1], [1], [1]],
  },
  { id: 'beam-h3', label: 'Poutre alu 3 m', kind: 'beam', tone: 'beam-c', matrix: [[1, 1, 1]] },
  {
    id: 'beam-corner',
    label: 'Poutre alu en L',
    kind: 'beam',
    tone: 'beam-d',
    matrix: [
      [1, 0],
      [1, 1],
    ],
  },
  {
    id: 'beam-t',
    label: 'Poutre alu en T',
    kind: 'beam',
    tone: 'beam-c',
    matrix: [
      [1, 1, 1],
      [0, 1, 0],
    ],
  },
  {
    id: 'beam-plus',
    label: 'Poutre alu en croix',
    kind: 'beam',
    tone: 'beam-b',
    matrix: [
      [0, 1, 0],
      [1, 1, 1],
      [0, 1, 0],
    ],
  },
];

let uidCounter = 0;

/** Identifiant unique : sert à dessiner un élément d'un seul tenant. */
const nextUid = () => {
  uidCounter += 1;
  return uidCounter;
};

/** Grille vide : `rows` lignes de `cols` cases nulles. */
export const createBoard = (cols, rows) =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));

export const cloneMatrix = (matrix) => matrix.map((row) => row.slice());

/** Quart de tour horaire. Une matrice non carrée change de dimensions. */
export const rotateMatrix = (matrix) =>
  matrix[0].map((_, index) => matrix.map((row) => row[index]).reverse());

export const pieceWidth = (matrix) => matrix[0].length;
export const pieceHeight = (matrix) => matrix.length;

/** Élément neuf, sans position. `definition` absente = tirage aléatoire. */
export const createPiece = (definition, rand = Math.random) => {
  const source = definition || MAGTRIS_PIECES[Math.floor(rand() * MAGTRIS_PIECES.length)];
  return {
    uid: nextUid(),
    id: source.id,
    label: source.label,
    kind: source.kind,
    tone: source.tone,
    matrix: cloneMatrix(source.matrix),
    x: 0,
    y: 0,
  };
};

/** Abscisse de départ : élément centré dans le véhicule. */
export const centeredX = (cols, matrix) => Math.max(0, Math.floor((cols - pieceWidth(matrix)) / 2));

/**
 * L'élément tient-il à cette position ?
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
      if (boardCol < 0 || boardCol >= cols || boardRow >= rows || boardRow < 0) return false;
      if (board[boardRow][boardCol]) return false;
    }
  }
  return true;
};

/** Pose l'élément sur la grille. Retourne une nouvelle grille. */
export const mergePiece = (board, piece) => {
  const next = board.map((row) => row.slice());
  const cell = { tone: piece.tone, kind: piece.kind, uid: piece.uid };
  piece.matrix.forEach((row, rowIndex) => {
    row.forEach((value, colIndex) => {
      if (!value) return;
      const boardRow = piece.y + rowIndex;
      const boardCol = piece.x + colIndex;
      if (next[boardRow] && boardCol >= 0 && boardCol < next[boardRow].length) {
        next[boardRow][boardCol] = cell;
      }
    });
  });
  return next;
};

/** Une ligne est pleine quand toutes ses cases sont prises. */
export const isFullRow = (row) => row.length > 0 && row.every((cell) => Boolean(cell));

/** Lignes chargées : les lignes pleines restent dans le véhicule. */
export const countFullRows = (board) =>
  board.reduce((total, row) => total + (isFullRow(row) ? 1 : 0), 0);

/** Cases encore vides dans le véhicule. */
export const countEmptyCells = (board) =>
  board.reduce((total, row) => total + row.filter((cell) => !cell).length, 0);

/** Points retirés pour chaque case vide quand le véhicule est plein. */
export const EMPTY_CELL_PENALTY = 10;

/**
 * Sanction de fin de manche : chaque case vide coûte des points.
 * Le total ne descend pas sous zéro.
 */
export const penalizeEmptyCells = (score, board) => {
  const emptyCells = countEmptyCells(board);
  const penalty = emptyCells * EMPTY_CELL_PENALTY;
  return { emptyCells, penalty, score: Math.max(0, (Number(score) || 0) - penalty) };
};

/** Un élément peut-il encore entrer par les portes arrière ? */
export const canEnterFromQuai = (board, matrix) => {
  if (!Array.isArray(board) || board.length === 0) return false;
  const y = board.length - pieceHeight(matrix);
  if (y < 0) return false;
  return Array.from({ length: board[0].length }, (_, x) => canPlace(board, matrix, x, y)).some(
    Boolean,
  );
};

/**
 * Place un élément neuf devant les portes arrière (en bas de la grille).
 * La position centrée est essayée d'abord, puis les autres colonnes.
 * `null` si la place manque partout.
 */
export const spawnPiece = (board, cols, piece) => {
  const y = board.length - pieceHeight(piece.matrix);
  if (y < 0) return null;
  const start = centeredX(cols, piece.matrix);
  const columns = [start, ...Array.from({ length: cols }, (_, x) => x).filter((x) => x !== start)];
  const x = columns.find((col) => canPlace(board, piece.matrix, col, y));
  if (x === undefined) return null;
  return { ...piece, matrix: cloneMatrix(piece.matrix), x, y };
};

/** Position la plus avancée vers la cabine, atteignable depuis `y`. */
export const pushY = (board, matrix, x, y) => {
  let target = y;
  while (canPlace(board, matrix, x, target - 1)) target -= 1;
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
 * Regroupe les cases par élément : un rectangle par flight-case ou poutre.
 * Sert à dessiner chaque élément d'un seul tenant (contour, traverses).
 * @returns {Array<{uid:number, tone:string, kind:string, x:number, y:number, w:number, h:number, cells:number[][]}>}
 */
export const groupPieces = (board) => {
  const groups = new Map();
  board.forEach((row, rowIndex) => {
    row.forEach((cell, colIndex) => {
      if (!cell || !cell.uid) return;
      const group = groups.get(cell.uid) || {
        uid: cell.uid,
        tone: cell.tone,
        kind: cell.kind,
        x: colIndex,
        y: rowIndex,
        right: colIndex,
        bottom: rowIndex,
        cells: [],
      };
      group.cells.push([colIndex, rowIndex]);
      group.x = Math.min(group.x, colIndex);
      group.y = Math.min(group.y, rowIndex);
      group.right = Math.max(group.right, colIndex);
      group.bottom = Math.max(group.bottom, rowIndex);
      groups.set(cell.uid, group);
    });
  });
  return [...groups.values()].map(({ right, bottom, ...group }) => ({
    ...group,
    w: right - group.x + 1,
    h: bottom - group.y + 1,
  }));
};

// ─── Quai : les techniciens amènent les éléments un par un ───────────

/** Nombre d'éléments visibles sur le quai. */
export const QUAI_SIZE = 3;

/** Remplit un quai vide. */
export const createQuai = (size = QUAI_SIZE, rand = Math.random) =>
  Array.from({ length: size }, () => createPiece(null, rand));

/**
 * Le joueur pousse l'élément choisi dans le véhicule. Le technicien en
 * amène un autre à la place.
 * @returns {{ piece: object|null, quai: object[] }}
 */
export const takeFromQuai = (quai, index, rand = Math.random) => {
  if (!Array.isArray(quai) || index < 0 || index >= quai.length) return { piece: null, quai };
  const piece = quai[index];
  const next = quai.slice();
  next[index] = createPiece(null, rand);
  return { piece, quai: next };
};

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
