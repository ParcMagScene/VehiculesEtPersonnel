// ═══════════════════════════════════════════════════════════════════
// MagtrisGame.jsx — Magtris, chargement de véhicules (mobile et bureau)
// ═══════════════════════════════════════════════════════════════════
// Jeu 2D inspiré de Tetris, vu de dessus. Les techniciens amènent les
// éléments sur un quai collé aux portes arrière du véhicule : des
// flight-cases en bois et des poutres alu. Le joueur choisit l'élément
// à pousser ; il entre par l'arrière (en bas) et monte vers la cabine.
//
// Le conducteur attend à côté de la cabine : il faut remplir le véhicule
// avant l'heure du départ (compte à rebours).
//
// Solo : 5 véhicules à débloquer, scores enregistrés automatiquement.
// Duel : on invite un utilisateur ; le premier qui remplit son véhicule
// gagne.

import './MagtrisGame.css';

import {
  ArrowLeft,
  ArrowUpToLine,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Lock,
  Pause,
  Play,
  Repeat,
  RotateCw,
  Trophy,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';
import {
  canPlace,
  clearFullRows,
  createBoard,
  createQuai,
  groupPieces,
  isLevelDone,
  MAGTRIS_LEVELS,
  mergePiece,
  pieceHeight,
  pushY,
  QUAI_SIZE,
  rotateMatrix,
  scoreForPlacement,
  spawnPiece,
  takeFromQuai,
} from '../../utils/magtris';
import { clearSoloGame, loadSoloGame, saveSoloGame } from '../../utils/magtrisResume';
import { playSound } from '../../utils/notificationSound';

const GRAVITY_MS = 750;
const DEFAULT_OPTIONS = { gravityMs: GRAVITY_MS, extraSeconds: 0 };
const POLL_MS = 2000;
const URGENT_SECONDS = 20;

/** « 4 min 12 s » : temps restant avant l'expiration d'une invitation. */
const formatRemaining = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes <= 0) return `${seconds} s`;
  return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
};

/** Ce que le conducteur dit aux techniciens pour les presser. */
const DRIVER_LINES = [
  'Allez ! Hop !',
  'On se magne !',
  "Si ça va vite, c'est pas grave !",
  "J'ai faim…",
  "C'est pour aujourd'hui ou pour Noël ?",
  "C'est comme ça que je bossais la dernière fois qu'on m'a viré…",
  'Dépêchez-vous bande de feignasses !',
];

const formatScore = (value) => new Intl.NumberFormat('fr-FR').format(value || 0);

/** mm:ss d'un nombre de secondes. */
const formatTime = (seconds) => {
  const safe = Math.max(0, Math.round(seconds || 0));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
};

/** « 2026-12-14 08:00:00 » (UTC) → « 14/12/2026 ». */
const formatDay = (value) => {
  const ms = Date.parse(String(value || '').replace(' ', 'T') + 'Z');
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleDateString('fr-FR');
};

/**
 * Couleurs vues de dessus : flight-case en bois clair, cornières et
 * fermetures métal, poutre alu avec lisses et traverses.
 */
const TONES = {
  'case-a': { body: '#7a5130', edge: '#2b1a0e', lid: 'rgba(247,229,196,0.55)' },
  'case-b': { body: '#8a5d36', edge: '#2b1a0e', lid: 'rgba(247,229,196,0.55)' },
  'case-c': { body: '#6b4527', edge: '#2b1a0e', lid: 'rgba(247,229,196,0.55)' },
  'case-d': { body: '#96683c', edge: '#2b1a0e', lid: 'rgba(247,229,196,0.55)' },
  'beam-a': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
  'beam-b': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
  'beam-c': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
  'beam-d': { body: '#3b4a5f', edge: '#e2e8f0', lid: '#e2e8f0' },
};

/** Flight-case vu de dessus : bois, couvercle, cornières, fermetures. */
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

  // Veines du bois : deux traits clairs dans le sens de la longueur.
  const grain = horizontal
    ? [0.35, 0.65].map((ratio) => [left, top + height * ratio, left + width, top + height * ratio])
    : [0.35, 0.65].map((ratio) => [left + width * ratio, top, left + width * ratio, top + height]);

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
      {grain.map(([x1, y1, x2, y2], index) => (
        <line
          key={`grain-${index}`}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={colors.lid}
          strokeWidth={0.03}
          opacity={0.4}
        />
      ))}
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

/** Aperçu d'un élément du quai, à l'échelle. */
function QuaiPreview({ piece }) {
  const width = piece.matrix[0].length;
  const height = piece.matrix.length;
  return (
    <svg
      className="magtris-quai-svg"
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

/** Cabine du véhicule, vue de dessus, et conducteur qui attend. */
function VehicleCab({ kind, urgent }) {
  // Cabine centrée sur l'axe du véhicule ; le conducteur se tient un peu
  // à côté, sur la droite, à côté de la porte.
  const cabWidth = kind === 'semi' ? 50 : 78;
  const cabLeft = (100 - cabWidth) / 2;
  const cabRight = cabLeft + cabWidth;
  const driverX = cabRight + 2;

  return (
    <svg className="magtris-cab" viewBox="0 0 100 38" aria-hidden="true">
      {/* sol et châssis */}
      <rect x="0" y="32" width="100" height="6" rx="1" fill="#0b1220" />
      {/* cabine, centrée */}
      <rect
        x={cabLeft}
        y="4.5"
        width={cabWidth}
        height="27.5"
        rx="3.4"
        fill="#334155"
        stroke="#0f172a"
        strokeWidth="0.7"
      />
      {/* pare-brise */}
      <rect x={cabLeft + 2.5} y="7" width={cabWidth - 5} height="9.5" rx="2" fill="#93c5fd" />
      {/* toit, galerie */}
      <rect x={cabLeft + 2.5} y="19" width={cabWidth - 5} height="9.5" rx="1.6" fill="#475569" />
      <line
        x1={cabLeft + 4}
        y1="23.7"
        x2={cabRight - 4}
        y2="23.7"
        stroke="#94a3b8"
        strokeWidth="0.5"
      />
      {/* phares */}
      <rect x={cabLeft + 2} y="1.5" width="9" height="2.5" rx="0.8" fill="#fde68a" />
      <rect x={cabRight - 11} y="1.5" width="9" height="2.5" rx="0.8" fill="#fde68a" />
      {/* rétroviseurs */}
      <rect x={cabRight} y="11" width="2.4" height="1.6" rx="0.6" fill="#cbd5e1" />
      <rect x={cabLeft - 2.4} y="11" width="2.4" height="1.6" rx="0.6" fill="#cbd5e1" />
      {/* conducteur, à côté de la cabine */}
      <g transform={`translate(${driverX} 12)`}>
        <g className={`magtris-driver ${urgent ? 'is-urgent' : ''}`}>
          {/* tête et casquette bleu marine */}
          <circle cx="5" cy="3.6" r="2.5" fill="#f0c090" />
          <path d="M2.5 3.4 A2.6 2.6 0 0 1 7.5 3.4 Z" fill="#1e3a8a" />
          <rect x="7" y="2.9" width="1.8" height="0.9" rx="0.45" fill="#1e3a8a" />
          {/* polo rouge, col clair */}
          <rect x="2.6" y="6.2" width="4.8" height="7.3" rx="2" fill="#dc2626" />
          <rect x="4.4" y="6.2" width="1.2" height="1.4" fill="#fca5a5" />
          {/* jean et chaussures marron */}
          <rect x="3.2" y="13.5" width="1.6" height="3.6" fill="#334155" />
          <g className="magtris-driver-foot">
            <rect x="5.2" y="13.5" width="1.6" height="3.6" fill="#334155" />
            <rect x="5" y="17.1" width="2.8" height="1.2" rx="0.6" fill="#78350f" />
          </g>
          <rect x="2.2" y="17.1" width="2.8" height="1.2" rx="0.6" fill="#78350f" />
        </g>
      </g>
    </svg>
  );
}

/** Portes arrière ouvertes : le quai est collé juste derrière. */
function RearDoors() {
  return (
    <svg className="magtris-doors" viewBox="0 0 100 8" aria-hidden="true">
      <rect x="0" y="0" width="100" height="1.4" fill="#94a3b8" opacity="0.5" />
      <polygon
        points="0,0.6 5,0.6 14,7.4 9,7.4"
        fill="#475569"
        stroke="#0f172a"
        strokeWidth="0.4"
      />
      <polygon
        points="100,0.6 95,0.6 86,7.4 91,7.4"
        fill="#475569"
        stroke="#0f172a"
        strokeWidth="0.4"
      />
    </svg>
  );
}

/**
 * Un technicien du quai : casque de chantier jaune, gilet fluo à bandes
 * réfléchissantes, pantalon de travail bleu et chaussures de sécurité.
 */
function WorkerFigure({ x = 0, delay = 0 }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <g className="magtris-tech-figure" style={{ animationDelay: `${delay}s` }}>
        <line
          className="magtris-tech-arm"
          x1="6.4"
          y1="12"
          x2="10.4"
          y2="13.4"
          stroke="#d9f99d"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        {/* tête et casque de chantier */}
        <circle cx="4.6" cy="5.4" r="3" fill="#f0c090" />
        <path
          d="M1.5 5.3 A3.1 3.1 0 0 1 7.7 5.3 Z"
          fill="#f8fafc"
          stroke="#94a3b8"
          strokeWidth="0.35"
        />
        {/* gilet fluo à bandes réfléchissantes */}
        <rect x="2" y="8.4" width="5.4" height="12" rx="2" fill="#d9f99d" />
        <rect x="2" y="11" width="5.4" height="0.9" fill="#f8fafc" />
        <rect x="2" y="14.6" width="5.4" height="0.9" fill="#f8fafc" />
        {/* pantalon de travail */}
        <line
          x1="3.2"
          y1="20"
          x2="2.6"
          y2="30"
          stroke="#1e3a8a"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <line
          x1="6.2"
          y1="20"
          x2="7"
          y2="30"
          stroke="#1e3a8a"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        {/* chaussures de sécurité */}
        <rect x="1.2" y="30" width="4.2" height="1.8" rx="0.9" fill="#111827" />
        <rect x="5.8" y="30" width="4.2" height="1.8" rx="0.9" fill="#111827" />
      </g>
    </g>
  );
}

/** Techniciens du quai : ils poussent les éléments vers le véhicule. */
function Technicians({ side }) {
  return (
    <svg
      className={`magtris-tech magtris-tech--${side}`}
      viewBox="0 0 24 42"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
    >
      <WorkerFigure x={0} delay={0} />
      <WorkerFigure x={11} delay={0.45} />
    </svg>
  );
}

/** Technicien qui apporte un élément depuis l'extérieur du quai. */
function Porter() {
  return (
    <svg className="magtris-porter" viewBox="0 0 14 34" aria-hidden="true">
      <g className="magtris-porter-walk">
        {/* tête et casque de chantier */}
        <circle cx="5" cy="4.3" r="2.7" fill="#f0c090" />
        <path
          d="M2.3 4.2 A2.7 2.7 0 0 1 7.7 4.2 Z"
          fill="#f8fafc"
          stroke="#94a3b8"
          strokeWidth="0.3"
        />
        {/* gilet fluo à bandes réfléchissantes */}
        <rect x="2.6" y="7" width="5" height="11" rx="2" fill="#d9f99d" />
        <rect x="2.6" y="9.4" width="5" height="0.8" fill="#f8fafc" />
        <rect x="2.6" y="12.4" width="5" height="0.8" fill="#f8fafc" />
        {/* pantalon de travail */}
        <line
          x1="3.8"
          y1="18"
          x2="3"
          y2="27"
          stroke="#1e3a8a"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <line
          x1="6.4"
          y1="18"
          x2="7.4"
          y2="27"
          stroke="#1e3a8a"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        {/* chaussures de sécurité */}
        <rect x="1.4" y="27" width="4.4" height="1.8" rx="0.9" fill="#111827" />
        <rect x="6" y="27" width="4.4" height="1.8" rx="0.9" fill="#111827" />
      </g>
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
  const [quai, setQuai] = useState([]);
  const [rowsLoaded, setRowsLoaded] = useState(0);
  const [score, setScore] = useState(0);
  const [status, setStatus] = useState('idle'); // idle | playing | paused | won | lost
  const [mode, setMode] = useState('solo');
  const [summary, setSummary] = useState(null);
  const [deadline, setDeadline] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [bubble, setBubble] = useState('');
  const [carry, setCarry] = useState(null);
  const [settings, setSettings] = useState({ phrases: DRIVER_LINES, options: DEFAULT_OPTIONS });

  // Duel
  const [match, setMatch] = useState(null);
  const [opponentId, setOpponentId] = useState('');
  const [battleLevel, setBattleLevel] = useState('vl');
  const [battleResult, setBattleResult] = useState(null);
  const [duelHistory, setDuelHistory] = useState([]);
  const [inviteNow, setInviteNow] = useState(() => Date.now());
  const [resumeMatch, setResumeMatch] = useState(null);
  const [savedSolo, setSavedSolo] = useState(null);

  const startedAt = useRef(0);
  const matchRef = useRef(null);
  matchRef.current = match;
  // Refs lues par les minuteurs : elles évitent qu'ils rejouent un
  // élément déjà posé ou une partie déjà finie.
  const pieceRef = useRef(null);
  const boardRef = useRef(null);
  const lockRef = useRef(null);
  const endGameRef = useRef(null);
  const lastLockedRef = useRef(null);
  const quaiUids = useRef([]);
  const scoreRef = useRef(0);
  const rowsRef = useRef(0);
  const statusRef = useRef('idle');
  // Dernier état de la partie solo : sert à la sauvegarde locale.
  const soloSnapshotRef = useRef(null);

  pieceRef.current = piece;
  boardRef.current = board;
  scoreRef.current = score;
  rowsRef.current = rowsLoaded;
  statusRef.current = status;
  soloSnapshotRef.current = {
    levelId: level?.id || null,
    board,
    piece,
    quai,
    score,
    rowsLoaded,
    timeLeft,
  };

  const myId = currentUser?.id;
  const unlocked = profile.unlocked || ['vl'];
  const driverLines = settings.phrases?.length ? settings.phrases : DRIVER_LINES;
  const gravityMs = settings.options?.gravityMs || GRAVITY_MS;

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

  // Réglages du jeu (phrases, vitesse, temps) : ils viennent de l'API et
  // valent pour tous les joueurs. Les valeurs par défaut servent de repli.
  useEffect(() => {
    let cancelled = false;
    api
      .request('/magtris/settings')
      .then((data) => {
        if (cancelled || !data?.settings) return;
        setSettings({
          phrases: data.settings.phrases?.length ? data.settings.phrases : DRIVER_LINES,
          options: { ...DEFAULT_OPTIONS, ...(data.settings.options || {}) },
        });
      })
      .catch(() => {
        /* les réglages par défaut suffisent */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ─── Invitation déjà reçue ou duel déjà accepté ─────────────────
  useEffect(() => {
    let cancelled = false;
    api
      .request('/magtris/matches')
      .then((data) => {
        if (cancelled) return;
        const matches = data?.matches || [];
        const invite = matches.find((item) => item.status === 'pending' && item.guestId === myId);
        if (invite) {
          setMatch(invite);
          setScreen('battle-invite');
          return;
        }
        // Un duel accepté pendant que l'hôte était ailleurs se reprend ici.
        const running = matches.find(
          (item) => item.status === 'playing' && (item.hostId === myId || item.guestId === myId),
        );
        if (running) setResumeMatch(running);
      })
      .catch(() => {
        /* silencieux : le menu reste utilisable */
      });
    return () => {
      cancelled = true;
    };
  }, [myId]);

  // ─── Partie solo laissée en cours : relue à chaque retour au menu ─
  useEffect(() => {
    if (!myId || screen !== 'menu') return;
    setSavedSolo(loadSoloGame(myId));
  }, [myId, screen]);

  // Sauvegarde pendant la partie : sortie du jeu ou fermeture d'onglet.
  useEffect(() => {
    if (!myId || status !== 'playing' || mode !== 'solo' || screen !== 'play') return undefined;
    const save = () => saveSoloGame(myId, soloSnapshotRef.current);
    save();
    const timer = setInterval(save, 2000);
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', save);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', save);
    };
  }, [myId, status, mode, screen]);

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

  const loadLeaderboard = useCallback(async (mode = 'solo') => {
    setBusy(true);
    setError('');
    try {
      // Le serveur sépare les scores solo et les scores de duel.
      const data = await api.request(`/magtris/leaderboard?mode=${mode}`);
      setLeaderboard(data);
      setScreen('leaderboard');
    } catch {
      setError('Classement indisponible.');
    } finally {
      setBusy(false);
    }
  }, []);

  const openLeaderboard = useCallback(() => loadLeaderboard('solo'), [loadLeaderboard]);

  // ─── Démarrage d'une partie ──────────────────────────────────────
  const startGame = useCallback(
    (gameLevel, gameMode, activeMatch = null) => {
      setLevel(gameLevel);
      setBoard(createBoard(gameLevel.cols, gameLevel.rows));
      setPiece(null);
      setQuai(createQuai(QUAI_SIZE));
      setRowsLoaded(0);
      setScore(0);
      setStatus('playing');
      setMode(gameMode);
      setSummary(null);
      setBattleResult(null);
      setSavedSolo(null);
      if (gameMode === 'solo' && myId) clearSoloGame(myId);
      lastLockedRef.current = null;
      // Les réglages peuvent ajouter ou retirer du temps avant le départ.
      const seconds = Math.max(30, gameLevel.timeLimit + (settings.options?.extraSeconds || 0));
      setDeadline(Date.now() + seconds * 1000);
      setTimeLeft(seconds);
      if (activeMatch) setMatch(activeMatch);
      if (!activeMatch) setMatch(null);
      startedAt.current = Date.now();
      setScreen(gameMode === 'battle' ? 'battle-play' : 'play');
    },
    [settings, myId],
  );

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
    async (won, finalScore, loaded, reason = 'full') => {
      if (statusRef.current !== 'playing') return;
      statusRef.current = won ? 'won' : 'lost';
      setStatus(won ? 'won' : 'lost');
      setPiece(null);
      playSound(won ? 'chime' : 'error');
      const payload = {
        level: level?.id,
        score: finalScore,
        rowsLoaded: loaded,
        completed: won,
        mode,
        durationMs: Date.now() - startedAt.current,
      };
      setSummary({ won, score: finalScore, rowsLoaded: loaded, reason });
      if (mode === 'solo' && myId) {
        // Partie terminée : plus rien à reprendre.
        clearSoloGame(myId);
        setSavedSolo(null);
      }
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
    [level, mode, myId],
  );

  endGameRef.current = endGame;

  // ─── Pose de l'élément ───────────────────────────────────────────
  const lock = useCallback(
    (override) => {
      const active = override || piece;
      if (!active || !board || !level) return;
      // Même élément déjà posé (poussé puis minuteur) : on ignore.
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
      // Aucun élément du quai ne rentre par les portes : c'est fini.
      const fits = quai.some((element) => {
        const startRow = level.rows - pieceHeight(element.matrix);
        return Array.from({ length: level.cols }, (_, start) =>
          canPlace(cleared, element.matrix, start, startRow),
        ).some(Boolean);
      });
      if (!fits) {
        endGame(false, newScore, loaded, 'full');
        return;
      }
      playSound(lines > 0 ? 'success' : 'pop');
    },
    [board, endGame, level, piece, quai, reportProgress, rowsLoaded, score],
  );

  lockRef.current = lock;

  // ─── Choix sur le quai ──────────────────────────────────────────
  const chooseFromQuai = useCallback(
    (index) => {
      if (status !== 'playing' || piece || !board || !level) return;
      const { piece: chosen, quai: nextQuai } = takeFromQuai(quai, index);
      if (!chosen) return;
      const spawned = spawnPiece(board, level.cols, chosen);
      if (!spawned) {
        endGame(false, score, rowsLoaded, 'full');
        return;
      }
      setQuai(nextQuai);
      setPiece(spawned);
    },
    [board, endGame, level, piece, quai, rowsLoaded, score, status],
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

  /** Avance d'une case vers la cabine, ou pose l'élément. */
  const stepForward = useCallback(() => {
    if (status !== 'playing' || !piece || !board) return;
    if (canPlace(board, piece.matrix, piece.x, piece.y - 1)) {
      setPiece({ ...piece, y: piece.y - 1 });
    } else {
      lock();
    }
  }, [board, lock, piece, status]);

  /** Pousse l'élément jusqu'au fond du véhicule. */
  const pushIn = useCallback(() => {
    if (status !== 'playing' || !piece || !board) return;
    const pushed = { ...piece, y: pushY(board, piece.matrix, piece.x, piece.y) };
    setPiece(pushed);
    lock(pushed);
  }, [board, lock, piece, status]);

  // ─── Gravité : l'élément monte vers la cabine ───────────────────
  useEffect(() => {
    if (status !== 'playing') return undefined;
    const timer = setInterval(() => {
      const current = pieceRef.current;
      const currentBoard = boardRef.current;
      if (!current || !currentBoard) return;
      if (canPlace(currentBoard, current.matrix, current.x, current.y - 1)) {
        setPiece({ ...current, y: current.y - 1 });
      } else {
        lockRef.current(current);
      }
    }, gravityMs);
    return () => clearInterval(timer);
  }, [gravityMs, status]);

  // ─── Le conducteur parle aux techniciens ───────────────────────
  useEffect(() => {
    if (status !== 'playing') {
      setBubble('');
      return undefined;
    }
    let showTimer;
    let hideTimer;
    let last = -1;

    const schedule = () => {
      showTimer = setTimeout(
        () => {
          let next = Math.floor(Math.random() * driverLines.length);
          if (next === last) next = (next + 1) % driverLines.length;
          last = next;
          setBubble(driverLines[next]);
          hideTimer = setTimeout(() => {
            setBubble('');
            schedule();
          }, 3200);
        },
        3500 + Math.random() * 4500,
      );
    };

    schedule();
    return () => {
      clearTimeout(showTimer);
      clearTimeout(hideTimer);
      setBubble('');
    };
  }, [status, driverLines]);

  // ─── Un technicien apporte le nouvel élément depuis l'extérieur ──
  useLayoutEffect(() => {
    const previous = quaiUids.current;
    quaiUids.current = quai.map((element) => element.uid);
    if (status !== 'playing' || previous.length === 0) return undefined;
    const index = quai.findIndex((element, position) => previous[position] !== element.uid);
    if (index === -1) return undefined;
    const side = index === 0 ? 'left' : index === quai.length - 1 ? 'right' : 'front';
    setCarry({ index, side });
    const timer = setTimeout(() => setCarry(null), 1300);
    return () => clearTimeout(timer);
  }, [quai, status]);

  // ─── Compte à rebours avant le départ ───────────────────────────
  useEffect(() => {
    if (status !== 'playing' || !deadline) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setTimeLeft(left);
      if (left <= 0) endGameRef.current(false, scoreRef.current, rowsRef.current, 'time');
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [deadline, status]);

  // ─── Clavier (bureau et fenêtre réduite) ────────────────────────
  useEffect(() => {
    if (status !== 'playing') return undefined;
    const onKey = (event) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(event.key)) {
        event.preventDefault();
      }
      if (event.key === 'ArrowLeft') move(-1);
      else if (event.key === 'ArrowRight') move(1);
      else if (event.key === 'ArrowDown') stepForward();
      else if (event.key === 'ArrowUp') rotate();
      else if (event.key === ' ') pushIn();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, pushIn, rotate, status, stepForward]);

  // ─── Compte à rebours de l'invitation reçue ─────────────────────
  useEffect(() => {
    if (screen !== 'battle-invite') return undefined;
    setInviteNow(Date.now());
    const timer = setInterval(() => setInviteNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [screen]);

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
          // Le duel n'est plus à reprendre : le menu ne doit pas le proposer.
          setResumeMatch(null);
          const iAmHost = fresh.hostId === myId;
          // Un duel annule garde le statut termine sans vainqueur.
          const cancelled = !fresh.winnerId;
          setBattleResult({
            won: !cancelled && fresh.winnerId === myId,
            cancelled,
            winnerName: cancelled
              ? ''
              : fresh.winnerId === myId
                ? 'Vous'
                : fresh.winnerId === fresh.hostId
                  ? fresh.hostName
                  : fresh.guestName,
            opponentId: iAmHost ? fresh.guestId : fresh.hostId,
            opponentName: iAmHost ? fresh.guestName : fresh.hostName,
            level: fresh.level,
            levelLabel: fresh.levelLabel,
            target: fresh.target,
            myRows: iAmHost ? fresh.hostRows : fresh.guestRows,
            theirRows: iAmHost ? fresh.guestRows : fresh.hostRows,
          });
          setScreen('battle-result');
          if (status === 'playing') {
            setStatus('idle');
            playSound(cancelled ? 'warning' : fresh.winnerId === myId ? 'chime' : 'error');
          }
        }
        if (fresh.status === 'expired') {
          // L'hôte attendait encore : l'invitation a expiré côté serveur.
          setMatch(null);
          setStatus('idle');
          setScreen('menu');
          setError('Invitation expirée.');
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
    // Quitter en cours de partie solo : on garde le dernier état connu.
    if (status === 'playing' && mode === 'solo' && level) {
      saveSoloGame(myId, soloSnapshotRef.current);
    }
    setMatch(null);
    setResumeMatch(null);
    setStatus('idle');
    setScreen('menu');
  }, [match, status, mode, level, myId]);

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

  // ─── Historique des duels et revanche ───────────────────────────
  const openHistory = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api.request('/magtris/matches/history');
      setDuelHistory(data.matches || []);
      setScreen('battle-history');
    } catch {
      setError('Historique indisponible.');
    } finally {
      setBusy(false);
    }
  }, []);

  const rematch = useCallback(async (item) => {
    setBusy(true);
    setError('');
    try {
      const data = await api.request('/magtris/matches', {
        method: 'POST',
        body: JSON.stringify({ opponentId: item.opponentId, level: item.level }),
      });
      setMatch(data.match);
      setScreen('battle-wait');
    } catch (error_) {
      setError(error_?.message || 'Revanche refusée. Un duel est peut-être déjà en cours.');
    } finally {
      setBusy(false);
    }
  }, []);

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

  const resumeSolo = useCallback(() => {
    if (!savedSolo) return;
    const gameLevel =
      MAGTRIS_LEVELS.find((item) => item.id === savedSolo.levelId) || MAGTRIS_LEVELS[0];
    const seconds = Math.max(10, Math.round(savedSolo.timeLeft));
    setLevel(gameLevel);
    setBoard(savedSolo.board);
    setPiece(savedSolo.piece || null);
    setQuai(savedSolo.quai || []);
    setRowsLoaded(Number(savedSolo.rowsLoaded) || 0);
    setScore(Number(savedSolo.score) || 0);
    setStatus('playing');
    setMode('solo');
    setSummary(null);
    setBattleResult(null);
    setMatch(null);
    lastLockedRef.current = null;
    startedAt.current = Date.now();
    setDeadline(Date.now() + seconds * 1000);
    setTimeLeft(seconds);
    setSavedSolo(null);
    setScreen('play');
  }, [savedSolo]);

  // ─── Pause : le chrono et la grille s'arrêtent ─────────
  const paused = status === 'paused';
  const pauseGame = useCallback(() => {
    if (statusRef.current !== 'playing') return;
    setStatus('paused');
    // La partie en pause reste proposée au menu si l'onglet se ferme.
    if (mode === 'solo' && myId) saveSoloGame(myId, soloSnapshotRef.current);
  }, [mode, myId]);

  const resumeGame = useCallback(() => {
    if (statusRef.current !== 'paused') return;
    // On repart avec le temps qui restait au moment de la pause.
    setDeadline(Date.now() + Math.max(1, timeLeft) * 1000);
    setStatus('playing');
  }, [timeLeft]);

  const togglePause = useCallback(() => {
    if (statusRef.current === 'paused') resumeGame();
    else pauseGame();
  }, [pauseGame, resumeGame]);

  // ─── Pause automatique : onglet en arrière-plan ou fenêtre sans focus ──
  // Un appel, un autre onglet ou un changement de fenêtre ne coûte pas de temps.
  useEffect(() => {
    if (screen !== 'play' && screen !== 'battle-play') return undefined;
    const onHide = () => {
      if (document.visibilityState === 'hidden') pauseGame();
    };
    const onBlur = () => pauseGame();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', onBlur);
    };
  }, [screen, pauseGame]);

  const goHome = () => {
    // Quitter en cours de partie solo : elle reste disponible au menu.
    if (status === 'playing' && mode === 'solo' && level) {
      const saved = { ...soloSnapshotRef.current };
      saveSoloGame(myId, saved);
      setSavedSolo(saved);
    }
    setStatus('idle');
    setMatch(null);
    setPiece(null);
    setScreen('menu');
  };

  // ─── Menu ───────────────────────────────────────────────────────
  const savedSoloLevel = savedSolo
    ? MAGTRIS_LEVELS.find((item) => item.id === savedSolo.levelId)
    : null;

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
          {resumeMatch && (
            <Button
              className="magtris-btn primary"
              onClick={() => {
                const gameLevel =
                  MAGTRIS_LEVELS.find((item) => item.id === resumeMatch.level) || MAGTRIS_LEVELS[0];
                startGame(gameLevel, 'battle', resumeMatch);
              }}
            >
              <Play size={16} /> Reprendre le duel en cours
            </Button>
          )}
          {savedSolo && (
            <Button className="magtris-btn primary" onClick={resumeSolo}>
              <Clock size={16} /> Reprendre la partie · {savedSoloLevel ? savedSoloLevel.label : ''}{' '}
              · {formatRemaining(savedSolo.timeLeft * 1000)}
            </Button>
          )}
          <Button className="magtris-btn primary" onClick={() => setScreen('levels')}>
            <Play size={16} /> Jouer seul
          </Button>
          <Button className="magtris-btn" onClick={openPlayers} disabled={busy}>
            <Users size={16} /> Défi à deux
          </Button>
          <Button className="magtris-btn" onClick={openInvites} disabled={busy}>
            <Users size={16} /> Mes invitations
          </Button>
          <Button className="magtris-btn" onClick={openHistory} disabled={busy}>
            <History size={16} /> Historique des duels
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
    const running = status === 'playing';
    const urgent = running && timeLeft <= URGENT_SECONDS;

    return (
      <div className={`magtris magtris-play ${isBattle ? 'magtris-play--battle' : ''}`}>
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
          <div
            className={`magtris-clock ${urgent ? 'is-urgent' : ''} ${
              running || paused ? '' : 'is-done'
            }`}
          >
            <Clock size={14} />
            <strong>
              {running || paused ? formatTime(timeLeft) : summary?.won ? 'à l’heure' : 'parti'}
            </strong>
            <span>{paused ? 'en pause' : running ? 'départ' : 'terminé'}</span>
          </div>
          <Button
            variant="ghost"
            className="magtris-pause"
            onClick={togglePause}
            disabled={!running && !paused}
            aria-label={paused ? 'Reprendre la partie' : 'Mettre en pause'}
          >
            {paused ? <Play size={18} /> : <Pause size={18} />}
          </Button>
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
          <div className={`magtris-truck magtris-truck--${level?.cab || 'van'}`}>
            <div className="magtris-cab-wrap">
              <VehicleCab kind={level?.cab || 'van'} urgent={urgent} />
              {bubble && (
                <div className="magtris-bubble" role="status">
                  {bubble}
                </div>
              )}
            </div>
            <div className="magtris-cargo">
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
              <RearDoors />
            </div>
          </div>

          {/* Pause : la partie est figée jusqu'au clic sur Reprendre. */}
          {paused && (
            <div className="magtris-pause-overlay" role="dialog" aria-label="Partie en pause">
              <p>Partie en pause</p>
              <strong>{formatTime(timeLeft)}</strong>
              <Button className="magtris-btn primary" onClick={togglePause}>
                <Play size={16} /> Reprendre
              </Button>
            </div>
          )}

          {/* Résultat en surimpression : visible sur les petits écrans. */}
          {status !== 'playing' && summary && (
            <div className="magtris-result">
              <h3>
                {summary.won
                  ? 'Véhicule plein !'
                  : summary.reason === 'time'
                    ? 'Le véhicule est parti'
                    : 'Plus de place'}
              </h3>
              <p>
                {formatScore(summary.score)} points · {summary.rowsLoaded} lignes chargées
              </p>
              {summary.won && <p>Il part à l’heure. Bien joué !</p>}
              {summary.reason === 'time' && <p>Le conducteur n’a pas attendu.</p>}
              {error && <p className="magtris-error">{error}</p>}
              <div className="magtris-actions">
                {/* En duel, la partie est liée au serveur : on ne rejoue pas
                    tout seul, on revient au menu pour relancer un défi. */}
                {!isBattle && (
                  <Button
                    className="magtris-btn primary"
                    onClick={() => startGame(level, mode, match)}
                  >
                    Rejouer
                  </Button>
                )}
                <Button className="magtris-btn" onClick={goHome}>
                  Menu
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Quai : collé aux portes arrière, les techniciens amènent les éléments. */}
        <div
          className={`magtris-quai ${piece ? 'is-busy' : ''} ${running || paused ? '' : 'is-done'}`}
        >
          <div className="magtris-quai-head">
            <Users size={13} />
            <span>
              {running || paused
                ? piece && running
                  ? 'Élément poussé'
                  : 'Quai — choisis un élément'
                : 'Chargement terminé'}
            </span>
          </div>
          <div className="magtris-quai-row">
            <Technicians side="left" />
            <div className="magtris-quai-list">
              {quai.map((element, index) => (
                <button
                  key={element.uid}
                  type="button"
                  className={`magtris-quai-item ${
                    carry && carry.index === index ? `is-arriving from-${carry.side}` : ''
                  }`}
                  onClick={() => chooseFromQuai(index)}
                  disabled={!running || Boolean(piece)}
                  aria-label={`Charger ${element.label}`}
                >
                  <QuaiPreview piece={element} />
                  {carry && carry.index === index && <Porter />}
                </button>
              ))}
            </div>
            <Technicians side="right" />
          </div>
        </div>

        {running && piece && (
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
            <Button className="magtris-ctrl" onClick={pushIn} aria-label="Pousser">
              <ArrowUpToLine size={20} />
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
        <p className="magtris-wait">
          Le duel démarre dès que l’invitation est acceptée. L’invitation expire au bout de 5
          minutes.
        </p>
        <Button className="magtris-btn" onClick={cancelMatch}>
          Annuler le défi
        </Button>
      </div>
    );
  }

  // ─── Défi : invitation reçue ────────────────────────────────────
  if (screen === 'battle-invite' && match) {
    const expiresAtMs = match.expiresAt ? Date.parse(match.expiresAt) : 0;
    const remainingMs = expiresAtMs ? expiresAtMs - inviteNow : Number.POSITIVE_INFINITY;
    const isExpired = remainingMs <= 0;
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
        {expiresAtMs > 0 && (
          <p className={isExpired ? 'magtris-error' : 'magtris-wait'} role="status">
            {isExpired
              ? 'Invitation expirée : ce défi n’est plus valable.'
              : `Ce défi expire dans ${formatRemaining(remainingMs)}.`}
          </p>
        )}
        <div className="magtris-actions">
          <Button
            className="magtris-btn primary"
            onClick={() => acceptMatch(match)}
            disabled={isExpired}
          >
            Accepter
          </Button>
          <Button className="magtris-btn" onClick={cancelMatch}>
            {isExpired ? 'Retour au menu' : 'Refuser'}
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
            <h2>
              {battleResult.cancelled
                ? 'Duel annulé'
                : battleResult.won
                  ? 'Duel gagné'
                  : 'Duel perdu'}
            </h2>
            <p>
              {battleResult.cancelled
                ? 'Aucun joueur ne gagne.'
                : battleResult.won
                  ? 'Vous remportez le duel'
                  : 'Victoire de ' + battleResult.winnerName}
            </p>
          </div>
        </header>

        <ul className="magtris-levels">
          <li className="magtris-level">
            <div>
              <strong>
                {battleResult.levelLabel} · {battleResult.target} lignes à charger
              </strong>
              <span>
                Vous : {battleResult.myRows} · {battleResult.opponentName} :{' '}
                {battleResult.theirRows}
              </span>
            </div>
          </li>
        </ul>

        {error && <p className="magtris-error">{error}</p>}

        <div className="magtris-actions">
          <Button
            className="magtris-btn primary"
            onClick={() => rematch(battleResult)}
            disabled={busy || !battleResult.opponentId}
          >
            <Repeat size={14} /> Revanche contre {battleResult.opponentName}
          </Button>
          <Button variant="secondary" className="magtris-btn" onClick={goHome} disabled={busy}>
            Menu
          </Button>
        </div>
      </div>
    );
  }

  // ─── Historique des duels ───────────────────────────────────────
  if (screen === 'battle-history') {
    return (
      <div className="magtris">
        <header className="magtris-head">
          <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
            <ArrowLeft size={18} />
          </Button>
          <div>
            <h2>Historique des duels</h2>
            <p>Les duels terminés. Relance une revanche d'un clic.</p>
          </div>
        </header>

        {error && <p className="magtris-error">{error}</p>}

        {duelHistory.length === 0 ? (
          <p className="magtris-empty">Aucun duel terminé pour le moment.</p>
        ) : (
          <ul className="magtris-levels">
            {duelHistory.map((item) => (
              <li key={item.id} className="magtris-level">
                <div>
                  <strong>
                    {item.won ? 'Gagné' : item.winnerId ? 'Perdu' : 'Annulé'} · {item.opponentName}
                  </strong>
                  <span>
                    {item.levelLabel} · {item.target} lignes à charger
                  </span>
                  <span>
                    Vous : {item.myRows} · Adversaire : {item.theirRows}
                  </span>
                  <span>{formatDay(item.playedAt)}</span>
                </div>
                <Button className="magtris-revanche" onClick={() => rematch(item)} disabled={busy}>
                  <Repeat size={14} /> Revanche
                </Button>
              </li>
            ))}
          </ul>
        )}

        <Button className="magtris-btn" onClick={goHome}>
          Menu
        </Button>
      </div>
    );
  }

  // ─── Classement ─────────────────────────────────────────────────
  const leaderboardMode = leaderboard?.mode === 'battle' ? 'battle' : 'solo';
  return (
    <div className="magtris">
      <header className="magtris-head">
        <Button variant="ghost" className="magtris-back" onClick={goHome} aria-label="Menu">
          <ArrowLeft size={18} />
        </Button>
        <div>
          <h2>Classement</h2>
          <p>
            {leaderboardMode === 'battle'
              ? 'Scores des duels par véhicule'
              : 'Meilleurs scores solo par véhicule'}
          </p>
        </div>
      </header>

      <div className="magtris-rank-switch" role="group" aria-label="Type de classement">
        <Button
          className="magtris-btn"
          aria-pressed={leaderboardMode === 'solo'}
          onClick={() => loadLeaderboard('solo')}
          disabled={busy}
        >
          Solo
        </Button>
        <Button
          className="magtris-btn"
          aria-pressed={leaderboardMode === 'battle'}
          onClick={() => loadLeaderboard('battle')}
          disabled={busy}
        >
          Duels
        </Button>
      </div>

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
