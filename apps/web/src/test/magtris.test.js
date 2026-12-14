// Test — logique du jeu Magtris (grille, éléments, sas, chargement).
import { describe, expect, it } from 'vitest';

import {
  canPlace,
  centeredX,
  clearFullRows,
  createBoard,
  createPiece,
  createSas,
  dropY,
  findLevel,
  groupPieces,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  rotateMatrix,
  SAS_SIZE,
  scoreForPlacement,
  spawnPiece,
  takeFromSas,
  unlockedLevelIds,
} from '../utils/magtris';

const casePiece = (matrix = [[1, 1]]) =>
  createPiece({ id: 'test', label: 'test', kind: 'case', tone: 'case-a', matrix });

const beamPiece = () =>
  createPiece({ id: 'beam', label: 'beam', kind: 'beam', tone: 'beam-a', matrix: [[1, 1, 1, 1]] });

describe('magtris — plateau', () => {
  it('crée une grille vide aux bonnes dimensions', () => {
    const board = createBoard(6, 10);

    expect(board).toHaveLength(10);
    expect(board[0]).toHaveLength(6);
    expect(board.flat().every((cell) => cell === null)).toBe(true);
  });

  it('pose un élément sur la grille', () => {
    const piece = { ...casePiece(), x: 2, y: 1 };
    const board = mergePiece(createBoard(4, 4), piece);

    expect(board[1][2]).toMatchObject({ tone: 'case-a', kind: 'case', uid: piece.uid });
    expect(board[1][3]).toMatchObject({ tone: 'case-a' });
    expect(board[1][0]).toBeNull();
  });

  it('garde chaque élément identifiable après la pose', () => {
    const first = mergePiece(createBoard(4, 4), { ...casePiece(), x: 0, y: 3 });
    const second = mergePiece(first, { ...casePiece([[1]]), x: 3, y: 3 });

    expect(first[3][0].uid).not.toBe(second[3][3].uid);
  });
});

describe('magtris — éléments', () => {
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

  it('distingue les flight-cases des poutres alu', () => {
    expect(casePiece().kind).toBe('case');
    expect(beamPiece().kind).toBe('beam');
  });

  it('centre l élément dans le véhicule', () => {
    expect(centeredX(6, [[1, 1]])).toBe(2);
    expect(centeredX(6, [[1, 1, 1, 1]])).toBe(1);
  });

  it('refuse une position hors du véhicule', () => {
    const board = createBoard(6, 10);

    expect(canPlace(board, [[1, 1]], 5, 0)).toBe(false);
    expect(canPlace(board, [[1, 1]], 4, 0)).toBe(true);
    expect(canPlace(board, [[1]], 0, 10)).toBe(false);
  });

  it('refuse une position sur un élément déjà chargé', () => {
    const board = createBoard(4, 4);
    board[3][0] = { tone: 'case-a', kind: 'case', uid: 1 };

    expect(canPlace(board, [[1]], 0, 3)).toBe(false);
  });

  it('ne fait pas dépasser le bas au dépôt rapide', () => {
    const board = createBoard(4, 6);

    expect(dropY(board, [[1]], 0, 0)).toBe(5);
  });

  it('place l élément neuf en haut, ou renvoie null si la place manque', () => {
    const piece = casePiece();
    const empty = createBoard(6, 6);
    const full = createBoard(6, 6).map((row) =>
      row.map(() => ({ tone: 'case-a', kind: 'case', uid: 9 })),
    );

    expect(spawnPiece(empty, 6, piece)).toMatchObject({ x: 2, y: 0 });
    expect(spawnPiece(full, 6, piece)).toBeNull();
  });
});

describe('magtris — dessin des éléments', () => {
  it('regroupe les cases d un même élément en un rectangle', () => {
    const board = mergePiece(createBoard(6, 6), { ...beamPiece(), x: 1, y: 5 });
    const groups = groupPieces(board);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ x: 1, y: 5, w: 4, h: 1, kind: 'beam' });
  });

  it('donne un rectangle par élément posé', () => {
    const first = mergePiece(createBoard(6, 6), { ...casePiece(), x: 0, y: 5 });
    const board = mergePiece(first, { ...casePiece(), x: 3, y: 4 });

    expect(groupPieces(board)).toHaveLength(2);
  });
});

describe('magtris — sas', () => {
  it('remplit le sas de trois éléments', () => {
    const sas = createSas(undefined, () => 0.1);

    expect(sas).toHaveLength(SAS_SIZE);
    expect(sas.every((element) => element.uid)).toBe(true);
  });

  it('sort l élément choisi et en apporte un autre', () => {
    const sas = createSas();
    const chosen = sas[1];
    const { piece, sas: next } = takeFromSas(sas, 1);

    expect(piece).toBe(chosen);
    expect(next).toHaveLength(SAS_SIZE);
    expect(next[1].uid).not.toBe(chosen.uid);
    expect(next[0]).toBe(sas[0]);
  });

  it('ignore un choix hors du sas', () => {
    const sas = createSas();

    expect(takeFromSas(sas, 9).piece).toBeNull();
  });
});

describe('magtris — chargement', () => {
  it('charge une ligne pleine et décale le reste', () => {
    const board = createBoard(3, 3);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[2] = [cell, cell, cell];
    board[1][0] = { tone: 'beam-a', kind: 'beam', uid: 2 };

    const result = clearFullRows(board);

    expect(result.lines).toBe(1);
    expect(result.board[2][0]).toMatchObject({ uid: 2 });
    expect(result.board[0].every((value) => value === null)).toBe(true);
  });

  it('ne charge rien si aucune ligne n est pleine', () => {
    const board = createBoard(3, 3);
    board[2][0] = { tone: 'case-a', kind: 'case', uid: 1 };

    expect(clearFullRows(board).lines).toBe(0);
  });

  it('compte les points du placement et des lignes', () => {
    const piece = casePiece();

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
