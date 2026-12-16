// Test — logique du jeu Magtris (grille, elements, quai, chargement).
import { describe, expect, it } from 'vitest';

import {
  applyCrushBonus,
  canEnterFromQuai,
  canPlace,
  centeredX,
  countEmptyCells,
  countFullRows,
  createBoard,
  createPiece,
  createQuai,
  createStuckWorkerCell,
  crushBonusPercent,
  EMPTY_CELL_PENALTY,
  findLevel,
  groupPieces,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  penalizeEmptyCells,
  pendingGuestInvites,
  pickFondColumn,
  QUAI_SIZE,
  removeWorkers,
  rotateMatrix,
  scoreForPlacement,
  secondsPerLine,
  syncUidCounter,
  takeFromQuai,
  unlockedLevelIds,
  workerCellsAt,
} from '../utils/magtris';
import {
  clearAllSoloGames,
  loadSoloGame,
  savedGameUids,
  saveSoloGame,
} from '../utils/magtrisResume';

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

describe('magtris — technicien coincé', () => {
  it('n apparait plus sur le quai ni dans les remplacements', () => {
    const quai = createQuai(3, () => 0.05);
    expect(quai.every((element) => element.kind !== 'worker')).toBe(true);

    const { piece, quai: nextQuai } = takeFromQuai(quai, 0, () => 0.05);
    expect(piece.kind).not.toBe('worker');
    expect(nextQuai.every((element) => element.kind !== 'worker')).toBe(true);
  });

  it('choisit une colonne libre au fond pour le technicien seul', () => {
    const board = createBoard(4, 3);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[0][1] = cell;
    board[0][3] = cell;

    expect(pickFondColumn(board, () => 0)).toBe(0);
    expect(pickFondColumn(board, () => 0.99)).toBe(2);

    board[0][0] = cell;
    board[0][2] = cell;
    expect(pickFondColumn(board)).toBe(-1);
    expect(pickFondColumn([])).toBe(-1);
  });

  it('cree une case de technicien coincé sur une seule case', () => {
    const cell = createStuckWorkerCell();
    expect(cell.kind).toBe('worker');
    expect(cell.tone).toBe('worker');
    expect(cell.uid).toBeTruthy();
  });

  it('bloque un element tant qu il n est pas ecrase, puis le retire', () => {
    const board = createBoard(1, 1);
    board[0][0] = { tone: 'worker', kind: 'worker', uid: 42 };
    const matrix = [[1]];

    expect(canPlace(board, matrix, 0, 0)).toBe(false);
    expect(canPlace(board, matrix, 0, 0, true)).toBe(true);
    expect(canEnterFromQuai(board, matrix)).toBe(false);
    expect(canEnterFromQuai(board, matrix, true)).toBe(true);
    expect(workerCellsAt(board, matrix, 0, 0)).toEqual([{ x: 0, y: 0, uid: 42 }]);

    const cleaned = removeWorkers(board, workerCellsAt(board, matrix, 0, 0));
    expect(cleaned[0][0]).toBeNull();
  });

  it('ajoute un bonus en pourcentage au score final, plafonne a 100 %', () => {
    expect(crushBonusPercent(0)).toBe(0);
    expect(crushBonusPercent(1)).toBe(25);
    expect(crushBonusPercent(4)).toBe(100);
    expect(crushBonusPercent(9)).toBe(100);
    expect(applyCrushBonus(1000, 0)).toEqual({
      baseScore: 1000,
      bonusPercent: 0,
      bonusPoints: 0,
      score: 1000,
    });
    expect(applyCrushBonus(1000, 1)).toEqual({
      baseScore: 1000,
      bonusPercent: 25,
      bonusPoints: 250,
      score: 1250,
    });
    expect(applyCrushBonus(1000, 9).score).toBe(2000);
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

  it('ne garde que les invitations recues en attente', () => {
    const matches = [
      { id: 1, hostId: 8, guestId: 7, status: 'pending' },
      { id: 2, hostId: 8, guestId: 7, status: 'playing' },
      { id: 3, hostId: 8, guestId: 7, status: 'expired' },
      { id: 4, hostId: 7, guestId: 9, status: 'pending' },
    ];

    expect(pendingGuestInvites(matches, 7)).toEqual([matches[0]]);
    expect(pendingGuestInvites(null, 7)).toEqual([]);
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
    // Tourne de 90 degres pour passer par la seule case libre.
    expect(canEnterFromQuai(board, [[1, 1]])).toBe(true);
    board[1][2] = cell;
    expect(canEnterFromQuai(board, [[1, 1]])).toBe(false);
    board[2][2] = cell;
    expect(canEnterFromQuai(board, [[1]])).toBe(false);
  });

  it('accepte un element qui ne rentre qu apres rotation', () => {
    const board = createBoard(4, 4);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[3][1] = cell;
    board[3][2] = cell;
    board[3][3] = cell;

    expect(canPlace(board, [[1, 1, 1, 1]], 0, 3)).toBe(false);
    expect(canEnterFromQuai(board, [[1, 1, 1, 1]])).toBe(true);
  });

  it('refuse un element si aucune de ses rotations ne rentre', () => {
    const board = createBoard(3, 3);
    const cell = { tone: 'case-a', kind: 'case', uid: 1 };
    board[2] = [cell, cell, cell];

    expect(canEnterFromQuai(board, [[1, 1, 1, 1]])).toBe(false);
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

describe('magtris — reprise', () => {
  it('ne reutilise pas un uid deja present dans une sauvegarde', () => {
    const board = createBoard(3, 3);
    board[2][0] = { tone: 'case-a', kind: 'case', uid: 5000 };
    const saved = {
      board,
      piece: { ...casePiece(), uid: 5001 },
      quai: [{ ...casePiece(), uid: 5002 }],
    };

    syncUidCounter(savedGameUids(saved));
    const fresh = createPiece({
      id: 'fresh',
      label: 'fresh',
      kind: 'case',
      tone: 'case-a',
      matrix: [[1]],
    });

    expect(fresh.uid).toBeGreaterThan(5002);
  });

  it('efface les parties solo locales sans toucher aux autres reglages', () => {
    const game = { levelId: 'vl', board: [[null]], quai: [], timeLeft: 100 };
    saveSoloGame(9001, game);
    saveSoloGame(9002, game);
    localStorage.setItem('magtris:sound', 'on');

    clearAllSoloGames();

    expect(loadSoloGame(9001)).toBeNull();
    expect(loadSoloGame(9002)).toBeNull();
    expect(localStorage.getItem('magtris:sound')).toBe('on');
    localStorage.removeItem('magtris:sound');
  });

  it('ne fait jamais reculer le compteur d uid', () => {
    syncUidCounter([7000]);
    const first = createPiece({
      id: 'first',
      label: 'first',
      kind: 'case',
      tone: 'case-a',
      matrix: [[1]],
    });
    syncUidCounter([10]);
    const second = createPiece({
      id: 'second',
      label: 'second',
      kind: 'case',
      tone: 'case-a',
      matrix: [[1]],
    });

    expect(second.uid).toBeGreaterThan(first.uid);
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
