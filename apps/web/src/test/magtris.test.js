// Test — logique du jeu Magtris (grille, elements, quai, chargement).
import { describe, expect, it } from 'vitest';

import {
  canEnterFromQuai,
  canPlace,
  centeredX,
  countEmptyCells,
  countFullRows,
  createBoard,
  createPiece,
  createQuai,
  EMPTY_CELL_PENALTY,
  findLevel,
  groupPieces,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  penalizeEmptyCells,
  pushY,
  QUAI_SIZE,
  rotateMatrix,
  scoreForPlacement,
  secondsPerLine,
  spawnPiece,
  takeFromQuai,
  unlockedLevelIds,
} from '../utils/magtris';

const casePiece = (matrix = [[1, 1]]) =>
  createPiece({ id: 'test', label: 'test', kind: 'case', tone: 'case-a', matrix });

const beamPiece = () =>
  createPiece({ id: 'beam', label: 'beam', kind: 'beam', tone: 'beam-a', matrix: [[1, 1, 1, 1]] });

describe('magtris — plateau', () => {
  it('cree une grille vide aux bonnes dimensions', () => {
    const board = createBoard(6, 10);

    expect(board).toHaveLength(10);
    expect(board[0]).toHaveLength(6);
    expect(board.flat().every((cell) => cell === null)).toBe(true);
  });

  it('pose un element sur la grille', () => {
    const piece = { ...casePiece(), x: 2, y: 1 };
    const board = mergePiece(createBoard(4, 4), piece);

    expect(board[1][2]).toMatchObject({ tone: 'case-a', kind: 'case', uid: piece.uid });
    expect(board[1][3]).toMatchObject({ tone: 'case-a' });
    expect(board[1][0]).toBeNull();
  });

  it('garde chaque element identifiable apres la pose', () => {
    const first = mergePiece(createBoard(4, 4), { ...casePiece(), x: 0, y: 3 });
    const second = mergePiece(first, { ...casePiece([[1]]), x: 3, y: 3 });

    expect(first[3][0].uid).not.toBe(second[3][3].uid);
  });
});

describe('magtris — elements', () => {
  it('tourne une poutre couchee en poutre debout', () => {
    expect(rotateMatrix([[1, 1, 1, 1]])).toEqual([[1], [1], [1], [1]]);
  });

  it('garde un flight-case carre identique apres rotation', () => {
    const square = [
      [1, 1],
      [1, 1],
    ];

    expect(rotateMatrix(square)).toEqual(square);
  });

  it('distingue les flight-cases des poutres alu', () => {
    expect(casePiece().kind).toBe('case');
    expect(beamPiece().kind).toBe('beam');
  });

  it('centre l element dans le vehicule', () => {
    expect(centeredX(6, [[1, 1]])).toBe(2);
    expect(centeredX(6, [[1, 1, 1, 1]])).toBe(1);
  });

  it('refuse une position hors du vehicule', () => {
    const board = createBoard(6, 10);

    expect(canPlace(board, [[1, 1]], 5, 0)).toBe(false);
    expect(canPlace(board, [[1, 1]], 4, 0)).toBe(true);
    expect(canPlace(board, [[1]], 0, 10)).toBe(false);
  });

  it('refuse une position sur un element deja charge', () => {
    const board = createBoard(4, 4);
    board[3][0] = { tone: 'case-a', kind: 'case', uid: 1 };

    expect(canPlace(board, [[1]], 0, 3)).toBe(false);
  });

  it('fait entrer l element neuf par les portes arriere', () => {
    const piece = casePiece();
    const empty = createBoard(6, 6);

    expect(spawnPiece(empty, 6, piece)).toMatchObject({ x: 2, y: 5 });
  });

  it('essaie une autre colonne si le centre est pris', () => {
    const board = createBoard(5, 4);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[3][2] = cell;
    board[3][3] = cell;

    expect(spawnPiece(board, 5, casePiece())).toMatchObject({ x: 0, y: 3 });
  });

  it('renvoie null quand les portes arriere sont bouchees', () => {
    const piece = casePiece();
    const board = createBoard(6, 6);
    board[5] = board[5].map(() => ({ tone: 'case-a', kind: 'case', uid: 9 }));

    expect(spawnPiece(board, 6, piece)).toBeNull();
  });

  it('avance l element vers la cabine et s arrete contre un obstacle', () => {
    const board = createBoard(3, 6);
    const cell = { tone: 'case-a', kind: 'case', uid: 5 };
    board[2] = [cell, cell, cell];

    expect(pushY(board, [[1]], 0, 5)).toBe(3);
    expect(pushY(createBoard(3, 6), [[1]], 0, 5)).toBe(0);
  });
});

describe('magtris — dessin des elements', () => {
  it('regroupe les cases d un meme element en un rectangle', () => {
    const board = mergePiece(createBoard(6, 6), { ...beamPiece(), x: 1, y: 5 });
    const groups = groupPieces(board);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ x: 1, y: 5, w: 4, h: 1, kind: 'beam' });
    expect(groups[0].cells).toHaveLength(4);
  });

  it('donne un rectangle par element pose', () => {
    const first = mergePiece(createBoard(6, 6), { ...casePiece(), x: 0, y: 5 });
    const board = mergePiece(first, { ...casePiece(), x: 3, y: 4 });

    expect(groupPieces(board)).toHaveLength(2);
  });
});

describe('magtris — quai', () => {
  it('remplit le quai de trois elements', () => {
    const quai = createQuai(undefined, () => 0.1);

    expect(quai).toHaveLength(QUAI_SIZE);
    expect(quai.every((element) => element.uid)).toBe(true);
  });

  it('sort l element choisi et en apporte un autre', () => {
    const quai = createQuai();
    const chosen = quai[1];
    const { piece, quai: next } = takeFromQuai(quai, 1);

    expect(piece).toBe(chosen);
    expect(next).toHaveLength(QUAI_SIZE);
    expect(next[1].uid).not.toBe(chosen.uid);
    expect(next[0]).toBe(quai[0]);
  });

  it('ignore un choix hors du quai', () => {
    const quai = createQuai();

    expect(takeFromQuai(quai, 9).piece).toBeNull();
  });
});

describe('magtris — chargement', () => {
  it('garde une ligne pleine dans le vehicule', () => {
    const board = createBoard(3, 3);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[2] = [cell, cell, cell];
    board[1][0] = { tone: 'beam-a', kind: 'beam', uid: 2 };

    expect(countFullRows(board)).toBe(1);
    expect(countFullRows(createBoard(3, 3))).toBe(0);
  });

  it('compte les cases vides du vehicule', () => {
    const board = createBoard(3, 3);
    board[2][0] = { tone: 'case-a', kind: 'case', uid: 1 };

    expect(countEmptyCells(board)).toBe(8);
  });

  it('sanctionne les cases vides quand le vehicule est plein', () => {
    const board = createBoard(3, 3);
    board[2][0] = { tone: 'case-a', kind: 'case', uid: 1 };

    const sanction = penalizeEmptyCells(200, board);

    expect(sanction.emptyCells).toBe(8);
    expect(sanction.penalty).toBe(8 * EMPTY_CELL_PENALTY);
    expect(sanction.score).toBe(200 - 8 * EMPTY_CELL_PENALTY);
    expect(penalizeEmptyCells(10, board).score).toBe(0);
  });

  it('sait si un element du quai peut encore entrer par les portes', () => {
    const board = createBoard(3, 3);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[2] = [cell, cell, null];

    expect(canEnterFromQuai(board, [[1]])).toBe(true);
    expect(canEnterFromQuai(board, [[1, 1]])).toBe(false);
    board[2][2] = cell;
    expect(canEnterFromQuai(board, [[1]])).toBe(false);
  });

  it('compte les points du placement et des lignes', () => {
    const piece = casePiece();

    expect(scoreForPlacement(piece, 0)).toBe(10);
    expect(scoreForPlacement(piece, 2)).toBe(210);
  });

  it('termine le niveau quand le vehicule est plein', () => {
    const level = findLevel('vl');

    expect(isLevelDone(level.target - 1, level)).toBe(false);
    expect(isLevelDone(level.target, level)).toBe(true);
  });
});

describe('magtris — compte a rebours', () => {
  it('donne un temps limite a chaque vehicule', () => {
    MAGTRIS_LEVELS.forEach((level) => {
      expect(level.timeLimit).toBeGreaterThan(0);
    });
  });

  it('laisse moins de secondes par ligne quand la difficulte monte', () => {
    const perLine = MAGTRIS_LEVELS.map((level) => secondsPerLine(level));

    perLine.slice(1).forEach((value, index) => {
      expect(value).toBeLessThan(perLine[index]);
    });
  });

  it('donne une cabine a chaque vehicule', () => {
    MAGTRIS_LEVELS.forEach((level) => {
      expect(['van', 'truck', 'semi']).toContain(level.cab);
    });
  });
});

describe('magtris — progression', () => {
  it('ouvre le premier vehicule puis le suivant quand le precedent est fini', () => {
    expect(unlockedLevelIds([])).toEqual(['vl']);
    expect(unlockedLevelIds(['vl'])).toEqual(['vl', 'vl17']);
    expect(unlockedLevelIds(['vl', 'vl17'])).toEqual(['vl', 'vl17', 'vl20']);
  });

  it('propose les cinq vehicules demandes', () => {
    expect(MAGTRIS_LEVELS.map((level) => level.label)).toEqual([
      'VL',
      'VL 17 m³',
      'VL 20 m³',
      'Porteur 19T',
      'Semi-remorque',
    ]);
  });
});
