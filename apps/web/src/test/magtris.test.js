// Test — logique du jeu Magtris (grille, pièces, chargement).
import { describe, expect, it } from 'vitest';

import {
  canPlace,
  centeredX,
  clearFullRows,
  createBoard,
  createPiece,
  dropY,
  findLevel,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  rotateMatrix,
  scoreForPlacement,
  spawnPiece,
  unlockedLevelIds,
} from '../utils/magtris';

describe('magtris — plateau', () => {
  it('crée une grille vide aux bonnes dimensions', () => {
    const board = createBoard(6, 10);

    expect(board).toHaveLength(10);
    expect(board[0]).toHaveLength(6);
    expect(board.flat().every((cell) => cell === null)).toBe(true);
  });

  it('pose une pièce sur la grille', () => {
    const piece = {
      ...createPiece({ id: 'test', label: 't', tone: 'case-a', matrix: [[1, 1]] }),
      x: 2,
      y: 1,
    };
    const board = mergePiece(createBoard(4, 4), piece);

    expect(board[1][2]).toBe('case-a');
    expect(board[1][3]).toBe('case-a');
    expect(board[1][0]).toBeNull();
  });
});

describe('magtris — pièces', () => {
  it('tourne une poutre couchée en poutre debout', () => {
    expect(rotateMatrix([[1, 1, 1, 1]])).toEqual([[1], [1], [1], [1]]);
  });

  it('garde un flight-case carré identique après rotation', () => {
    const square = [
      [1, 1],
      [1, 1],
    ];

    expect(rotateMatrix(square)).toEqual(square);
  });

  it('centre la pièce dans le véhicule', () => {
    expect(centeredX(6, [[1, 1]])).toBe(2);
    expect(centeredX(6, [[1, 1, 1, 1]])).toBe(1);
  });

  it('refuse une position hors du véhicule', () => {
    const board = createBoard(6, 10);

    expect(canPlace(board, [[1, 1]], 5, 0)).toBe(false);
    expect(canPlace(board, [[1, 1]], 4, 0)).toBe(true);
    expect(canPlace(board, [[1]], 0, 10)).toBe(false);
  });

  it('refuse une position sur une caisse déjà chargée', () => {
    const board = createBoard(4, 4);
    board[3][0] = 'case-a';

    expect(canPlace(board, [[1]], 0, 3)).toBe(false);
  });

  it('ne fait pas dépasser le bas au dépôt rapide', () => {
    const board = createBoard(4, 6);

    expect(dropY(board, [[1]], 0, 0)).toBe(5);
  });

  it('place la pièce neuve en haut, ou renvoie null si la place manque', () => {
    const piece = createPiece({ id: 'p', label: 'p', tone: 'beam-a', matrix: [[1, 1]] });
    const empty = createBoard(6, 6);
    const full = createBoard(6, 6).map((row) => row.map(() => 'case-a'));

    expect(spawnPiece(empty, 6, piece)).toMatchObject({ x: 2, y: 0 });
    expect(spawnPiece(full, 6, piece)).toBeNull();
  });
});

describe('magtris — chargement', () => {
  it('charge une ligne pleine et décale le reste', () => {
    const board = createBoard(3, 3);
    board[2] = ['case-a', 'case-a', 'case-a'];
    board[1][0] = 'beam-a';

    const result = clearFullRows(board);

    expect(result.lines).toBe(1);
    expect(result.board[2][0]).toBe('beam-a');
    expect(result.board[0].every((cell) => cell === null)).toBe(true);
  });

  it('ne charge rien si aucune ligne n est pleine', () => {
    const board = createBoard(3, 3);
    board[2][0] = 'case-a';

    expect(clearFullRows(board).lines).toBe(0);
  });

  it('compte les points du placement et des lignes', () => {
    const piece = createPiece({ id: 'p', label: 'p', tone: 'case-a', matrix: [[1, 1]] });

    expect(scoreForPlacement(piece, 0)).toBe(10);
    expect(scoreForPlacement(piece, 2)).toBe(210);
  });

  it('termine le niveau quand le véhicule est plein', () => {
    const level = findLevel('vl');

    expect(isLevelDone(level.target - 1, level)).toBe(false);
    expect(isLevelDone(level.target, level)).toBe(true);
  });
});

describe('magtris — progression', () => {
  it('ouvre le premier véhicule puis le suivant quand le précédent est fini', () => {
    expect(unlockedLevelIds([])).toEqual(['vl']);
    expect(unlockedLevelIds(['vl'])).toEqual(['vl', 'vl17']);
    expect(unlockedLevelIds(['vl', 'vl17'])).toEqual(['vl', 'vl17', 'vl20']);
  });

  it('propose les cinq véhicules demandés', () => {
    expect(MAGTRIS_LEVELS.map((level) => level.label)).toEqual([
      'VL',
      'VL 17 m³',
      'VL 20 m³',
      'Porteur 19T',
      'Semi-remorque',
    ]);
  });
});
