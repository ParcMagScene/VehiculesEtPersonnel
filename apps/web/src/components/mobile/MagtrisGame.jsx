// ═══════════════════════════════════════════════════════════════════
// MagtrisGame.jsx — Magtris, chargement de véhicules (mobile et bureau)
// ═══════════════════════════════════════════════════════════════════
// Jeu 2D inspiré de Tetris, vu de dessus. Les techniciens amènent les
// éléments dans un sas : flight-cases (rectangles) et poutres alu
// (longues). Le joueur choisit l'élément à charger, il descend dans le
// véhicule. Une ligne pleine est chargée et sort du véhicule.
//
// Solo : 5 véhicules à débloquer, scores enregistrés automatiquement.
// Duel : on invite un utilisateur ; le premier qui remplit son véhicule
// gagne.

import './MagtrisGame.css';

import {
  ArrowDownToLine,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Lock,
  Play,
  RotateCw,
  Trophy,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';
import {
  canPlace,
  clearFullRows,
  createBoard,
  createSas,
  dropY,
  groupPieces,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  rotateMatrix,
  scoreForPlacement,
  spawnPiece,
  takeFromSas,
} from '../../utils/magtris';

const GRAVITY_MS = 650;
const POLL_MS = 2000;

const formatScore = (value) => new Intl.NumberFormat('fr-FR').format(value || 0);

/** Couleurs vues de dessus : flight-case graphite, poutre alu claire. */
const TONES = {
  'case-a': { body: '#2a3444', edge: '#0b1220', lid: 'rgba(203,213,225,0.6)' },
  'case-b': { body: '#313e52', edge: '#0b1220', lid: 'rgba(203,213,225,0.6)' },
  'case-c': { body: '#283646', edge: '#0b1220', lid: 'rgba(203,213,225,0.6)' },
  'case-d': { body: '#35435a', edge: '#0b1220', lid: 'rgba(203,213,225,0.6)' },
  'beam-a': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
  'beam-b': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
  'beam-c': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
  'beam-d': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
};

/** Flight-case vu de dessus : corps, couvercle, cornières, fermetures. */
function CaseTop({ piece }) {
  const { x, y, w, h, tone } = piece;
  const colors = TONES[tone] || TONES['case-a'];
  const pad = 0.05;
  const left = x + pad;
  const top = y + pad;
  const width = Math.max(0.6, w - pad * 2);
  const height = Math.max(0.6, h - pad * 2);
  const horizontal = width >= height;
  const capSize = Math.min(0.26, width / 3, height / 3);
  const caps = [
    [left, top],
    [left + width - capSize, top],
    [left, top + height - capSize],
    [left + width - capSize, top + height - capSize],
  ];
  const latchW = Math.min(0.34, (horizontal ? width : height) / 3);
  const latches = horizontal
    ? [
        [left + width / 2 - latchW / 2, top - 0.02, latchW, 0.1],
        [left + width / 2 - latchW / 2, top + height - 0.08, latchW, 0.1],
      ]
    : [
        [left - 0.02, top + height / 2 - latchW / 2, 0.1, latchW],
        [left + width - 0.08, top + height / 2 - latchW / 2, 0.1, latchW],
      ];

  return (
    <g>
      <rect
        x={left}
        y={top}
        width={width}
        height={height}
        rx={0.06}
        fill={colors.body}
        stroke={colors.edge}
        strokeWidth={0.05}
      />
      <rect
        x={left + 0.1}
        y={top + 0.1}
        width={Math.max(0.3, width - 0.2)}
        height={Math.max(0.3, height - 0.2)}
        rx={0.04}
        fill="none"
        stroke={colors.lid}
        strokeWidth={0.035}
      />
      {caps.map(([cx, cy], index) => (
        <rect
          key={`cap-${index}`}
          x={cx}
          y={cy}
          width={capSize}
          height={capSize}
          rx={0.04}
          fill="rgba(226,232,240,0.8)"
          stroke={colors.edge}
          strokeWidth={0.03}
        />
      ))}
      {latches.map(([lx, ly, lw, lh], index) => (
        <rect
          key={`latch-${index}`}
          x={lx}
          y={ly}
          width={lw}
          height={lh}
          rx={0.03}
          fill="#e2e8f0"
        />
      ))}
    </g>
  );
}

/** Poutre alu vue de dessus : deux lisses et des traverses. */
function BeamTop({ piece }) {
  const { x, y, w, h, tone } = piece;
  const colors = TONES[tone] || TONES['beam-a'];
  const pad = 0.06;
  const left = x + pad;
  const top = y + pad;
  const width = Math.max(0.8, w - pad * 2);
  const height = Math.max(0.8, h - pad * 2);
  const horizontal = width >= height;
  const railA = horizontal ? top + height * 0.28 : left + width * 0.28;
  const railB = horizontal ? top + height * 0.72 : left + width * 0.72;
  const rungs = [];
  const count = Math.max(1, Math.round(horizontal ? width : height) - 1);
  for (let index = 1; index <= count; index += 1) {
    const ratio = index / (count + 1);
    rungs.push(
      horizontal
        ? [left + width * ratio, top + height * 0.18, left + width * ratio, top + height * 0.82]
        : [left + width * 0.18, top + height * ratio, left + width * 0.82, top + height * ratio],
    );
  }

  return (
    <g>
      <rect
        x={left}
        y={top}
        width={width}
        height={height}
        rx={0.03}
        fill={colors.body}
        stroke={colors.edge}
        strokeWidth={0.04}
      />
      <line
        x1={horizontal ? left : railA}
        y1={horizontal ? railA : top}
        x2={horizontal ? left + width : railA}
        y2={horizontal ? railA : top + height}
        stroke={colors.lid}
        strokeWidth={0.09}
      />
      <line
        x1={horizontal ? left : railB}
        y1={horizontal ? railB : top}
        x2={horizontal ? left + width : railB}
        y2={horizontal ? railB : top + height}
        stroke={colors.lid}
        strokeWidth={0.09}
      />
      {rungs.map(([x1, y1, x2, y2], index) => (
        <line
          key={`rung-${index}`}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={colors.lid}
          strokeWidth={0.05}
        />
      ))}
    </g>
  );
}

/** Cases occupées par une matrice, en coordonnées locales. */
const cellsOf = (matrix) => {
  const cells = [];
  matrix.forEach((row, rowIndex) => {
    row.forEach((value, colIndex) => {
      if (value) cells.push([colIndex, rowIndex]);
    });
  });
  return cells;
};

/** Un élément, vu de dessus, découpé sur ses cases. */
function PieceDrawing({ piece }) {
  const clipId = `magtris-${useId().replace(/:/g, '')}`;
  const cells = piece.cells || [];
  const drawing = piece.kind === 'beam' ? <BeamTop piece={piece} /> : <CaseTop piece={piece} />;
  if (cells.length === 0) return drawing;

  return (
    <g clipPath={`url(#${clipId})`}>
      <clipPath id={clipId}>
        {cells.map(([colIndex, rowIndex]) => (
          <rect key={`${colIndex}-${rowIndex}`} x={colIndex} y={rowIndex} width={1} height={1} />
        ))}
      </clipPath>
      {drawing}
    </g>
  );
}

/** Aperçu d'un élément du sas, à l'échelle. */
function SasPreview({ piece }) {
  const width = piece.matrix[0].length;
  const height = piece.matrix.length;
  return (
    <svg
      className="magtris-sas-svg"
      viewBox={`-0.1 -0.1 ${width + 0.2} ${height + 0.2}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <PieceDrawing
        piece={{
          x: 0,
          y: 0,
          w: width,
          h: height,
          kind: piece.kind,
          tone: piece.tone,
          cells: cellsOf(piece.matrix),
        }}
      />
    </svg>
  );
}

function MagtrisGame({ currentUser, onBack }) {
  const [screen, setScreen] = useState('menu');
  const [profile, setProfile] = useState({ levels: MAGTRIS_LEVELS, best: {}, unlocked: ['vl'] });
  const [players, setPlayers] = useState([]);
  const [leaderboard, setLeaderboard] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Partie en cours
  const [level, setLevel] = useState(null);
  const [board, setBoard] = useState(null);
  const [piece, setPiece] = useState(null);
  const [sas, setSas] = useState([]);
  const [rowsLoaded, setRowsLoaded] = useState(0);
  const [score, setScore] = useState(0);
  const [status, setStatus] = useState('idle'); // idle | playing | won | lost
  const [mode, setMode] = useState('solo');
  const [summary, setSummary] = useState(null);

  // Duel
  const [match, setMatch] = useState(null);
  const [opponentId, setOpponentId] = useState('');
  const [battleLevel, setBattleLevel] = useState('vl');
  const [battleResult, setBattleResult] = useState(null);

  const startedAt = useRef(0);
  const matchRef = useRef(null);
  matchRef.current = match;
  // Refs lues par le minuteur de gravité : elles évitent qu'il rejoue un
  // élément déjà posé par la commande « Déposer ».
  const pieceRef = useRef(null);
  const boardRef = useRef(null);
  const lockRef = useRef(null);
  const lastLockedRef = useRef(null);

  pieceRef.current = piece;
  boardRef.current = board;

  const myId = currentUser?.id;
  const unlocked = profile.unlocked || ['vl'];

  // ─── Données du joueur ───────────────────────────────────────────
  const loadProfile = useCallback(async () => {
    try {
      const data = await api.request('/magtris/state');
      setProfile({
        levels: data.levels || MAGTRIS_LEVELS,
        best: data.best || {},
        unlocked: data.unlocked || ['vl'],
        recent: data.recent || [],
      });
    } catch {
      setError('Scores indisponibles. Vous pouvez jouer, les scores seront perdus.');
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const openPlayers = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api.request('/magtris/players');
      setPlayers(data.players || []);
      setScreen('battle-setup');
    } catch {
      setError('Liste des joueurs indisponible.');
    } finally {
      setBusy(false);
    }
  }, []);

  const openLeaderboard = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api.request('/magtris/leaderboard');
      setLeaderboard(data);
      setScreen('leaderboard');
    } catch {
      setError('Classement indisponible.');
    } finally {
      setBusy(false);
    }
  }, []);

  // ─── Démarrage d'une partie ──────────────────────────────────────
  const startGame = useCallback((gameLevel, gameMode, activeMatch = null) => {
    setLevel(gameLevel);
    setBoard(createBoard(gameLevel.cols, gameLevel.rows));
    setPiece(null);
    setSas(createSas());
    setRowsLoaded(0);
    setScore(0);
    setStatus('playing');
    setMode(gameMode);
    setSummary(null);
    setBattleResult(null);
    lastLockedRef.current = null;
    if (activeMatch) setMatch(activeMatch);
    startedAt.current = Date.now();
    setScreen(gameMode === 'battle' ? 'battle-play' : 'play');
  }, []);

  // ─── Envoi de la progression en duel ─────────────────────────────
  const reportProgress = useCallback(async (loaded) => {
    const active = matchRef.current;
    if (!active) return;
    try {
      const data = await api.request(`/magtris/matches/${active.id}/progress`, {
        method: 'POST',
        body: JSON.stringify({ rowsLoaded: loaded }),
      });
      if (data?.match) setMatch(data.match);
    } catch {
      /* le duel sera repris au prochain sondage */
    }
  }, []);

  // ─── Fin de partie : score enregistré tout seul ──────────────────
  const endGame = useCallback(
    async (won, finalScore, loaded) => {
      setStatus(won ? 'won' : 'lost');
      setPiece(null);
      const payload = {
        level: level?.id,
        score: finalScore,
        rowsLoaded: loaded,
        completed: won,
        mode,
        durationMs: Date.now() - startedAt.current,
      };
      setSummary({ won, score: finalScore, rowsLoaded: loaded });
      try {
        const data = await api.request('/magtris/scores', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (data?.unlocked) {
          setProfile((prev) => ({
            ...prev,
            best: data.best ? { ...prev.best, [level.id]: data.best } : prev.best,
            unlocked: data.unlocked,
          }));
        }
      } catch {
        setError('Score non enregistré (serveur injoignable).');
      }
    },
    [level, mode],
  );

  // ─── Pose de l'élément ───────────────────────────────────────────
  const lock = useCallback(
    (override) => {
      const active = override || piece;
      if (!active || !board || !level) return;
      // Même élément déjà posé (dépôt rapide puis minuteur) : on ignore.
      if (active === lastLockedRef.current) return;
      lastLockedRef.current = active;

      const merged = mergePiece(board, active);
      const { board: cleared, lines } = clearFullRows(merged);
      const gained = scoreForPlacement(active, lines);
      const newScore = score + gained;
      const loaded = rowsLoaded + lines;

      setBoard(cleared);
      setScore(newScore);
      setRowsLoaded(loaded);
      setPiece(null);
      reportProgress(loaded);

      if (isLevelDone(loaded, level)) {
        endGame(true, newScore, loaded);
        return;
      }
      // Aucun élément du sas ne rentre : le véhicule est plein.
      const fits = sas.some((element) => {
        const test = { ...element, x: 0, y: 0 };
        return Array.from({ length: level.cols }, (_, start) =>
          canPlace(cleared, test.matrix, start, 0),
        ).some(Boolean);
      });
      if (!fits) endGame(false, newScore, loaded);
    },
    [board, endGame, level, piece, reportProgress, rowsLoaded, sas, score],
  );

  lockRef.current = lock;

  // ─── Choix dans le sas ──────────────────────────────────────────
  const chooseFromSas = useCallback(
    (index) => {
      if (status !== 'playing' || piece || !board || !level) return;
      const { piece: chosen, sas: nextSas } = takeFromSas(sas, index);
      if (!chosen) return;
      const spawned = spawnPiece(board, level.cols, chosen);
      if (!spawned) {
        endGame(false, score, rowsLoaded);
        return;
      }
      setSas(nextSas);
      setPiece(spawned);
    },
    [board, endGame, level, piece, rowsLoaded, sas, score, status],
  );

  const move = useCallback(
    (dx) => {
      if (status !== 'playing' || !piece || !board) return;
      if (canPlace(board, piece.matrix, piece.x + dx, piece.y)) {
        setPiece({ ...piece, x: piece.x + dx });
      }
    },
    [board, piece, status],
  );

  const rotate = useCallback(() => {
    if (status !== 'playing' || !piece || !board) return;
    const matrix = rotateMatrix(piece.matrix);
    if (canPlace(board, matrix, piece.x, piece.y)) {
      setPiece({ ...piece, matrix });
      return;
    }
    // Décalage d'un cran pour tourner contre la paroi.
    [-1, 1, -2, 2].some((shift) => {
      if (!canPlace(board, matrix, piece.x + shift, piece.y)) return false;
      setPiece({ ...piece, matrix, x: piece.x + shift });
      return true;
    });
  }, [board, piece, status]);

  const softDrop = useCallback(() => {
    if (status !== 'playing' || !piece || !board) return;
    if (canPlace(board, piece.matrix, piece.x, piece.y + 1)) {
      setPiece({ ...piece, y: piece.y + 1 });
    } else {
      lock();
    }
  }, [board, lock, piece, status]);

  const hardDrop = useCallback(() => {
    if (status !== 'playing' || !piece || !board) return;
    const dropped = { ...piece, y: dropY(board, piece.matrix, piece.x, piece.y) };
    setPiece(dropped);
    lock(dropped);
  }, [board, lock, piece, status]);

  // ─── Gravité (seulement quand un élément est engagé) ────────────
  useEffect(() => {
    if (status !== 'playing') return undefined;
    const timer = setInterval(() => {
      const current = pieceRef.current;
      const currentBoard = boardRef.current;
      if (!current || !currentBoard) return;
      if (canPlace(currentBoard, current.matrix, current.x, current.y + 1)) {
        setPiece({ ...current, y: current.y + 1 });
      } else {
        lockRef.current(current);
      }
    }, GRAVITY_MS);
    return () => clearInterval(timer);
  }, [status]);

  // ─── Clavier (bureau et fenêtre réduite) ────────────────────────
  useEffect(() => {
    if (status !== 'playing') return undefined;
    const onKey = (event) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(event.key)) {
        event.preventDefault();
      }
      if (event.key === 'ArrowLeft') move(-1);
      else if (event.key === 'ArrowRight') move(1);
      else if (event.key === 'ArrowDown') softDrop();
      else if (event.key === 'ArrowUp') rotate();
      else if (event.key === ' ') hardDrop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hardDrop, move, rotate, softDrop, status]);

  // ─── Sondage du duel ────────────────────────────────────────────
  useEffect(() => {
    if (!match || (screen !== 'battle-wait' && screen !== 'battle-play')) return undefined;
    const timer = setInterval(async () => {
      try {
        const data = await api.request(`/magtris/matches/${match.id}`);
        const fresh = data?.match;
        if (!fresh) return;
        setMatch(fresh);
        if (screen === 'battle-wait' && fresh.status === 'playing') {
          const gameLevel =
            MAGTRIS_LEVELS.find((item) => item.id === fresh.level) || MAGTRIS_LEVELS[0];
          startGame(gameLevel, 'battle', fresh);
        }
        if (fresh.status === 'finished') {
          setBattleResult({
            won: fresh.winnerId === myId,
            winnerName:
              fresh.winnerId === myId
                ? 'Vous'
                : fresh.winnerId === fresh.hostId
                  ? fresh.hostName
                  : fresh.guestName,
          });
          setScreen('battle-result');
          if (status === 'playing') setStatus('idle');
        }
      } catch {
        /* on réessaie au tour suivant */
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [match, myId, screen, startGame, status]);

  // ─── Actions de duel ────────────────────────────────────────────
  const createMatch = useCallback(async () => {
    const opponent = Number.parseInt(opponentId, 10);
    if (!Number.isInteger(opponent)) {
      setError('Choisissez un adversaire.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api.request('/magtris/matches', {
        method: 'POST',
        body: JSON.stringify({ opponentId: opponent, level: battleLevel }),
      });
      setMatch(data.match);
      setScreen('battle-wait');
    } catch (err) {
      setError(err?.message || 'Défi refusé. Un duel est peut-être déjà en cours.');
    } finally {
      setBusy(false);
    }
  }, [battleLevel, opponentId]);

  const cancelMatch = useCallback(async () => {
    if (match) {
      try {
        await api.request(`/magtris/matches/${match.id}/cancel`, { method: 'POST' });
      } catch {
        /* rien à faire */
      }
    }
    setMatch(null);
    setStatus('idle');
    setScreen('menu');
  }, [match]);

  const acceptMatch = useCallback(
    async (invite) => {
      try {
        const data = await api.request(`/magtris/matches/${invite.id}/accept`, { method: 'POST' });
        const gameLevel =
          MAGTRIS_LEVELS.find((item) => item.id === invite.level) || MAGTRIS_LEVELS[0];
        startGame(gameLevel, 'battle', data.match || invite);
      } catch {
        setError('Invitation expirée.');
      }
    },
    [startGame],
  );

  const openInvites = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api.request('/magtris/matches');
      const invites = (data.matches || []).filter((item) => item.guestId === myId);
      if (invites.length) {
        setMatch(invites[0]);
        setScreen('battle-invite');
      } else {
        setError('Aucune invitation en attente.');
      }
    } catch {
      setError('Invitations indisponibles.');
    } finally {
      setBusy(false);
    }
  }, [myId]);

  // ─── Vue du véhicule ────────────────────────────────────────────
  const displayBoard = useMemo(() => {
    if (!board) return [];
    if (!piece || status !== 'playing') return board;
    return mergePiece(board, piece);
  }, [board, piece, status]);

  const drawnPieces = useMemo(() => groupPieces(displayBoard), [displayBoard]);

  const opponentProgress = useMemo(() => {
    if (!match) return null;
    const isHost = match.hostId === myId;
    const mine = isHost ? match.hostRows : match.guestRows;
    const theirs = isHost ? match.guestRows : match.hostRows;
    return { mine, theirs, name: isHost ? match.guestName : match.hostName, target: match.target };
  }, [match, myId]);

  const goHome = () => {
    setStatus('idle');
    setMatch(null);
    setPiece(null);
    setScreen('menu');
  };

  // ─── Menu ───────────────────────────────────────────────────────
  if (screen === 'menu') {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button variant="ghost" className="magtris-back" onClick={onBack} aria-label="Retour">
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>Magtris</h2>
            <p>Charge les véhicules avec des flight-cases et des poutres alu.</p>
          </div>
        </header>

        {error && <p className="magtris-error">{error}</p>}

        <div className="magtris-actions">
          <Button className="magtris-btn primary" onClick={() => setScreen('levels')}>
            <Play size={16} /> Jouer seul
          </Button>
          <Button className="magtris-btn" onClick={openPlayers} disabled={busy}>
            <Users size={16} /> Défi à deux
          </Button>
          <Button className="magtris-btn" onClick={openInvites} disabled={busy}>
            <Users size={16} /> Mes invitations
          </Button>
          <Button className="magtris-btn" onClick={openLeaderboard} disabled={busy}>
            <Trophy size={16} /> Classement
          </Button>
        </div>

        <h3 className="magtris-subtitle">Véhicules</h3>
        <ul className="magtris-levels">
          {MAGTRIS_LEVELS.map((item) => {
            const isOpen = unlocked.includes(item.id);
            const best = profile.best?.[item.id];
            return (
              <li key={item.id} className={`magtris-level ${isOpen ? '' : 'locked'}`}>
                <div>
                  <strong>{item.label}</strong>
                  <span>
                    {item.detail} · {item.target} lignes
                  </span>
                </div>
                {isOpen ? (
                  <Button className="magtris-level-play" onClick={() => startGame(item, 'solo')}>
                    Jouer
                  </Button>
                ) : (
                  <span className="magtris-level-lock">
                    <Lock size={14} /> Verrouillé
                  </span>
                )}
                {best && (
                  <span className="magtris-level-best">Record : {formatScore(best.score)}</span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  // ─── Choix du véhicule en solo ──────────────────────────────────
  if (screen === 'levels') {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>Choisir un véhicule</h2>
            <p>Remplis toutes les lignes pour débloquer le suivant.</p>
          </div>
        </header>
        <ul className="magtris-levels">
          {MAGTRIS_LEVELS.map((item) => {
            const isOpen = unlocked.includes(item.id);
            return (
              <li key={item.id} className={`magtris-level ${isOpen ? '' : 'locked'}`}>
                <div>
                  <strong>{item.label}</strong>
                  <span>{item.detail}</span>
                </div>
                <Button
                  className="magtris-level-play"
                  disabled={!isOpen}
                  onClick={() => startGame(item, 'solo')}
                >
                  {isOpen ? 'Charger' : 'Verrouillé'}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  // ─── Terrain (solo et duel) ─────────────────────────────────────
  if (screen === 'play' || screen === 'battle-play') {
    const isBattle = screen === 'battle-play';
    const cols = level?.cols || 6;
    const rows = level?.rows || 10;

    return (
      <div className="magtris magtris-play">
        <header className="magtris-play-head">
          <Button
            variant="ghost"
            className="magtris-back"
            onClick={cancelMatch}
            aria-label="Quitter"
          >
            <ArrowLeft size={18} />
          </Button>
          <div className="magtris-play-title">
            <strong>{level?.label}</strong>
            <span>
              {rowsLoaded} / {level?.target} lignes · {formatScore(score)} pts
            </span>
          </div>
        </header>

        {isBattle && opponentProgress && (
          <div className="magtris-opponent">
            <span>
              {opponentProgress.name} : {opponentProgress.theirs} / {opponentProgress.target}
            </span>
            <div className="magtris-bar">
              <i
                style={{
                  width: `${Math.min(100, (opponentProgress.theirs / (opponentProgress.target || 1)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}

        <div className="magtris-board-wrap">
          <div className="magtris-vehicle">
            <div
              className="magtris-board"
              style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}
              role="grid"
              aria-label="Espace de chargement"
            >
              {Array.from({ length: cols * rows }, (_, index) => (
                <i key={index} className="cell" />
              ))}
              <svg
                className="magtris-pieces"
                viewBox={`0 0 ${cols} ${rows}`}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {drawnPieces.map((item) => (
                  <PieceDrawing key={item.uid} piece={item} />
                ))}
              </svg>
            </div>
          </div>

          {/* Résultat en surimpression : visible sur les petits écrans. */}
          {status !== 'playing' && summary && (
            <div className="magtris-result">
              <h3>{summary.won ? 'Véhicule plein !' : 'Plus de place'}</h3>
              <p>
                {formatScore(summary.score)} points · {summary.rowsLoaded} lignes chargées
              </p>
              {error && <p className="magtris-error">{error}</p>}
              <div className="magtris-actions">
                <Button
                  className="magtris-btn primary"
                  onClick={() => startGame(level, mode, match)}
                >
                  Rejouer
                </Button>
                <Button className="magtris-btn" onClick={goHome}>
                  Menu
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Sas : les techniciens amènent les éléments un par un. */}
        <div className={`magtris-sas ${piece ? 'is-busy' : ''}`}>
          <div className="magtris-sas-head">
            <Users size={13} />
            <span>
              {piece ? 'Élément en cours de chargement' : 'Sas — choisis l’élément à charger'}
            </span>
          </div>
          <div className="magtris-sas-list">
            {sas.map((element, index) => (
              <button
                key={element.uid}
                type="button"
                className="magtris-sas-item"
                onClick={() => chooseFromSas(index)}
                disabled={status !== 'playing' || Boolean(piece)}
                aria-label={`Charger ${element.label}`}
              >
                <SasPreview piece={element} />
                <span>{element.label}</span>
              </button>
            ))}
          </div>
        </div>

        {status === 'playing' && piece && (
          <div className="magtris-controls">
            <Button className="magtris-ctrl" onClick={() => move(-1)} aria-label="Gauche">
              <ChevronLeft size={22} />
            </Button>
            <Button className="magtris-ctrl" onClick={rotate} aria-label="Tourner">
              <RotateCw size={20} />
            </Button>
            <Button className="magtris-ctrl" onClick={() => move(1)} aria-label="Droite">
              <ChevronRight size={22} />
            </Button>
            <Button className="magtris-ctrl" onClick={hardDrop} aria-label="Déposer">
              <ArrowDownToLine size={20} />
            </Button>
          </div>
        )}
      </div>
    );
  }

  // ─── Défi : choix de l'adversaire ───────────────────────────────
  if (screen === 'battle-setup') {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>Défi à deux</h2>
            <p>Le premier qui remplit son véhicule gagne.</p>
          </div>
        </header>

        {error && <p className="magtris-error">{error}</p>}

        <label className="magtris-field">
          <span>Véhicule</span>
          <select value={battleLevel} onChange={(event) => setBattleLevel(event.target.value)}>
            {MAGTRIS_LEVELS.filter((item) => unlocked.includes(item.id)).map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <label className="magtris-field">
          <span>Adversaire</span>
          <select value={opponentId} onChange={(event) => setOpponentId(event.target.value)}>
            <option value="">— Choisir —</option>
            {players.map((player) => (
              <option key={player.id} value={player.id}>
                {player.name}
              </option>
            ))}
          </select>
        </label>

        <Button className="magtris-btn primary" onClick={createMatch} disabled={busy}>
          Envoyer le défi
        </Button>
      </div>
    );
  }

  // ─── Défi : attente de l'adversaire ─────────────────────────────
  if (screen === 'battle-wait' && match) {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button
            variant="ghost"
            className="magtris-back"
            onClick={cancelMatch}
            aria-label="Annuler"
          >
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>Défi envoyé</h2>
            <p>
              {match.levelLabel} · en attente de {match.guestName || 'l’adversaire'}
            </p>
          </div>
        </header>
        <p className="magtris-wait">Le duel démarre dès que l’invitation est acceptée…</p>
        <Button className="magtris-btn" onClick={cancelMatch}>
          Annuler le défi
        </Button>
      </div>
    );
  }

  // ─── Défi : invitation reçue ────────────────────────────────────
  if (screen === 'battle-invite' && match) {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>Invitation</h2>
            <p>
              {match.hostName} vous défie sur {match.levelLabel}
            </p>
          </div>
        </header>
        <div className="magtris-actions">
          <Button className="magtris-btn primary" onClick={() => acceptMatch(match)}>
            Accepter
          </Button>
          <Button className="magtris-btn" onClick={cancelMatch}>
            Refuser
          </Button>
        </div>
      </div>
    );
  }

  // ─── Défi : résultat ────────────────────────────────────────────
  if (screen === 'battle-result' && battleResult) {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>{battleResult.won ? 'Duel gagné' : 'Duel perdu'}</h2>
            <p>Victoire de {battleResult.winnerName}</p>
          </div>
        </header>
        <div className="magtris-actions">
          <Button className="magtris-btn primary" onClick={goHome}>
            Menu
          </Button>
        </div>
      </div>
    );
  }

  // ─── Classement ─────────────────────────────────────────────────
  return (
    <div className="magtris">
      <header className="magtris-head">
        <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
          <ArrowLeft size={18} />
        </Button>
        <div>
          <h2>Classement</h2>
          <p>Meilleurs scores par véhicule</p>
        </div>
      </header>

      {(leaderboard?.levels || MAGTRIS_LEVELS).map((item) => {
        const rows = leaderboard?.leaderboard?.[item.id] || [];
        return (
          <section key={item.id} className="magtris-rank">
            <h3>{item.label}</h3>
            {rows.length === 0 ? (
              <p className="magtris-empty">Aucun score</p>
            ) : (
              <ol>
                {rows.map((row, index) => (
                  <li key={`${item.id}-${row.userId}-${index}`}>
                    <span>{row.name}</span>
                    <strong>{formatScore(row.score)}</strong>
                  </li>
                ))}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}

export default MagtrisGame;
