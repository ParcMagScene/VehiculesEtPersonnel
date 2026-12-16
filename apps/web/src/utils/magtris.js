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

/** Technicien coincé dans le sas : une seule case, poussable comme un élément. */
export const STUCK_WORKER = {
  id: 'worker-stuck',
  label: 'Technicien coincé',
  kind: 'worker',
  tone: 'worker',
  matrix: [[1]],
};

/** Probabilité qu'un technicien entre seul dans le camion après une pose. */
export const STUCK_WORKER_CHANCE = 0.1;

/** Bonus de score par technicien écrasé, en pourcentage du score final. */
export const CRUSH_BONUS_PERCENT = 25;

/** Plafond du bonus d'écrasement, en pourcentage du score final. */
export const MAX_CRUSH_BONUS_PERCENT = 100;

/** Pourcentage de bonus gagné avec un nombre de techniciens écrasés. */
export const crushBonusPercent = (count = 0) =>
  Math.min(
    MAX_CRUSH_BONUS_PERCENT,
    Math.max(0, Math.floor(Number(count) || 0)) * CRUSH_BONUS_PERCENT,
  );

/** Applique le bonus d'écrasement au score final. */
export const applyCrushBonus = (score, count = 0) => {
  const baseScore = Math.max(0, Math.round(Number(score) || 0));
  const bonusPercent = crushBonusPercent(count);
  const bonusPoints = Math.round((baseScore * bonusPercent) / 100);
  return { baseScore, bonusPercent, bonusPoints, score: baseScore + bonusPoints };
};

let uidCounter = 0;

/** Identifiant unique : sert à dessiner un élément d'un seul tenant. */
const nextUid = () => {
  uidCounter += 1;
  return uidCounter;
};

/** Relève le compteur : aucun nouvel element ne reutilise un uid deja pris. */
export const syncUidCounter = (uids = []) => {
  for (const value of Array.isArray(uids) ? uids : []) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > uidCounter) uidCounter = Math.floor(numeric);
  }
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

/** Colonne libre au fond du véhicule (ligne du haut), choisie au hasard. */
export const pickFondColumn = (board, rand = Math.random) => {
  if (!Array.isArray(board) || board.length === 0) return -1;
  const top = board[0] || [];
  const free = [];
  for (let col = 0; col < top.length; col += 1) {
    if (!top[col]) free.push(col);
  }
  if (free.length === 0) return -1;
  return free[Math.min(free.length - 1, Math.floor(rand() * free.length))];
};

/** Case de technicien coincé, prête à poser sur la grille. */
export const createStuckWorkerCell = () => {
  const worker = createPiece(STUCK_WORKER);
  return { tone: worker.tone, kind: worker.kind, uid: worker.uid };
};

/**
 * L'élément tient-il à cette position ?
 * Hors grille ou case déjà prise : non.
 */
export const isWorkerCell = (cell) => Boolean(cell && cell.kind === 'worker');

export const canPlace = (board, matrix, x, y, ignoreWorkers = false) => {
  const rows = board.length;
  const cols = rows ? board[0].length : 0;
  for (let row = 0; row < matrix.length; row += 1) {
    for (let col = 0; col < matrix[row].length; col += 1) {
      if (!matrix[row][col]) continue;
      const boardRow = y + row;
      const boardCol = x + col;
      if (boardCol < 0 || boardCol >= cols || boardRow >= rows || boardRow < 0) return false;
      const existing = board[boardRow][boardCol];
      if (existing && !(ignoreWorkers && isWorkerCell(existing))) return false;
    }
  }
  return true;
};

/** Position la plus avancée vers la cabine (au fond), atteignable depuis `y`. */
export const pushY = (board, matrix, x, y, ignoreWorkers = false) => {
  let target = y;
  while (canPlace(board, matrix, x, target - 1, ignoreWorkers)) target -= 1;
  return target;
};

/** Cases de techniciens coincés recouvertes par un élément à cette position. */
export const workerCellsAt = (board, matrix, x, y) => {
  const hits = [];
  matrix.forEach((row, rowIndex) => {
    row.forEach((value, colIndex) => {
      if (!value) return;
      const boardRow = y + rowIndex;
      const boardCol = x + colIndex;
      const cell = board[boardRow]?.[boardCol];
      if (isWorkerCell(cell)) hits.push({ x: boardCol, y: boardRow, uid: cell.uid });
    });
  });
  return hits;
};

/** Retire du plateau les techniciens écrasés. */
export const removeWorkers = (board, cells = []) => {
  const next = board.map((row) => row.slice());
  for (const { x, y } of cells) {
    if (isWorkerCell(next[y]?.[x])) next[y][x] = null;
  }
  return next;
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

/** Un élément peut-il encore entrer par les portes arrière, dans une rotation ? */
export const canEnterFromQuai = (board, matrix, ignoreWorkers = false) => {
  if (!Array.isArray(board) || board.length === 0) return false;
  if (!Array.isArray(matrix) || matrix.length === 0 || !matrix[0]?.length) return false;
  let rotated = matrix;
  for (let turn = 0; turn < 4; turn += 1) {
    const height = pieceHeight(rotated);
    if (height <= board.length) {
      const y = board.length - height;
      if (
        Array.from({ length: board[0].length }, (_, x) =>
          canPlace(board, rotated, x, y, ignoreWorkers),
        ).some(Boolean)
      ) {
        return true;
      }
    }
    rotated = rotateMatrix(rotated);
  }
  return false;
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

/** Invitations reçues d'un autre joueur et encore en attente. */
export const pendingGuestInvites = (matches, userId) =>
  (Array.isArray(matches) ? matches : []).filter(
    (item) => item && item.guestId === userId && item.status === 'pending',
  );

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

// ─── Clavier et accessibilité ─────────────────────────────────────

const NON_GAME_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** Vrai si la cible est un champ où le clavier doit rester au navigateur. */
const isEditableTarget = (target) =>
  Boolean(
    target &&
    (target.isContentEditable || NON_GAME_TAGS.has(String(target.tagName || '').toUpperCase())),
  );

/** Vrai si la cible est un bouton ou un lien qui réagit à Espace. */
const isActivatableTarget = (target) =>
  Boolean(
    target &&
    typeof target.closest === 'function' &&
    target.closest('button, a[href], [role="button"], [role="link"], [role="tab"]'),
  );

/**
 * Traduit une touche du clavier en action du jeu.
 * Renvoie null si la touche ne doit pas être interceptée.
 */
export const keyboardActionFor = (event) => {
  if (!event || event.defaultPrevented) return null;
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isEditableTarget(event.target)) return null;
  const key = event.key;
  if (key === ' ' || key === 'Spacebar') {
    if (isActivatableTarget(event.target)) return null;
    return event.repeat ? null : 'push';
  }
  if (key === 'Enter') return null;
  if (key === 'ArrowLeft') return 'left';
  if (key === 'ArrowRight') return 'right';
  if (key === 'ArrowUp') return event.repeat ? null : 'rotate';
  if (key === 'ArrowDown') return event.repeat ? null : 'push';
  if (key === 'Escape' || key === 'p' || key === 'P') {
    return event.repeat ? null : 'toggle-pause';
  }
  return null;
};

/** Libellé accessible d'un élément du quai. */
export const quaiItemLabel = (element) =>
  element?.kind === 'worker'
    ? 'Pousser le technicien coincé dans le camion'
    : `Charger ${element?.label || 'un élément'}`;

/** Description accessible du chargement en cours. */
export const cargoAriaLabel = ({ rowsLoaded = 0, target = 0, score = 0 } = {}) => {
  const rows = Math.max(0, Math.floor(Number(rowsLoaded) || 0));
  const total = Math.max(0, Math.floor(Number(target) || 0));
  const points = Math.max(0, Math.round(Number(score) || 0));
  return `Espace de chargement : ${rows} ligne${rows === 1 ? '' : 's'} sur ${total}, score ${points} points`;
};

// ─── Minuteurs qui se figent pendant la pause ───────────────────────

/**
 * Crée des minuteurs qui peuvent être figés pendant une pause.
 * À la reprise, chaque minuteur repart avec le temps qu'il lui restait.
 */
export const createPausableTimers = () => {
  const timers = new Set();
  let isPaused = false;

  const arm = (entry) => {
    entry.startedAt = Date.now();
    entry.handle = setTimeout(
      () => {
        timers.delete(entry);
        entry.callback();
      },
      Math.max(0, entry.remaining),
    );
  };

  const schedule = (callback, delay) => {
    const entry = {
      callback,
      remaining: Math.max(0, Number(delay) || 0),
      startedAt: 0,
      handle: null,
    };
    timers.add(entry);
    if (!isPaused) arm(entry);
  };

  const wait = (delay) =>
    new Promise((resolve) => {
      schedule(resolve, delay);
    });

  const cancelAll = () => {
    for (const entry of timers) {
      if (entry.handle !== null) clearTimeout(entry.handle);
    }
    timers.clear();
  };

  const setPaused = (paused) => {
    if (paused === isPaused) return;
    isPaused = paused;
    for (const entry of timers) {
      if (paused) {
        if (entry.handle === null) continue;
        clearTimeout(entry.handle);
        entry.handle = null;
        entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt));
      } else if (entry.handle === null) {
        arm(entry);
      }
    }
  };

  return { schedule, wait, cancelAll, setPaused };
};
