// ═══════════════════════════════════════════════════════════════════
// MagtrisGame.jsx — Magtris, chargement de véhicules (mobile et bureau)
// ═══════════════════════════════════════════════════════════════════
// Jeu 2D inspiré de Tetris. Les pièces sont des flight-cases et des
// poutres. Une ligne pleine sort du véhicule. Le véhicule est rempli
// quand le nombre de lignes chargées atteint sa capacité.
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';
import {
  canPlace,
  clearFullRows,
  createBoard,
  createPiece,
  dropY,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  rotateMatrix,
  scoreForPlacement,
  spawnPiece,
} from '../../utils/magtris';

const GRAVITY_MS = 550;
const POLL_MS = 2000;

const formatScore = (value) => new Intl.NumberFormat('fr-FR').format(value || 0);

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
  const [nextPiece, setNextPiece] = useState(null);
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
  // Refs lues par le minuteur de gravité : elles évitent qu'il rejoue
  // une pièce déjà posée par le dépôt rapide.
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
    const cleanBoard = createBoard(gameLevel.cols, gameLevel.rows);
    const first = spawnPiece(cleanBoard, gameLevel.cols, createPiece());
    setLevel(gameLevel);
    setBoard(cleanBoard);
    setPiece(first);
    setNextPiece(createPiece());
    setRowsLoaded(0);
    setScore(0);
    setStatus('playing');
    setMode(gameMode);
    setSummary(null);
    setBattleResult(null);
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

  // ─── Pose de la pièce ────────────────────────────────────────────
  // `override` : pièce à poser quand l'état React n'est pas encore à jour
  // (dépôt rapide). Sans lui, la pièce se posait à sa hauteur courante.
  const lock = useCallback(
    (override) => {
      const active = override || piece;
      if (!active || !board || !level) return;
      // Même pièce déjà posée (dépôt rapide puis minuteur) : on ignore.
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
      reportProgress(loaded);

      if (isLevelDone(loaded, level)) {
        endGame(true, newScore, loaded);
        return;
      }
      const fresh = spawnPiece(cleared, level.cols, nextPiece);
      if (!fresh) {
        endGame(false, newScore, loaded);
        return;
      }
      setPiece(fresh);
      setNextPiece(createPiece());
    },
    [board, endGame, level, nextPiece, piece, reportProgress, rowsLoaded, score],
  );

  lockRef.current = lock;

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

  // ─── Gravité ────────────────────────────────────────────────────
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

  // ─── Affichage de la grille ─────────────────────────────────────
  const displayBoard = useMemo(() => {
    if (!board) return [];
    if (!piece || status !== 'playing') return board;
    const copy = board.map((row) => row.slice());
    piece.matrix.forEach((row, rowIndex) => {
      row.forEach((cell, colIndex) => {
        if (!cell) return;
        const y = piece.y + rowIndex;
        const x = piece.x + colIndex;
        if (copy[y] && x >= 0 && x < copy[y].length) copy[y][x] = piece.tone;
      });
    });
    return copy;
  }, [board, piece, status]);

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
            <p>Charge les véhicules avec des flight-cases et des poutres.</p>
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
          <div className="magtris-next" aria-label="Pièce suivante">
            <span>Suivante</span>
            <div
              className="magtris-next-grid"
              style={{
                gridTemplateColumns: `repeat(${nextPiece?.matrix?.[0]?.length || 1}, 10px)`,
              }}
            >
              {(nextPiece?.matrix || []).flat().map((cell, index) => (
                <i key={index} className={cell ? `cell ${nextPiece.tone}` : 'cell'} />
              ))}
            </div>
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
          <div
            className="magtris-board"
            style={{ gridTemplateColumns: `repeat(${level?.cols || 6}, 1fr)` }}
            role="grid"
            aria-label="Espace de chargement"
          >
            {displayBoard.flatMap((row, rowIndex) =>
              row.map((cell, colIndex) => (
                <i
                  key={`${rowIndex}-${colIndex}`}
                  className={`cell${cell ? ` filled ${cell}` : ''}`}
                />
              )),
            )}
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

        {status === 'playing' && (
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
