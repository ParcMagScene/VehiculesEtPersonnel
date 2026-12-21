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
  Music,
  Pause,
  Play,
  Repeat,
  RotateCw,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/design-system';

import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import api from '../../utils/api';
import {
  applyCrushBonus,
  canEnterFromQuai,
  canPlace,
  cargoAriaLabel,
  centeredX,
  countFullRows,
  createBoard,
  createPausableTimers,
  createQuai,
  createStuckWorkerCell,
  groupPieces,
  isLevelDone,
  keyboardActionFor,
  MAGTRIS_LEVELS,
  mergePiece,
  penalizeEmptyCells,
  pendingGuestInvites,
  pickFondColumn,
  pushY,
  QUAI_SIZE,
  quaiItemLabel,
  removeWorkers,
  rotateMatrix,
  scoreForPlacement,
  STUCK_WORKER_CHANCE,
  syncUidCounter,
  takeFromQuai,
  workerCellsAt,
} from '../../utils/magtris';
import {
  cargoAxlePositions,
  getCabGeometry,
  MAGTRIS_CAB_FRONT_Y,
  MAGTRIS_CAB_GROUND_HEIGHT,
  MAGTRIS_CAB_ROOF_Y,
  MAGTRIS_CAB_WINDSHIELD_HEIGHT,
  MAGTRIS_CAB_WINDSHIELD_Y,
} from '../../utils/magtrisCabs';
import {
  pauseMagtrisMusic,
  playMagtrisMusic,
  readMagtrisMusicVolume,
  setMagtrisMusicVolume,
  stopMagtrisMusic,
} from '../../utils/magtrisMusic';
import {
  clearSoloGame,
  loadSoloGame,
  savedGameUids,
  saveSoloGame,
} from '../../utils/magtrisResume';
import { playSound } from '../../utils/notificationSound';

const GRAVITY_MS = 750;
// Rythme des allers-retours des techniciens sur le quai.
const QUAI_LEAVE_MS = 280;
const QUAI_ARRIVE_MS = 830;
const QUAI_GAP_MS = 120;
const DEFAULT_OPTIONS = { gravityMs: GRAVITY_MS, extraSeconds: 0 };
const POLL_MS = 2000;
const URGENT_SECONDS = 20;
/** Réponses par défaut des techniciens au conducteur. */
const CREW_REPLIES = ['Ta gueule !', "Ouais c'est ça, ouais…", 'Oh, ça va !'];
/** Probabilité qu'un technicien réponde à une phrase du conducteur. */
const CREW_REPLY_CHANCE = 0.35;
/** Temps passé sur la passerelle avant l'entrée automatique dans le véhicule. */
const STAGING_MS = 2000;
/** Durée du retour rapide du technicien vers le quai après la pose. */
const PUSHER_RETURN_MS = 450;
/** Durée de la marche d'un technicien seul jusqu'au fond du véhicule. */
const ENTRANT_WALK_MS = 1400;
/** En duel : une seule pause, limitée à 30 secondes. */
const DUEL_PAUSE_MS = 30 * 1000;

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
  'case-a': { body: '#2b323c', edge: '#e2e8f0', lid: '#171c23' },
  'case-b': { body: '#303844', edge: '#e2e8f0', lid: '#1a2028' },
  'case-c': { body: '#252b34', edge: '#e2e8f0', lid: '#141920' },
  'case-d': { body: '#343c48', edge: '#e2e8f0', lid: '#1b212a' },
  'beam-a': { body: '#aebccd', edge: '#f1f5f9', lid: '#cbd5e1' },
  'beam-b': { body: '#9fb1c5', edge: '#e2e8f0', lid: '#cbd5e1' },
  'beam-c': { body: '#bcc9d7', edge: '#f8fafc', lid: '#cbd5e1' },
  'beam-d': { body: '#a5b6c9', edge: '#f1f5f9', lid: '#cbd5e1' },
};

/** Flight-case vu de dessus : panneaux noirs, profilés alu à rainures et
 *  rivets, coins à cloche chromés, poignées encastrées et fermetures
 *  papillon sur la grande face. */
function CaseTop({ piece }) {
  const { x, y, w, h, tone } = piece;
  const colors = TONES[tone] || TONES['case-a'];
  const uid = useId().replace(/:/g, '');
  const metalId = `case-metal-${uid}`;
  const chromeId = `case-chrome-${uid}`;
  const panelId = `case-panel-${uid}`;
  const recessId = `case-recess-${uid}`;

  const pad = 0.045;
  const left = x + pad;
  const top = y + pad;
  const width = w - pad * 2;
  const height = h - pad * 2;
  const frame = 0.085;
  const panelLeft = left + frame;
  const panelTop = top + frame;
  const panelWidth = width - frame * 2;
  const panelHeight = height - frame * 2;
  const horizontal = w >= h;

  // Coins chromés.
  const corners = [
    [left + 0.075, top + 0.075],
    [left + width - 0.075, top + 0.075],
    [left + 0.075, top + height - 0.075],
    [left + width - 0.075, top + height - 0.075],
  ];

  // Rivets répartis sur les profilés.
  const rivets = [];
  const rivetGap = 0.34;
  const rivetInset = 0.25;
  for (let rx = left + rivetInset; rx <= left + width - rivetInset + 0.001; rx += rivetGap) {
    rivets.push([rx, top + frame * 0.5], [rx, top + height - frame * 0.5]);
  }
  for (let ry = top + rivetInset; ry <= top + height - rivetInset + 0.001; ry += rivetGap) {
    rivets.push([left + frame * 0.5, ry], [left + width - frame * 0.5, ry]);
  }

  // Fermetures papillon sur la grande face (bas si horizontal, droite si vertical).
  const latches = horizontal
    ? [0.3, 0.7].map((ratio) => ({
        cx: left + width * ratio,
        cy: top + height - frame - 0.13,
        rotate: 0,
      }))
    : [0.3, 0.7].map((ratio) => ({
        cx: left + width - frame - 0.13,
        cy: top + height * ratio,
        rotate: 90,
      }));

  // Poignées encastrées sur le dessus : 2 par grande dimension.
  const dishCols = w >= 2 ? 2 : 1;
  const dishRows = h >= 2 ? 2 : 1;
  const dishWidth = dishCols === 2 ? Math.min(0.55, width * 0.32) : Math.min(0.42, width * 0.48);
  const dishHeight = dishRows === 2 ? Math.min(0.34, height * 0.22) : Math.min(0.26, height * 0.3);
  const dishXs =
    dishCols === 2
      ? [left + width * 0.29, left + width * 0.71]
      : [left + width * (h > w ? 0.38 : 0.5)];
  const dishYs =
    dishRows === 2 ? [top + height * 0.29, top + height * 0.71] : [top + height * 0.42];
  const dishes = [];
  dishYs.forEach((dy) => {
    dishXs.forEach((dx) => dishes.push([dx, dy]));
  });

  return (
    <g>
      <defs>
        <linearGradient id={metalId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f8fafc" />
          <stop offset="0.35" stopColor="#cbd5e1" />
          <stop offset="0.65" stopColor="#94a3b8" />
          <stop offset="1" stopColor="#e2e8f0" />
        </linearGradient>
        <radialGradient id={chromeId} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.4" stopColor="#cbd5e1" />
          <stop offset="0.8" stopColor="#64748b" />
          <stop offset="1" stopColor="#334155" />
        </radialGradient>
        <linearGradient id={panelId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={colors.body} />
          <stop offset="1" stopColor={colors.lid} />
        </linearGradient>
        <linearGradient id={recessId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#05080c" />
          <stop offset="0.55" stopColor="#1f2630" />
          <stop offset="1" stopColor="#3a4350" />
        </linearGradient>
      </defs>

      {/* Profilé alu périphérique et panneau noir. */}
      <rect
        x={left}
        y={top}
        width={width}
        height={height}
        rx={0.11}
        fill={`url(#${metalId})`}
        stroke="#0b1220"
        strokeWidth={0.035}
      />
      <rect
        x={panelLeft}
        y={panelTop}
        width={panelWidth}
        height={panelHeight}
        rx={0.04}
        fill={`url(#${panelId})`}
        stroke="#05080c"
        strokeWidth={0.025}
      />
      <line
        x1={panelLeft + 0.07}
        y1={panelTop + 0.045}
        x2={panelLeft + panelWidth - 0.07}
        y2={panelTop + 0.045}
        stroke="#ffffff"
        strokeWidth={0.018}
        opacity="0.13"
      />

      {/* Rainure du profilé. */}
      <rect
        x={left + 0.045}
        y={top + 0.045}
        width={width - 0.09}
        height={height - 0.09}
        rx={0.075}
        fill="none"
        stroke="#475569"
        strokeWidth={0.02}
        opacity="0.85"
      />

      {/* Rivets. */}
      {rivets.map(([rx, ry], index) => (
        <circle
          key={`rivet-${index}`}
          cx={rx}
          cy={ry}
          r={0.021}
          fill="#f8fafc"
          stroke="#334155"
          strokeWidth={0.008}
        />
      ))}

      {/* Poignées encastrées : rebord alu, cuvette noire, barre alu. */}
      {dishes.map(([dx, dy], index) => (
        <g key={`dish-${index}`}>
          <rect
            x={dx - dishWidth / 2}
            y={dy - dishHeight / 2}
            width={dishWidth}
            height={dishHeight}
            rx={0.055}
            fill={`url(#${metalId})`}
            stroke="#0b1220"
            strokeWidth={0.022}
          />
          <rect
            x={dx - dishWidth / 2 + 0.04}
            y={dy - dishHeight / 2 + 0.04}
            width={Math.max(0.1, dishWidth - 0.08)}
            height={Math.max(0.08, dishHeight - 0.08)}
            rx={0.035}
            fill={`url(#${recessId})`}
            stroke="#05080c"
            strokeWidth={0.015}
          />
          <rect
            x={dx - dishWidth * 0.27}
            y={dy - 0.028}
            width={dishWidth * 0.54}
            height={0.056}
            rx={0.028}
            fill="#94a3b8"
            stroke="#0f172a"
            strokeWidth={0.012}
          />
        </g>
      ))}

      {/* Fermetures papillon : platine alu, ailes et verrou central. */}
      {latches.map((latch, index) => (
        <g
          key={`latch-${index}`}
          transform={`translate(${latch.cx} ${latch.cy}) rotate(${latch.rotate})`}
        >
          <rect
            x={-0.19}
            y={-0.12}
            width={0.38}
            height={0.24}
            rx={0.055}
            fill={`url(#${metalId})`}
            stroke="#0b1220"
            strokeWidth={0.028}
          />
          <rect
            x={-0.15}
            y={-0.08}
            width={0.125}
            height={0.16}
            rx={0.035}
            fill="#64748b"
            stroke="#0f172a"
            strokeWidth={0.012}
          />
          <rect
            x={0.025}
            y={-0.08}
            width={0.125}
            height={0.16}
            rx={0.035}
            fill="#64748b"
            stroke="#0f172a"
            strokeWidth={0.012}
          />
          <circle
            cx={0}
            cy={0}
            r={0.05}
            fill={`url(#${chromeId})`}
            stroke="#0b1220"
            strokeWidth={0.02}
          />
          <circle cx={-0.018} cy={-0.018} r={0.015} fill="#ffffff" opacity="0.8" />
        </g>
      ))}

      {/* Coins à cloche chromés. */}
      {corners.map(([cx, cy], index) => (
        <g key={`corner-${index}`}>
          <circle
            cx={cx}
            cy={cy}
            r={0.095}
            fill={`url(#${chromeId})`}
            stroke="#0b1220"
            strokeWidth={0.03}
          />
          <circle cx={cx - 0.028} cy={cy - 0.028} r={0.028} fill="#ffffff" opacity="0.75" />
        </g>
      ))}
    </g>
  );
}

/** Tube alu : ombre, corps métallique et reflet. */
function BeamTube({ x1, y1, x2, y2, width = 0.07, colors, dim = false }) {
  return (
    <g opacity={dim ? 0.6 : 1}>
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="#0f172a"
        strokeWidth={width + 0.05}
        strokeLinecap="round"
        opacity="0.65"
      />
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={colors.body}
        strokeWidth={width}
        strokeLinecap="round"
      />
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke={colors.edge}
        strokeWidth={Math.max(0.018, width * 0.32)}
        strokeLinecap="round"
        opacity="0.9"
      />
    </g>
  );
}

/** Membrure (lisse) alu, éventuellement coudée en L. */
function BeamChord({ points, width = 0.105, colors }) {
  return (
    <g>
      <polyline
        points={points}
        fill="none"
        stroke="#0f172a"
        strokeWidth={width + 0.055}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.65"
      />
      <polyline
        points={points}
        fill="none"
        stroke={colors.body}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polyline
        points={points}
        fill="none"
        stroke={colors.edge}
        strokeWidth={Math.max(0.022, width * 0.32)}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.9"
      />
    </g>
  );
}

/** Ogive d'extrémité de poutre : collier, nez profilé et goupille. */
function BeamOgive({ x, tipX, y, colors }) {
  const collarEnd = x + 0.145;
  return (
    <g>
      {/* Collier cylindrique */}
      <rect
        x={x - 0.01}
        y={y - 0.135}
        width={0.155}
        height={0.27}
        rx={0.045}
        fill={colors.body}
        stroke="#0f172a"
        strokeWidth="0.035"
      />
      <rect
        x={x + 0.035}
        y={y - 0.105}
        width={0.035}
        height={0.21}
        rx={0.018}
        fill={colors.edge}
        opacity="0.85"
      />

      {/* Nez en ogive dans le sens de la longueur */}
      <path
        d={`M ${collarEnd} ${y - 0.105}
            Q ${collarEnd + 0.13} ${y - 0.125}, ${tipX} ${y - 0.02}
            Q ${tipX + 0.02} ${y}, ${tipX} ${y + 0.02}
            Q ${collarEnd + 0.13} ${y + 0.125}, ${collarEnd} ${y + 0.105} Z`}
        fill={colors.body}
        stroke="#0f172a"
        strokeWidth="0.035"
        strokeLinejoin="round"
      />
      <path
        d={`M ${collarEnd + 0.03} ${y - 0.035}
            Q ${collarEnd + 0.11} ${y - 0.06}, ${tipX - 0.02} ${y - 0.015}`}
        fill="none"
        stroke={colors.edge}
        strokeWidth="0.03"
        strokeLinecap="round"
        opacity="0.85"
      />

      {/* Goupille de verrouillage avec anneau */}
      <rect
        x={collarEnd + 0.025}
        y={y - 0.155}
        width={0.045}
        height={0.31}
        rx={0.022}
        fill="#64748b"
        stroke="#0f172a"
        strokeWidth="0.02"
      />
      <circle
        cx={collarEnd + 0.047}
        cy={y - 0.185}
        r="0.03"
        fill="none"
        stroke={colors.edge}
        strokeWidth="0.022"
      />
    </g>
  );
}

/**
 * Treillis droit dessiné à l'horizontale dans un repère local :
 * `length` cases de long sur une case de large. Les rotations sont
 * appliquées au groupe complet pour garder les membrures et croisillons
 * dans le bon sens.
 */
function BeamTruss({ length, colors, ogive = false }) {
  const yTop = 0.24;
  const yBottom = 0.76;
  const startX = 0.16;
  const endX = ogive ? length - 0.46 : length - 0.16;
  const frames = [0.3];
  for (let index = 1; index < length; index += 1) {
    if (!ogive || index < length - 0.72) frames.push(index);
  }
  frames.push(ogive ? endX - 0.07 : length - 0.3);
  const bays = frames.slice(1).map((x, index) => [frames[index], x]);

  return (
    <g>
      {/* Membrures longitudinales */}
      <BeamChord points={`${startX},${yTop} ${endX},${yTop}`} colors={colors} />
      <BeamChord points={`${startX},${yBottom} ${endX},${yBottom}`} colors={colors} />

      {/* Croisillons : une croix par travée */}
      {bays.map(([fromX, toX], index) => (
        <g key={`bay-${index}`}>
          <BeamTube x1={fromX} y1={yTop} x2={toX} y2={yBottom} width={0.05} colors={colors} />
          <BeamTube x1={fromX} y1={yBottom} x2={toX} y2={yTop} width={0.05} colors={colors} />
        </g>
      ))}

      {/* Traverses aux extrémités et aux jonctions */}
      {frames.map((x, index) => (
        <BeamTube
          key={`frame-${index}`}
          x1={x}
          y1={yTop}
          x2={x}
          y2={yBottom}
          width={index === 0 || index === frames.length - 1 ? 0.085 : 0.07}
          colors={colors}
        />
      ))}

      {/* Ogives : uniquement sur les poutres droites, à une seule extrémité */}
      {ogive && (
        <>
          <BeamOgive x={endX} tipX={length - 0.04} y={yTop} colors={colors} />
          <BeamOgive x={endX} tipX={length - 0.04} y={yBottom} colors={colors} />
        </>
      )}
    </g>
  );
}

/** Treillis coudé en L (2 x 2) : deux bras et un angle de membrure. */
function BeamCornerTruss({ colors }) {
  const outer = '0.24,0.16 0.24,1.76 1.84,1.76';
  const inner = '0.76,0.16 0.76,1.24 1.84,1.24';
  return (
    <g>
      <BeamChord points={outer} colors={colors} />
      <BeamChord points={inner} colors={colors} />

      {/* Croisillons du bras vertical */}
      <BeamTube x1={0.24} y1={0.3} x2={0.76} y2={1.24} width={0.05} colors={colors} />
      <BeamTube x1={0.76} y1={0.3} x2={0.24} y2={1.24} width={0.05} colors={colors} />

      {/* Croisillons du bras horizontal */}
      <BeamTube x1={0.76} y1={1.24} x2={1.7} y2={1.76} width={0.05} colors={colors} />
      <BeamTube x1={0.76} y1={1.76} x2={1.7} y2={1.24} width={0.05} colors={colors} />

      {/* Traverses et angle */}
      <BeamTube x1={0.24} y1={0.3} x2={0.76} y2={0.3} width={0.085} colors={colors} />
      <BeamTube x1={1.7} y1={1.24} x2={1.7} y2={1.76} width={0.085} colors={colors} />
      <BeamTube x1={0.24} y1={1.76} x2={0.76} y2={1.24} width={0.095} colors={colors} />
    </g>
  );
}

/** Treillis en T (3 x 2) : traverse horizontale et jambe centrale. */
function BeamTTruss({ colors }) {
  const yBottom = 0.76;
  const stemLeft = 1.24;
  const stemRight = 1.76;
  const stemFrame = 1.7;
  return (
    <g>
      <BeamTruss length={3} colors={colors} />
      <BeamChord points={`${stemLeft},${yBottom} ${stemLeft},1.84`} colors={colors} />
      <BeamChord points={`${stemRight},${yBottom} ${stemRight},1.84`} colors={colors} />
      <BeamTube
        x1={stemLeft}
        y1={yBottom}
        x2={stemRight}
        y2={stemFrame}
        width={0.05}
        colors={colors}
      />
      <BeamTube
        x1={stemRight}
        y1={yBottom}
        x2={stemLeft}
        y2={stemFrame}
        width={0.05}
        colors={colors}
      />
      <BeamTube
        x1={stemLeft}
        y1={stemFrame}
        x2={stemRight}
        y2={stemFrame}
        width={0.085}
        colors={colors}
      />
    </g>
  );
}

/** Treillis en croix + (3 x 3) : quatre bras autour d'un nœud central. */
function BeamPlusTruss({ colors }) {
  const low = 1.24;
  const high = 1.76;
  const start = 0.16;
  const end = 2.84;
  return (
    <g>
      <BeamChord points={`${start},${low} ${end},${low}`} colors={colors} />
      <BeamChord points={`${start},${high} ${end},${high}`} colors={colors} />
      <BeamChord points={`${low},${start} ${low},${end}`} colors={colors} />
      <BeamChord points={`${high},${start} ${high},${end}`} colors={colors} />

      {/* Croisillons des quatre bras et du nœud central */}
      <BeamTube x1={low} y1={0.3} x2={high} y2={low} width={0.05} colors={colors} />
      <BeamTube x1={high} y1={0.3} x2={low} y2={low} width={0.05} colors={colors} />
      <BeamTube x1={low} y1={high} x2={high} y2={2.7} width={0.05} colors={colors} />
      <BeamTube x1={high} y1={high} x2={low} y2={2.7} width={0.05} colors={colors} />
      <BeamTube x1={0.3} y1={low} x2={low} y2={high} width={0.05} colors={colors} />
      <BeamTube x1={0.3} y1={high} x2={low} y2={low} width={0.05} colors={colors} />
      <BeamTube x1={high} y1={low} x2={2.7} y2={high} width={0.05} colors={colors} />
      <BeamTube x1={high} y1={high} x2={2.7} y2={low} width={0.05} colors={colors} />
      <BeamTube x1={low} y1={low} x2={high} y2={high} width={0.055} colors={colors} />
      <BeamTube x1={high} y1={low} x2={low} y2={high} width={0.055} colors={colors} />

      {/* Traverses aux extrémités des bras */}
      <BeamTube x1={low} y1={0.3} x2={high} y2={0.3} width={0.085} colors={colors} />
      <BeamTube x1={low} y1={2.7} x2={high} y2={2.7} width={0.085} colors={colors} />
      <BeamTube x1={0.3} y1={low} x2={0.3} y2={high} width={0.085} colors={colors} />
      <BeamTube x1={2.7} y1={low} x2={2.7} y2={high} width={0.085} colors={colors} />
    </g>
  );
}

/**
 * Poutre alu vue de dessus : treillis métallique inspiré d'une structure
 * de scène (membrures, traverses et croisillons en croix).
 * Les poutres droites ont une ogive à une seule extrémité ; les L, T et
 * croix n'en ont pas. Le treillis suit la rotation de la pièce.
 */
function BeamTop({ piece }) {
  const { x, y, w, h, tone } = piece;
  const colors = TONES[tone] || TONES['beam-a'];
  const occupied = new Set((piece.cells || []).map(([col, row]) => `${col - x}-${row - y}`));

  // Poutre droite verticale : le treillis horizontal est tourné d'un quart
  // de tour dans la largeur de la pièce.
  if (w === 1 && h > 1) {
    return (
      <g transform={`translate(${x + 1} ${y}) rotate(90)`}>
        <BeamTruss length={h} colors={colors} ogive />
      </g>
    );
  }

  // Poutre droite horizontale.
  if (h === 1) {
    return (
      <g transform={`translate(${x} ${y})`}>
        <BeamTruss length={w} colors={colors} ogive />
      </g>
    );
  }

  // Poutre en L : on repère le coin manquant pour faire pivoter le L.
  if (w === 2 && h === 2) {
    const corners = [
      [1, 0, 0],
      [1, 1, 90],
      [0, 1, 180],
      [0, 0, 270],
    ];
    const missing = corners.find(([col, row]) => !occupied.has(`${col}-${row}`));
    const angle = missing ? missing[2] : 0;
    return (
      <g transform={`translate(${x} ${y}) rotate(${angle} 1 1)`}>
        <BeamCornerTruss colors={colors} />
      </g>
    );
  }

  // Poutre en T couchée (3 x 2) : barre en haut ou en bas.
  if (w === 3 && h === 2) {
    const barTop = [0, 1, 2].every((col) => occupied.has(`${col}-0`));
    return (
      <g transform={`translate(${x} ${y})${barTop ? '' : ' rotate(180 1.5 1)'}`}>
        <BeamTTruss colors={colors} />
      </g>
    );
  }

  // Poutre en T debout (2 x 3) : barre à droite ou à gauche.
  if (w === 2 && h === 3) {
    const barRight = [0, 1, 2].every((row) => occupied.has(`1-${row}`));
    return (
      <g
        transform={
          barRight ? `translate(${x + 2} ${y}) rotate(90)` : `translate(${x} ${y + 3}) rotate(-90)`
        }
      >
        <BeamTTruss colors={colors} />
      </g>
    );
  }

  // Poutre en croix (+).
  if (w === 3 && h === 3) {
    return (
      <g transform={`translate(${x} ${y})`}>
        <BeamPlusTruss colors={colors} />
      </g>
    );
  }

  return (
    <g transform={`translate(${x} ${y})`}>
      <BeamTruss length={Math.max(w, h)} colors={colors} />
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

/** Technicien coincé, vu de dessus : une seule case, casque et gilet fluo. */
function WorkerTop({ x = 0, y = 0, tile = true }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {tile && (
        <rect x="0.08" y="0.08" width="0.84" height="0.84" rx="0.16" fill="#1e293b" opacity="0.5" />
      )}
      {/* jambes et chaussures */}
      <line
        x1="0.38"
        y1="0.7"
        x2="0.34"
        y2="0.9"
        stroke="#365314"
        strokeWidth="0.14"
        strokeLinecap="round"
      />
      <line
        x1="0.62"
        y1="0.7"
        x2="0.66"
        y2="0.9"
        stroke="#365314"
        strokeWidth="0.14"
        strokeLinecap="round"
      />
      <rect x="0.23" y="0.84" width="0.2" height="0.11" rx="0.05" fill="#292524" />
      <rect x="0.57" y="0.84" width="0.2" height="0.11" rx="0.05" fill="#292524" />
      {/* bras et gants */}
      <line
        x1="0.27"
        y1="0.45"
        x2="0.13"
        y2="0.3"
        stroke="#0ea5e9"
        strokeWidth="0.14"
        strokeLinecap="round"
      />
      <line
        x1="0.73"
        y1="0.45"
        x2="0.87"
        y2="0.6"
        stroke="#0ea5e9"
        strokeWidth="0.14"
        strokeLinecap="round"
      />
      <circle cx="0.13" cy="0.3" r="0.075" fill="#7c3aed" />
      <circle cx="0.87" cy="0.6" r="0.075" fill="#7c3aed" />
      {/* gilet fluo à bandes réfléchissantes */}
      <rect
        x="0.26"
        y="0.35"
        width="0.48"
        height="0.46"
        rx="0.13"
        fill="#fde047"
        stroke="#0f172a"
        strokeWidth="0.025"
      />
      <rect x="0.26" y="0.47" width="0.48" height="0.06" fill="#f8fafc" />
      <circle cx="0.5" cy="0.64" r="0.045" fill="#0f172a" opacity="0.5" />
      {/* tête, casque et visière */}
      <circle cx="0.5" cy="0.26" r="0.17" fill="#f1c7a3" />
      <path
        d="M 0.31 0.25 A 0.19 0.19 0 0 1 0.69 0.25 Q 0.69 0.12 0.5 0.1 Q 0.31 0.12 0.31 0.25 Z"
        fill="#f8fafc"
        stroke="#64748b"
        strokeWidth="0.025"
      />
      <rect x="0.37" y="0.27" width="0.26" height="0.07" rx="0.035" fill="#fef9c3" />
    </g>
  );
}

/** Un élément, vu de dessus, découpé sur ses cases. */
function PieceDrawing({ piece }) {
  const clipId = `magtris-${useId().replace(/:/g, '')}`;
  const cells = piece.cells || [];
  const drawing =
    piece.kind === 'beam' ? (
      <BeamTop piece={piece} />
    ) : piece.kind === 'worker' ? (
      <WorkerTop x={piece.x || 0} y={piece.y || 0} />
    ) : (
      <CaseTop piece={piece} />
    );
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

/** Tache de sang persistante sur une case du chargement. */
function GoreSplat({ splat }) {
  const { x, y, angle = 0, size = 1 } = splat;
  return (
    <g transform={`translate(${x + 0.5} ${y + 0.5}) rotate(${angle}) scale(${size})`}>
      <ellipse cx="0" cy="0.05" rx="0.42" ry="0.31" fill="#7f1d1d" opacity="0.92" />
      <ellipse cx="-0.08" cy="-0.03" rx="0.27" ry="0.2" fill="#b91c1c" />
      <ellipse cx="0.12" cy="0.11" rx="0.18" ry="0.13" fill="#dc2626" opacity="0.85" />
      <path
        d="M -0.34 -0.13 Q -0.58 -0.28 -0.48 -0.42 Q -0.36 -0.32 -0.26 -0.22 Z"
        fill="#b91c1c"
      />
      <circle cx="0.52" cy="-0.3" r="0.055" fill="#dc2626" />
      <circle cx="0.44" cy="-0.48" r="0.035" fill="#b91c1c" />
      <circle cx="-0.46" cy="0.34" r="0.05" fill="#b91c1c" />
      <circle cx="0.35" cy="0.43" r="0.032" fill="#dc2626" />
      <path d="M -0.14 0.28 Q 0.08 0.55 0.26 0.34 Q 0.18 0.22 0.02 0.2 Z" fill="#991b1b" />
      <path
        d="M 0.2 -0.16 L 0.36 -0.26 L 0.4 -0.08 Z"
        fill="#fde047"
        stroke="#a16207"
        strokeWidth="0.025"
      />
    </g>
  );
}

/** Gerbe de sang qui gicle au moment de l'écrasement. */
function GoreBurst({ x, y }) {
  return (
    <g transform={`translate(${x + 0.5} ${y + 0.5})`}>
      <g className="magtris-gore-burst-figure">
        <circle cx="0" cy="0" r="0.22" fill="#dc2626" opacity="0.9" />
        <path d="M -0.16 0 L -0.72 -0.34 L -0.58 0.08 Z" fill="#b91c1c" />
        <path d="M 0.12 -0.12 L 0.68 -0.52 L 0.52 -0.04 Z" fill="#dc2626" />
        <path d="M 0.08 0.14 L 0.48 0.62 L 0.12 0.48 Z" fill="#991b1b" />
        <path d="M -0.12 0.16 L -0.5 0.62 L -0.16 0.42 Z" fill="#b91c1c" />
        <circle cx="-0.46" cy="-0.48" r="0.07" fill="#ef4444" />
        <circle cx="0.5" cy="-0.52" r="0.055" fill="#dc2626" />
        <circle cx="0.52" cy="0.36" r="0.045" fill="#ef4444" />
        <circle cx="-0.54" cy="0.34" r="0.05" fill="#b91c1c" />
      </g>
    </g>
  );
}

/** Cabine du véhicule, vue de dessus, et conducteur qui attend. */
function VehicleCab({ kind, urgent }) {
  // Cabine centrée sur l'axe du véhicule ; le conducteur attend à gauche,
  // devant la porte conducteur ouverte.
  const cab = getCabGeometry(kind);
  const cabLeft = cab.left;
  const cabRight = cab.right;
  const cabWidth = cab.width;
  const roofInset = 2.5;
  const roofTop = MAGTRIS_CAB_ROOF_Y;
  const roofBottom = cab.roofBottom;
  const roofInnerWidth = cabWidth - roofInset * 2;
  // Conducteur : largeur doublée, hauteur doublée puis réduite de 30 % (x 1,4).
  // Il descend jusqu'au sol et reste dans la marge gauche du viewBox.
  const driverScaleX = 2;
  const driverScaleY = 1.4;
  const driverX = cabLeft - 18.6;
  const driverY = cab.bottom + MAGTRIS_CAB_GROUND_HEIGHT - 0.6 - 18.3 * driverScaleY;
  const headlightWidth = cabWidth > 60 ? 9 : 6;
  const mirrorWidth = kind === 'van' ? 2.4 : 3.2;
  const mirrorHeight = kind === 'van' ? 1.6 : 2.2;
  const doorY = MAGTRIS_CAB_WINDSHIELD_Y + MAGTRIS_CAB_WINDSHIELD_HEIGHT + 2;
  const doorLength = kind === 'semi' ? 13 : kind === 'truck' ? 12 : 11;
  // Sur la semi, le second essieu reste en avant des pots d'échappement.
  const cabWheelTops = cab.cabAxles === 2 ? [roofTop + 1, roofBottom - 18] : [roofTop + 1];

  return (
    <svg className="magtris-cab" viewBox={`-12 0 120 ${cab.viewBoxHeight}`} aria-hidden="true">
      {/* sol et châssis */}
      <rect
        x="0"
        y={cab.bottom}
        width="100"
        height={MAGTRIS_CAB_GROUND_HEIGHT}
        rx="1"
        fill="#0b1220"
      />
      {/* porte conducteur ouverte, côté gauche */}
      <g transform={`translate(${cabLeft} ${doorY}) rotate(70)`}>
        <rect
          x="-1.5"
          y="0"
          width="3.2"
          height={doorLength}
          rx="0.8"
          fill={cab.body}
          stroke="#0f172a"
          strokeWidth="0.5"
        />
        <rect
          x="-0.55"
          y="2.2"
          width="1.2"
          height={doorLength - 4.4}
          rx="0.5"
          fill="#93c5fd"
          opacity="0.9"
        />
        <circle cx="0.1" cy={doorLength - 1.8} r="0.38" fill="#cbd5e1" />
      </g>
      {/* cabine, centrée, plus haute selon le type de véhicule */}
      <rect
        x={cabLeft}
        y={MAGTRIS_CAB_FRONT_Y}
        width={cabWidth}
        height={cab.height}
        rx={kind === 'van' ? 4 : 3.4}
        fill={cab.body}
        stroke="#0f172a"
        strokeWidth="0.7"
      />
      {/* pare-brise : un peu moins haut pour tous les véhicules */}
      <rect
        x={cabLeft + roofInset}
        y={MAGTRIS_CAB_WINDSHIELD_Y}
        width={roofInnerWidth}
        height={MAGTRIS_CAB_WINDSHIELD_HEIGHT}
        rx="2"
        fill="#93c5fd"
      />
      {/* toit, deux fois plus haut, habillé selon le type de véhicule */}
      <rect
        x={cabLeft + roofInset}
        y={roofTop}
        width={roofInnerWidth}
        height={cab.roofHeight}
        rx="1.6"
        fill={cab.roof}
      />
      {kind === 'van' && (
        <>
          {/* galerie de toit */}
          <line
            x1={cabLeft + cabWidth * 0.32}
            y1={roofTop + 3}
            x2={cabLeft + cabWidth * 0.32}
            y2={cab.roofBottom - 3}
            stroke="#94a3b8"
            strokeWidth="0.5"
          />
          <line
            x1={cabLeft + cabWidth * 0.68}
            y1={roofTop + 3}
            x2={cabLeft + cabWidth * 0.68}
            y2={cab.roofBottom - 3}
            stroke="#94a3b8"
            strokeWidth="0.5"
          />
          <line
            x1={cabLeft + roofInset + 2}
            y1={roofTop + cab.roofHeight * 0.35}
            x2={cabRight - roofInset - 2}
            y2={roofTop + cab.roofHeight * 0.35}
            stroke="#94a3b8"
            strokeWidth="0.5"
          />
          <line
            x1={cabLeft + roofInset + 2}
            y1={roofTop + cab.roofHeight * 0.7}
            x2={cabRight - roofInset - 2}
            y2={roofTop + cab.roofHeight * 0.7}
            stroke="#94a3b8"
            strokeWidth="0.5"
          />
        </>
      )}
      {kind === 'truck' && (
        <>
          {/* déflecteur de toit et gyrophare */}
          <rect
            x={cabLeft + 4}
            y={cab.roofBottom - 8}
            width={cabWidth - 8}
            height="4.2"
            rx="1.2"
            fill="#64748b"
            opacity="0.8"
          />
          <rect x={50 - 2.2} y={roofTop + 1.4} width="4.4" height="2.2" rx="1" fill="#f59e0b" />
        </>
      )}
      {kind === 'semi' && (
        <>
          {/* déflecteur haut et trappe de toit */}
          <rect
            x={cabLeft + 4}
            y={cab.roofBottom - 9}
            width={cabWidth - 8}
            height="4.6"
            rx="1.3"
            fill="#64748b"
            opacity="0.8"
          />
          <rect
            x="43"
            y={roofTop + 3.5}
            width="14"
            height="5"
            rx="1.4"
            fill="#475569"
            stroke="#94a3b8"
            strokeWidth="0.4"
          />
        </>
      )}
      {/* antennes radio, à l'arrière, en dépassement du gabarit */}
      {cab.antennas > 1 && (
        <g>
          <circle
            cx={cabLeft}
            cy={roofBottom - 7}
            r="0.9"
            fill="#cbd5e1"
            stroke="#0f172a"
            strokeWidth="0.4"
          />
          <line
            x1={cabLeft}
            y1={roofBottom - 7}
            x2={cabLeft - 8}
            y2={roofBottom - 14}
            stroke="#cbd5e1"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </g>
      )}
      <g>
        <circle
          cx={cabRight}
          cy={roofBottom - 7}
          r="0.9"
          fill="#cbd5e1"
          stroke="#0f172a"
          strokeWidth="0.4"
        />
        <line
          x1={cabRight}
          y1={roofBottom - 7}
          x2={cabRight + 8}
          y2={roofBottom - 14}
          stroke="#cbd5e1"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
      </g>
      {kind === 'semi' && (
        <>
          {/* pots d'échappement à l'arrière de la cabine */}
          <circle
            cx={cabLeft - 1}
            cy={roofBottom - 1.5}
            r="1.7"
            fill="#94a3b8"
            stroke="#0f172a"
            strokeWidth="0.6"
          />
          <circle cx={cabLeft - 1} cy={roofBottom - 1.5} r="0.85" fill="#0f172a" />
          <circle
            cx={cabRight + 1}
            cy={roofBottom - 1.5}
            r="1.7"
            fill="#94a3b8"
            stroke="#0f172a"
            strokeWidth="0.6"
          />
          <circle cx={cabRight + 1} cy={roofBottom - 1.5} r="0.85" fill="#0f172a" />
        </>
      )}
      {/* roues de la cabine, en léger dépassement */}
      {cabWheelTops.map((top, index) => (
        <g key={`cab-wheel-${index}`}>
          <rect
            x={cabLeft - 2.2}
            y={top}
            width="3.8"
            height="13"
            rx="1.4"
            fill="#0f172a"
            stroke="#334155"
            strokeWidth="0.5"
          />
          <rect
            x={cabRight - 1.6}
            y={top}
            width="3.8"
            height="13"
            rx="1.4"
            fill="#0f172a"
            stroke="#334155"
            strokeWidth="0.5"
          />
        </g>
      ))}
      {/* phares */}
      <rect x={cabLeft + 2} y="1.5" width={headlightWidth} height="2.5" rx="0.8" fill="#fde68a" />
      <rect
        x={cabRight - headlightWidth - 2}
        y="1.5"
        width={headlightWidth}
        height="2.5"
        rx="0.8"
        fill="#fde68a"
      />
      {/* rétroviseurs */}
      <rect x={cabRight} y="11" width={mirrorWidth} height={mirrorHeight} rx="0.7" fill="#cbd5e1" />
      <rect
        x={cabLeft - mirrorWidth}
        y="11"
        width={mirrorWidth}
        height={mirrorHeight}
        rx="0.7"
        fill="#cbd5e1"
      />
      {/* conducteur, à gauche de la cabine */}
      <g transform={`translate(${driverX} ${driverY}) scale(${driverScaleX} ${driverScaleY})`}>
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

/** Tenues des techniciens du quai : chacun a la sienne. L'équipe compte
 *  des femmes et des hommes, avec casques, gilets et pantalons différents. */
const WORKER_LOOKS = {
  ama: {
    skin: '#8d5524',
    hair: '#1c120c',
    hairStyle: 'ponytail',
    beard: false,
    lips: '#be123c',
    helmet: '#f472b6',
    helmetDark: '#be185d',
    vest: '#fb923c',
    stripe: '#fef9c3',
    collar: '#fdba74',
    sleeve: '#f97316',
    glove: '#b91c1c',
    pants: '#1e3a8a',
    boots: '#0f172a',
  },
  theo: {
    skin: '#f3c7a1',
    hair: '#6b4423',
    hairStyle: 'short',
    beard: false,
    lips: '#7c2d12',
    helmet: '#facc15',
    helmetDark: '#ca8a04',
    vest: '#bef264',
    stripe: '#f8fafc',
    collar: '#ecfccb',
    sleeve: '#84cc16',
    glove: '#334155',
    pants: '#334155',
    boots: '#111827',
  },
  lea: {
    skin: '#fbd3b6',
    hair: '#b45309',
    hairStyle: 'bun',
    beard: false,
    lips: '#be123c',
    helmet: '#f8fafc',
    helmetDark: '#64748b',
    vest: '#fde047',
    stripe: '#f8fafc',
    collar: '#fef08a',
    sleeve: '#0ea5e9',
    glove: '#7c3aed',
    pants: '#365314',
    boots: '#292524',
  },
  karim: {
    skin: '#c68642',
    hair: '#0f172a',
    hairStyle: 'short',
    beard: true,
    lips: '#7c2d12',
    helmet: '#38bdf8',
    helmetDark: '#0369a1',
    vest: '#f87171',
    stripe: '#fff7ed',
    collar: '#fecaca',
    sleeve: '#dc2626',
    glove: '#facc15',
    pants: '#57534e',
    boots: '#1c1917',
  },
};

/**
 * Un technicien du quai : casque de chantier, gilet à bandes réfléchissantes,
 * pantalon de travail et chaussures de sécurité. Sa tenue vient de `look`.
 * Le bras tendu pousse l'élément vers l'intérieur du quai.
 */
function WorkerFigure({ look }) {
  const {
    skin,
    hair,
    hairStyle,
    beard,
    lips,
    helmet,
    helmetDark,
    vest,
    stripe,
    collar,
    sleeve,
    glove,
    pants,
    boots,
  } = look;

  return (
    <>
      {/* Trait de vitesse derrière le technicien quand il pousse. */}
      <g className="magtris-tech-trail" stroke="#fde68a" strokeWidth="0.9" strokeLinecap="round">
        <line x1="0.3" y1="15.4" x2="1.6" y2="15.4" />
        <line x1="0.5" y1="18.4" x2="1.8" y2="18.4" />
      </g>
      <g className="magtris-tech-figure">
        {/* cheveux derrière la tête (queue de cheval, chignon ou cheveux longs) */}
        {hairStyle === 'ponytail' && (
          <path
            d="M2.4 4.8 C0.5 5.5 0.3 8.6 1.5 10.4 C2.4 11.4 3.6 10.8 3.4 9.5 C2.5 8.2 2.7 6.2 3.5 5.4 Z"
            fill={hair}
          />
        )}
        {hairStyle === 'bun' && <circle cx="1.8" cy="4.4" r="1.7" fill={hair} />}
        {hairStyle === 'long' && (
          <rect x="2.2" y="4.6" width="6.4" height="5.6" rx="2.4" fill={hair} />
        )}
        {hairStyle === 'short' && (
          <path
            d="M2.4 5.4 C2.5 4.4 3.0 3.7 3.7 3.3 L3.7 6.6 C3.0 6.4 2.5 6.0 2.4 5.4 Z"
            fill={hair}
          />
        )}

        {/* jambes et chaussures de sécurité */}
        <line
          x1="4.3"
          y1="20.2"
          x2="3.6"
          y2="30"
          stroke={pants}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        <line
          x1="6.9"
          y1="20.2"
          x2="7.6"
          y2="30"
          stroke={pants}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        <rect x="1.4" y="29.8" width="4.3" height="2.1" rx="0.95" fill={boots} />
        <rect x="5.8" y="29.8" width="4.5" height="2.1" rx="0.95" fill={boots} />

        {/* gilet fluo à bandes réfléchissantes */}
        <rect x="2.6" y="8.6" width="5.8" height="12" rx="2.2" fill={vest} />
        <rect x="2.6" y="11.4" width="5.8" height="1" fill={stripe} />
        <rect x="2.6" y="15.2" width="5.8" height="1" fill={stripe} />
        <rect x="4.4" y="8.6" width="1.8" height="1.7" fill={collar} />
        <line
          x1="5.5"
          y1="10.2"
          x2="5.5"
          y2="20.3"
          stroke="#0f172a"
          strokeWidth="0.35"
          opacity="0.35"
        />

        {/* tête, cheveux et barbe */}
        <circle cx="5.4" cy="5.6" r="3.1" fill={skin} />
        {hairStyle === 'long' && (
          <path
            d="M3.0 4.8 C3.4 3.6 4.2 3.2 5.4 3.2 C6.6 3.2 7.4 3.6 7.8 4.8 L7.4 5.6 C6.8 4.6 6.2 4.2 5.4 4.2 C4.6 4.2 4.0 4.6 3.4 5.6 Z"
            fill={hair}
          />
        )}
        {beard && (
          <path
            d="M3.3 6.6 Q3.6 8.9 5.4 8.9 Q7.2 8.9 7.5 6.6 Q6.9 7.9 5.4 7.9 Q3.9 7.9 3.3 6.6 Z"
            fill={hair}
          />
        )}

        {/* yeux et sourire */}
        <circle cx="4.5" cy="5.6" r="0.45" fill="#1f2937" />
        <circle cx="6.3" cy="5.6" r="0.45" fill="#1f2937" />
        <path
          d="M4.5 6.9 Q5.4 7.6 6.3 6.9"
          stroke={lips}
          strokeWidth="0.45"
          fill="none"
          strokeLinecap="round"
        />

        {/* casque de chantier avec visière */}
        <path
          d="M2.0 5.2 A3.4 3.4 0 0 1 8.8 5.2 Z"
          fill={helmet}
          stroke={helmetDark}
          strokeWidth="0.4"
        />
        <rect x="8.3" y="4.9" width="2.3" height="1.05" rx="0.5" fill={helmetDark} />
        <line
          x1="5.4"
          y1="2.0"
          x2="5.4"
          y2="4.4"
          stroke={helmetDark}
          strokeWidth="0.45"
          opacity="0.7"
        />

        {/* bras tendu et main gantée qui poussent l'élément */}
        <g className="magtris-tech-arm">
          <line
            x1="6.8"
            y1="12.2"
            x2="11.6"
            y2="13.4"
            stroke={sleeve}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="12.4" cy="13.6" r="1.5" fill={glove} />
        </g>
      </g>
    </>
  );
}

/** Techniciens du quai : deux par côté, habillés chacun différemment.
 *  Ceux de gauche poussent vers la droite, ceux de droite vers la gauche. */
function Technicians({ side, state = 'waiting' }) {
  const looks =
    side === 'left'
      ? [WORKER_LOOKS.ama, WORKER_LOOKS.theo]
      : [WORKER_LOOKS.lea, WORKER_LOOKS.karim];
  return (
    <div className={`magtris-tech magtris-tech--${side} is-${state}`} aria-hidden="true">
      {looks.map((look) => (
        <svg
          key={look.helmet}
          className="magtris-tech-worker"
          viewBox="0 0 15 33"
          preserveAspectRatio="none"
        >
          <WorkerFigure look={look} />
        </svg>
      ))}
    </div>
  );
}

/** Technicien qui apporte un élément depuis l'extérieur du quai. */
function Porter({ look }) {
  return (
    <svg
      className="magtris-porter"
      viewBox="0 0 15 33"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <g className="magtris-porter-walk">
        <WorkerFigure look={look} />
      </g>
    </svg>
  );
}

/**
 * Technicien vu de dessus qui pousse un élément vers le fond du véhicule.
 * Ses mains touchent le bas de l'élément ; il avance avec lui.
 */
function CargoPusher({ x, y, look }) {
  const { helmet, helmetDark, vest, stripe, collar, sleeve, glove, pants, boots } = look;
  return (
    // Technicien deux fois plus large, hauteur réduite de 30 % (x 1,4).
    <g transform={`translate(${x} ${y}) scale(2 1.4)`}>
      <g className="magtris-pusher-figure">
        <ellipse cx="0" cy="0.72" rx="0.4" ry="0.52" fill="#000" opacity="0.35" />

        {/* Jambes et chaussures de sécurité */}
        <line
          x1="-0.14"
          y1="0.72"
          x2="-0.17"
          y2="1.1"
          stroke={pants}
          strokeWidth="0.18"
          strokeLinecap="round"
        />
        <line
          x1="0.14"
          y1="0.72"
          x2="0.17"
          y2="1.1"
          stroke={pants}
          strokeWidth="0.18"
          strokeLinecap="round"
        />
        <rect x="-0.27" y="1.06" width="0.2" height="0.12" rx="0.055" fill={boots} />
        <rect x="0.07" y="1.06" width="0.2" height="0.12" rx="0.055" fill={boots} />

        {/* Gilet fluo à bandes réfléchissantes */}
        <rect
          x="-0.32"
          y="0.34"
          width="0.64"
          height="0.48"
          rx="0.2"
          fill={vest}
          stroke="#0f172a"
          strokeWidth="0.025"
        />
        <rect x="-0.32" y="0.46" width="0.64" height="0.075" fill={stripe} />
        <rect x="-0.32" y="0.64" width="0.64" height="0.075" fill={stripe} />
        <rect x="-0.1" y="0.34" width="0.2" height="0.07" fill={collar} />

        {/* Bras tendus et mains gantées contre l'élément */}
        <g className="magtris-pusher-arms">
          <path
            d="M -0.28 0.42 Q -0.32 0.18 -0.2 0.02"
            fill="none"
            stroke={sleeve}
            strokeWidth="0.15"
            strokeLinecap="round"
          />
          <path
            d="M 0.28 0.42 Q 0.32 0.18 0.2 0.02"
            fill="none"
            stroke={sleeve}
            strokeWidth="0.15"
            strokeLinecap="round"
          />
          <circle cx="-0.2" cy="0.01" r="0.1" fill={glove} />
          <circle cx="0.2" cy="0.01" r="0.1" fill={glove} />
        </g>

        {/* Casque de chantier avec visière et lampe */}
        <circle cx="0" cy="0.17" r="0.2" fill={look.skin} />
        <path
          d="M -0.23 0.18 A 0.23 0.23 0 0 1 0.23 0.18 Q 0.23 0.32 0 0.34 Q -0.23 0.32 -0.23 0.18 Z"
          fill={helmet}
          stroke={helmetDark}
          strokeWidth="0.03"
        />
        <rect x="-0.17" y="-0.06" width="0.34" height="0.09" rx="0.045" fill={helmetDark} />
        <circle cx="0" cy="0.02" r="0.045" fill="#fef9c3" />
      </g>
    </g>
  );
}

function MagtrisGame({ currentUser }) {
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
  const [crewReply, setCrewReply] = useState(null);
  const [soundOn, setSoundOn] = useState(() => {
    try {
      return localStorage.getItem('magtris:sound') !== 'off';
    } catch {
      return true;
    }
  });
  const [musicOn, setMusicOn] = useState(() => {
    try {
      return localStorage.getItem('magtris:music') === 'on';
    } catch {
      return false;
    }
  });
  const [musicVolume, setMusicVolume] = useState(() => readMagtrisMusicVolume());
  const [carry, setCarry] = useState(null);
  // Uids encore cachés sur le quai (pas encore entrés par les côtés).
  const [quaiHidden, setQuaiHidden] = useState([]);
  // État des deux équipes : away (hors du quai), waiting, pushing.
  const [techState, setTechState] = useState({ left: 'away', right: 'away' });
  const [pusherReturn, setPusherReturn] = useState(null);
  // Technicien seul en train d'entrer dans le camion pour se coincer au fond.
  const [entrant, setEntrant] = useState(null);
  // Techniciens coincés écrasés : compteur pour le bonus, taches de sang.
  const [crushedWorkers, setCrushedWorkers] = useState(0);
  const [bloodSplats, setBloodSplats] = useState([]);
  const [goreBurst, setGoreBurst] = useState(null);
  const [settings, setSettings] = useState({
    phrases: DRIVER_LINES,
    replies: CREW_REPLIES,
    options: DEFAULT_OPTIONS,
  });

  // Duel
  const [match, setMatch] = useState(null);
  const [opponentId, setOpponentId] = useState('');
  const [battleLevel, setBattleLevel] = useState('vl');
  const [battleResult, setBattleResult] = useState(null);
  const [duelHistory, setDuelHistory] = useState([]);
  const [inviteNow, setInviteNow] = useState(() => Date.now());
  const [resumeMatch, setResumeMatch] = useState(null);
  const [savedSolo, setSavedSolo] = useState(null);
  const [duelPauseUsed, setDuelPauseUsed] = useState(false);
  const [duelPauseLeft, setDuelPauseLeft] = useState(0);

  const startedAt = useRef(0);
  const matchRef = useRef(null);
  matchRef.current = match;
  // Refs lues par les minuteurs : elles évitent qu'ils rejouent un
  // élément déjà posé ou une partie déjà finie.
  const pieceRef = useRef(null);
  const soundOnRef = useRef(soundOn);
  const boardRef = useRef(null);
  const lockRef = useRef(null);
  const endGameRef = useRef(null);
  const lastLockedRef = useRef(null);
  const quaiUids = useRef([]);
  const quaiTimersRef = useRef(null);
  const pusherReturnTimersRef = useRef(null);
  const entrantTimersRef = useRef(null);
  const entrantRef = useRef(null);
  const goreTimersRef = useRef(null);
  const scoreRef = useRef(0);
  const rowsRef = useRef(0);
  const crushedWorkersRef = useRef(0);
  const statusRef = useRef('idle');
  // Dernier état de la partie solo : sert à la sauvegarde locale.
  const soloSnapshotRef = useRef(null);
  const duelPauseUsedRef = useRef(false);
  const duelPauseEndsAtRef = useRef(0);
  const lastTickRef = useRef(null);
  const opponentRowsRef = useRef(null);

  pieceRef.current = piece;
  soundOnRef.current = soundOn;

  /** Joue un son du jeu sauf si le joueur les a coupés. */
  const playGameSound = useCallback((type) => {
    if (!soundOnRef.current) return;
    playSound(type);
  }, []);
  boardRef.current = board;
  scoreRef.current = score;
  rowsRef.current = rowsLoaded;
  statusRef.current = status;
  crushedWorkersRef.current = crushedWorkers;
  entrantRef.current = entrant;
  soloSnapshotRef.current = {
    levelId: level?.id || null,
    board,
    piece,
    quai,
    score,
    rowsLoaded,
    timeLeft,
    crushedWorkers,
    bloodSplats,
  };

  // Les minuteurs du quai, du retour du poussoir, de la marche du technicien
  // seul et de la gerbe de sang se figent pendant la pause, puis reprennent
  // avec le temps restant.
  const setGameTimersPaused = useCallback((isPaused) => {
    quaiTimersRef.current?.setPaused(isPaused);
    pusherReturnTimersRef.current?.setPaused(isPaused);
    entrantTimersRef.current?.setPaused(isPaused);
    goreTimersRef.current?.setPaused(isPaused);
  }, []);

  const myId = currentUser?.id;
  const unlocked = profile.unlocked || ['vl'];
  const driverLines = settings.phrases?.length ? settings.phrases : DRIVER_LINES;
  const crewReplies = settings.replies?.length ? settings.replies : CREW_REPLIES;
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

  // Une remise à zéro côté réglages vide les scores, les duels et les
  // parties locales : on recharge l'état affiché sans recharger la page.
  const handleMagtrisReset = useCallback(() => {
    loadProfile();
    setLeaderboard(null);
    setDuelHistory([]);
    setResumeMatch(null);
    setSavedSolo(null);
    setError('');
  }, [loadProfile]);
  useRefreshSubscription('magtris', handleMagtrisReset);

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
          replies: data.settings.replies?.length ? data.settings.replies : CREW_REPLIES,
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
      const startingQuai = createQuai(QUAI_SIZE);
      setQuai(startingQuai);
      quaiUids.current = [];
      setQuaiHidden(startingQuai.map((element) => element.uid));
      setCarry(null);
      setTechState({ left: 'away', right: 'away' });
      setRowsLoaded(0);
      setScore(0);
      crushedWorkersRef.current = 0;
      setCrushedWorkers(0);
      setBloodSplats([]);
      setGoreBurst(null);
      setPusherReturn(null);
      entrantRef.current = null;
      setEntrant(null);
      setStatus('playing');
      setMode(gameMode);
      setSummary(null);
      setBattleResult(null);
      setSavedSolo(null);
      if (gameMode === 'solo' && myId) clearSoloGame(myId);
      lastLockedRef.current = null;
      lastTickRef.current = null;
      opponentRowsRef.current = null;
      // En duel, l'échéance vient du serveur : les deux joueurs ont la même.
      let seconds = Math.max(30, gameLevel.timeLimit + (settings.options?.extraSeconds || 0));
      if (gameMode === 'battle' && activeMatch) {
        const remaining = Number(activeMatch.remainingMs);
        if (activeMatch.remainingMs != null && Number.isFinite(remaining)) {
          seconds = Math.max(0, Math.ceil(remaining / 1000));
        } else if (activeMatch.deadlineAt) {
          const deadlineMs = Date.parse(activeMatch.deadlineAt);
          if (Number.isFinite(deadlineMs)) {
            seconds = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
          }
        }
      }
      setDeadline(Date.now() + seconds * 1000);
      setTimeLeft(seconds);
      duelPauseUsedRef.current = false;
      duelPauseEndsAtRef.current = 0;
      setDuelPauseUsed(false);
      setDuelPauseLeft(0);
      if (activeMatch) setMatch(activeMatch);
      if (!activeMatch) setMatch(null);
      startedAt.current = Date.now();
      setScreen(gameMode === 'battle' ? 'battle-play' : 'play');
      playGameSound('start');
    },
    [settings, myId, playGameSound],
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

  /** Ferme le duel en cours côté serveur (abandon = victoire de l'adversaire). */
  const forfeitMatch = useCallback(async () => {
    const active = matchRef.current;
    if (!active) return;
    try {
      const data = await api.request(`/magtris/matches/${active.id}/cancel`, { method: 'POST' });
      if (data?.match) setMatch(data.match);
    } catch {
      /* l'expiration serveur libérera le duel */
    }
  }, []);

  /** Écrase les techniciens coincés recouverts : sang, cri, compteur. */
  const crushWorkersAt = useCallback(
    (activeBoard, hits) => {
      if (!hits || hits.length === 0) return activeBoard;
      const nextBoard = removeWorkers(activeBoard, hits);
      boardRef.current = nextBoard;
      setBoard(nextBoard);
      const nextCount = crushedWorkersRef.current + hits.length;
      crushedWorkersRef.current = nextCount;
      setCrushedWorkers(nextCount);
      const now = Date.now();
      setBloodSplats((previous) => [
        ...previous,
        ...hits.map((hit, index) => ({
          id: `${hit.uid || 'worker'}-${now}-${index}`,
          x: hit.x,
          y: hit.y,
          angle: ((Number(hit.uid) || index + 1) * 47) % 360,
          size: 0.9 + ((Number(hit.uid) || index + 1) % 3) * 0.08,
        })),
      ]);
      setGoreBurst({ id: `${now}-${hits[0].uid || 0}`, x: hits[0].x, y: hits[0].y });
      playGameSound('scream');
      return nextBoard;
    },
    [playGameSound],
  );

  const toggleSound = useCallback(() => {
    const next = !soundOnRef.current;
    soundOnRef.current = next;
    setSoundOn(next);
    try {
      localStorage.setItem('magtris:sound', next ? 'on' : 'off');
    } catch {
      /* préférence non mémorisée : le bouton marche quand même */
    }
    if (next) playSound('select');
  }, []);

  const toggleMusic = useCallback(() => {
    const next = !musicOn;
    setMusicOn(next);
    try {
      localStorage.setItem('magtris:music', next ? 'on' : 'off');
    } catch {
      /* préférence non mémorisée : le bouton marche quand même */
    }
  }, [musicOn]);

  const changeMusicVolume = useCallback((event) => {
    const value = Number(event.target.value);
    setMusicVolume(value);
    setMagtrisMusicVolume(value);
  }, []);

  // ─── Fin de partie : score enregistré tout seul ──────────────────
  const endGame = useCallback(
    async (won, finalScore, loaded, reason = 'full', penalty = null) => {
      if (statusRef.current !== 'playing') return;
      // Le bonus d'écrasement s'applique au score final, après la sanction.
      const crushed = crushedWorkersRef.current;
      const bonus = applyCrushBonus(finalScore, crushed);
      const scored = bonus.score;
      statusRef.current = won ? 'won' : 'lost';
      setStatus(won ? 'won' : 'lost');
      setPiece(null);
      entrantRef.current = null;
      setEntrant(null);
      playGameSound(won ? 'victory' : 'defeat');
      const durationMs = Date.now() - startedAt.current;
      const payload = {
        level: level?.id,
        score: scored,
        rowsLoaded: loaded,
        completed: won,
        mode,
        durationMs,
      };
      setSummary({
        won,
        score: scored,
        baseScore: bonus.baseScore,
        crushedWorkers: crushed,
        bonusPercent: bonus.bonusPercent,
        bonusPoints: bonus.bonusPoints,
        rowsLoaded: loaded,
        reason,
        penalty,
        durationMs,
      });
      setScore(scored);
      if (mode === 'solo' && myId) {
        // Partie terminée : plus rien à reprendre.
        clearSoloGame(myId);
        setSavedSolo(null);
      }
      // Un véhicule plein en duel est un forfait. À l'échéance, le serveur
      // ferme lui-même le duel sans vainqueur.
      if (mode === 'battle' && !won && reason !== 'time') await forfeitMatch();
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
    [forfeitMatch, level, mode, myId, playGameSound],
  );

  endGameRef.current = endGame;

  // ─── Pose de l'élément ───────────────────────────────────────────
  const lock = useCallback(
    (override) => {
      const active = override || piece;
      const activeBoard = boardRef.current;
      if (!active || !activeBoard || !level) return;
      // Même élément déjà posé (poussé puis minuteur) : on ignore.
      if (active === lastLockedRef.current) return;
      lastLockedRef.current = active;

      let currentBoard = activeBoard;
      const workerHits = workerCellsAt(activeBoard, active.matrix, active.x, active.y);
      if (workerHits.length > 0) currentBoard = crushWorkersAt(activeBoard, workerHits);
      const merged = mergePiece(currentBoard, active);
      // Les lignes pleines restent chargées : on compte les nouvelles.
      const lines = countFullRows(merged) - countFullRows(currentBoard);
      const gained = scoreForPlacement(active, lines);
      const newScore = score + gained;
      const loaded = countFullRows(merged);

      setBoard(merged);
      setScore(newScore);
      setRowsLoaded(loaded);
      setPiece(null);
      // Le technicien qui poussait ressort vite du véhicule vers le quai.
      setPusherReturn({
        id: `${active.uid}-${Date.now()}`,
        x: active.x + active.matrix[0].length / 2,
        y: active.y + active.matrix.length,
      });
      reportProgress(loaded);

      if (isLevelDone(loaded, level)) {
        endGame(true, newScore, loaded);
        return;
      }
      // Aucun élément du quai ne rentre par les portes : le véhicule
      // est plein. Les cases vides coûtent des points.
      const fits = quai.some((element) => canEnterFromQuai(merged, element.matrix, true));
      if (!fits) {
        const sanction = penalizeEmptyCells(newScore, merged);
        endGame(false, sanction.score, loaded, 'full', sanction);
        return;
      }
      // Parfois, un technicien entre seul par les portes arrière pour aller
      // se coincer au fond, dans une colonne libre tirée au hasard.
      if (!entrantRef.current && Math.random() < STUCK_WORKER_CHANCE) {
        const col = pickFondColumn(merged);
        if (col >= 0) {
          const nextEntrant = { id: `${Date.now()}-${col}`, col };
          entrantRef.current = nextEntrant;
          setEntrant(nextEntrant);
        }
      }
      if (lines >= 4) playGameSound('quad');
      else if (lines >= 2) playGameSound('combo');
      else if (lines === 1) playGameSound('line');
      else playGameSound('lock');
    },
    [crushWorkersAt, endGame, level, piece, playGameSound, quai, reportProgress, score],
  );

  lockRef.current = lock;

  // ─── Choix sur le quai : l'élément arrive sur la passerelle ───────
  const chooseFromQuai = useCallback(
    (index) => {
      if (status !== 'playing' || piece || !board || !level) return;
      const { piece: chosen, quai: nextQuai } = takeFromQuai(quai, index);
      if (!chosen) return;
      setQuai(nextQuai);
      setPiece({
        ...chosen,
        x: centeredX(level.cols, chosen.matrix),
        y: board.length,
        staged: true,
      });
      playGameSound('select');
    },
    [board, level, piece, playGameSound, quai, status],
  );

  const move = useCallback(
    (dx) => {
      if (status !== 'playing' || !piece || !board || !level) return;
      if (piece.staged) {
        const width = piece.matrix[0].length;
        const nextX = piece.x + dx;
        if (nextX < 0 || nextX + width > level.cols) return;
        setPiece({ ...piece, x: nextX });
        playGameSound('move');
        return;
      }
      const nextX = piece.x + dx;
      if (canPlace(board, piece.matrix, nextX, piece.y)) {
        setPiece({ ...piece, x: nextX });
        playGameSound('move');
        return;
      }
      // Un technicien coincé sur le côté est écrasé au passage.
      const hits = workerCellsAt(board, piece.matrix, nextX, piece.y);
      if (hits.length > 0 && canPlace(board, piece.matrix, nextX, piece.y, true)) {
        crushWorkersAt(board, hits);
        setPiece({ ...piece, x: nextX });
        playGameSound('move');
      }
    },
    [board, crushWorkersAt, level, piece, playGameSound, status],
  );

  const rotate = useCallback(() => {
    if (status !== 'playing' || !piece || !board || !level) return;
    const matrix = rotateMatrix(piece.matrix);
    if (piece.staged) {
      const maxX = Math.max(0, level.cols - matrix[0].length);
      setPiece({ ...piece, matrix, x: Math.min(Math.max(0, piece.x), maxX) });
      playGameSound('rotate');
      return;
    }
    const tryPlace = (x) => {
      if (canPlace(board, matrix, x, piece.y)) {
        setPiece({ ...piece, matrix, x });
        return true;
      }
      const hits = workerCellsAt(board, matrix, x, piece.y);
      if (hits.length > 0 && canPlace(board, matrix, x, piece.y, true)) {
        crushWorkersAt(board, hits);
        setPiece({ ...piece, matrix, x });
        return true;
      }
      return false;
    };
    if (tryPlace(piece.x)) {
      playGameSound('rotate');
      return;
    }
    // Décalage d'un cran pour tourner contre la paroi.
    if ([-1, 1, -2, 2].some((shift) => tryPlace(piece.x + shift))) {
      playGameSound('rotate');
    }
  }, [board, crushWorkersAt, level, piece, playGameSound, status]);

  /** Placement de l'élément de la passerelle à l'entrée du véhicule. */
  const findStagedPlacement = useCallback(
    (active, activeBoard) => {
      const findPlacement = (matrix) => {
        const bottomY = activeBoard.length - matrix.length;
        if (bottomY < 0) return null;
        const columns = [];
        for (let col = 0; col < level.cols; col += 1) {
          // Un technicien coincé aux portes sera écrasé : il ne bloque pas l'entrée.
          if (canPlace(activeBoard, matrix, col, bottomY, true)) columns.push(col);
        }
        if (columns.length === 0) return null;
        // Si la colonne choisie est bouchée, on prend la plus proche libre.
        const x = columns.reduce(
          (best, col) => (Math.abs(col - active.x) < Math.abs(best - active.x) ? col : best),
          columns[0],
        );
        return { matrix, x, y: bottomY };
      };

      let placement = findPlacement(active.matrix);
      let rotated = active.matrix;
      for (let turn = 0; turn < 3 && !placement; turn += 1) {
        rotated = rotateMatrix(rotated);
        placement = findPlacement(rotated);
      }
      return placement;
    },
    [level],
  );

  /** Fait entrer l'élément de la passerelle dans le véhicule. */
  const placeStaged = useCallback(() => {
    if (statusRef.current !== 'playing' || !level) return;
    const active = pieceRef.current;
    const activeBoard = boardRef.current;
    if (!active || !active.staged || !activeBoard) return;

    const placement = findStagedPlacement(active, activeBoard);
    if (!placement) {
      pieceRef.current = null;
      const sanction = penalizeEmptyCells(scoreRef.current, activeBoard);
      endGameRef.current?.(false, sanction.score, rowsRef.current, 'full', sanction);
      return;
    }
    // Un technicien coincé juste aux portes est écrasé dès l'entrée.
    const crushedOnEntry = workerCellsAt(activeBoard, placement.matrix, placement.x, placement.y);
    if (crushedOnEntry.length > 0) crushWorkersAt(activeBoard, crushedOnEntry);
    // L'élément entre par le bas du véhicule. La gravité le fait ensuite
    // avancer case par case jusqu'à sa place, puis le pose.
    const entered = {
      ...active,
      matrix: placement.matrix,
      x: placement.x,
      y: placement.y,
      staged: false,
    };
    // Évite un double envoi si le clic et le minuteur partent ensemble.
    pieceRef.current = entered;
    setPiece(entered);
    playGameSound('push');
  }, [crushWorkersAt, findStagedPlacement, level, playGameSound]);

  /** Pousse l'élément actif jusqu'au fond du véhicule, puis le pose. */
  const pushIn = useCallback(() => {
    if (status !== 'playing' || !piece || !board || !level) return;
    const active = pieceRef.current;
    const activeBoard = boardRef.current;
    if (!active || !activeBoard) return;

    let entered = active;
    if (active.staged) {
      const placement = findStagedPlacement(active, activeBoard);
      if (!placement) {
        pieceRef.current = null;
        const sanction = penalizeEmptyCells(scoreRef.current, activeBoard);
        endGameRef.current?.(false, sanction.score, rowsRef.current, 'full', sanction);
        return;
      }
      entered = {
        ...active,
        matrix: placement.matrix,
        x: placement.x,
        y: placement.y,
        staged: false,
      };
    }
    // L'élément glisse jusqu'à la case la plus avancée vers la cabine.
    // Les techniciens coincés sur son passage sont écrasés.
    const target = pushY(activeBoard, entered.matrix, entered.x, entered.y, true);
    const seen = new Set();
    const hits = [];
    for (let step = entered.y; step >= target; step -= 1) {
      workerCellsAt(activeBoard, entered.matrix, entered.x, step).forEach((hit) => {
        const key = `${hit.x}:${hit.y}`;
        if (seen.has(key)) return;
        seen.add(key);
        hits.push(hit);
      });
    }
    if (hits.length > 0) crushWorkersAt(activeBoard, hits);
    const pushed = { ...entered, y: target };
    // Évite un double envoi si le clic et le minuteur partent ensemble.
    pieceRef.current = null;
    playGameSound('push');
    lockRef.current?.(pushed);
  }, [board, crushWorkersAt, findStagedPlacement, level, piece, playGameSound, status]);

  // ─── Passerelle : entrée automatique après deux secondes ────────
  const stagedUid = piece?.staged ? piece.uid : null;
  useEffect(() => {
    if (status !== 'playing' || stagedUid === null) return undefined;
    const timer = setTimeout(() => placeStaged(), STAGING_MS);
    return () => clearTimeout(timer);
  }, [placeStaged, stagedUid, status]);

  // ─── Gravité : l'élément monte vers la cabine ───────────────────
  useEffect(() => {
    if (status !== 'playing') return undefined;
    const timer = setInterval(() => {
      const current = pieceRef.current;
      const currentBoard = boardRef.current;
      // Sur la passerelle, l'élément attend le joueur : pas de gravité.
      if (!current || !currentBoard || current.staged) return;
      const nextY = current.y - 1;
      if (canPlace(currentBoard, current.matrix, current.x, nextY)) {
        setPiece({ ...current, y: nextY });
        return;
      }
      // En montant, l'élément écrase le technicien coincé au-dessus de lui.
      const hits = workerCellsAt(currentBoard, current.matrix, current.x, nextY);
      if (hits.length > 0 && canPlace(currentBoard, current.matrix, current.x, nextY, true)) {
        crushWorkersAt(currentBoard, hits);
        setPiece({ ...current, y: nextY });
        return;
      }
      lockRef.current(current);
    }, gravityMs);
    return () => clearInterval(timer);
  }, [crushWorkersAt, gravityMs, status]);

  // La gerbe de sang et le cri s'effacent vite ; les taches restent.
  // Le minuteur se fige pendant la pause pour garder la gerbe visible.
  useEffect(() => {
    if (!goreBurst) return undefined;
    const timers = createPausableTimers({ paused: statusRef.current === 'paused' });
    goreTimersRef.current = timers;
    timers.schedule(() => setGoreBurst(null), 1600);
    return () => {
      timers.cancelAll();
      if (goreTimersRef.current === timers) goreTimersRef.current = null;
    };
  }, [goreBurst]);

  // ─── Technicien seul : il marche jusqu'au fond et s'y pose ──────
  useEffect(() => {
    if (!entrant) return undefined;
    const timers = createPausableTimers({ paused: statusRef.current === 'paused' });
    entrantTimersRef.current = timers;
    timers.schedule(() => {
      const activeBoard = boardRef.current;
      const stillEntrant = entrantRef.current;
      entrantRef.current = null;
      if (!activeBoard || !stillEntrant || statusRef.current !== 'playing') {
        setEntrant(null);
        return;
      }
      // La case du fond a peut-être été prise pendant la marche.
      if (activeBoard[0]?.[stillEntrant.col]) {
        setEntrant(null);
        return;
      }
      const nextBoard = activeBoard.map((row) => row.slice());
      nextBoard[0][stillEntrant.col] = createStuckWorkerCell();
      boardRef.current = nextBoard;
      setBoard(nextBoard);
      setEntrant(null);
    }, ENTRANT_WALK_MS);
    return () => {
      timers.cancelAll();
      if (entrantTimersRef.current === timers) entrantTimersRef.current = null;
    };
  }, [entrant]);

  // ─── Le conducteur parle aux techniciens, qui répondent parfois ──
  useEffect(() => {
    if (status !== 'playing') {
      setBubble('');
      setCrewReply(null);
      return undefined;
    }
    const timers = new Set();
    const later = (callback, delay) => {
      const id = setTimeout(() => {
        timers.delete(id);
        callback();
      }, delay);
      timers.add(id);
    };
    let last = -1;
    let lastReply = -1;

    const schedule = () => {
      later(
        () => {
          let next = Math.floor(Math.random() * driverLines.length);
          if (next === last) next = (next + 1) % driverLines.length;
          last = next;
          setBubble(driverLines[next]);
          const willAnswer = crewReplies.length > 0 && Math.random() < CREW_REPLY_CHANCE;
          later(() => {
            setBubble('');
            if (!willAnswer) {
              schedule();
              return;
            }
            // Un technicien répond après un court silence.
            later(() => {
              let pick = Math.floor(Math.random() * crewReplies.length);
              if (pick === lastReply) pick = (pick + 1) % crewReplies.length;
              lastReply = pick;
              setCrewReply({
                text: crewReplies[pick],
                side: Math.random() < 0.5 ? 'left' : 'right',
              });
              later(() => {
                setCrewReply(null);
                schedule();
              }, 2600);
            }, 320);
          }, 3000);
        },
        3500 + Math.random() * 4500,
      );
    };

    schedule();
    return () => {
      timers.forEach((id) => clearTimeout(id));
      setBubble('');
      setCrewReply(null);
    };
  }, [status, driverLines, crewReplies]);

  // ─── Animation du quai : les techniciens amènent les éléments ────
  // Au départ rien n'est visible. Les équipes entrent de chaque côté en
  // poussant les éléments un par un. Quand le quai est plein, elles
  // attendent. Dès qu'un élément est chargé, l'équipe concernée sort,
  // va chercher le nouvel élément et le pousse dans le quai.
  useLayoutEffect(() => {
    const previous = quaiUids.current;
    const uids = quai.map((element) => element.uid);
    quaiUids.current = uids;
    if (screen !== 'play' && screen !== 'battle-play') return undefined;
    if (statusRef.current !== 'playing' || quai.length === 0) return undefined;

    let cancelled = false;
    const timers = createPausableTimers();
    quaiTimersRef.current = timers;
    const wait = (ms) => timers.wait(ms);

    if (previous.length === 0) {
      // Début de partie : tout est caché, puis les éléments entrent
      // de gauche, de droite, puis du fond.
      setQuaiHidden(uids);
      setCarry(null);
      setTechState({ left: 'away', right: 'away' });
      const steps = [{ index: 0, side: 'left' }];
      if (quai.length > 1) {
        steps.push({ index: quai.length - 1, side: 'right' });
        for (let index = 1; index < quai.length - 1; index += 1) {
          steps.push({ index, side: 'front' });
        }
      }
      (async () => {
        // Un court instant de quai vide avant l'arrivée des éléments.
        await wait(180);
        for (const step of steps) {
          if (cancelled) return;
          const uid = uids[step.index];
          setQuaiHidden((prev) => prev.filter((id) => id !== uid));
          setCarry({ index: step.index, side: step.side });
          setTechState((prev) => ({
            left: step.side === 'left' ? 'pushing' : prev.left === 'away' ? 'away' : 'waiting',
            right: step.side === 'right' ? 'pushing' : prev.right === 'away' ? 'away' : 'waiting',
          }));
          await wait(QUAI_ARRIVE_MS);
          if (cancelled) return;
          setCarry(null);
          setTechState((prev) => ({
            left: prev.left === 'away' ? 'away' : 'waiting',
            right: prev.right === 'away' ? 'away' : 'waiting',
          }));
          await wait(QUAI_GAP_MS);
        }
      })();
    } else {
      // Un élément vient d'être chargé : son remplaçant est caché et
      // l'équipe du côté concerné sort du quai pour aller le chercher.
      const index = quai.findIndex((element, position) => previous[position] !== element.uid);
      if (index === -1) {
        quaiTimersRef.current = null;
        return undefined;
      }
      const side = index === 0 ? 'left' : index === quai.length - 1 ? 'right' : 'front';
      const uid = uids[index];
      setCarry(null);
      setQuaiHidden((prev) => (prev.includes(uid) ? prev : [...prev, uid]));
      if (side === 'front') {
        // Élément du milieu : les deux équipes sortent, un technicien
        // l'apporte depuis l'avant, puis les équipes reprennent place.
        setTechState({ left: 'away', right: 'away' });
        (async () => {
          await wait(QUAI_LEAVE_MS);
          if (cancelled) return;
          setQuaiHidden((prev) => prev.filter((id) => id !== uid));
          setCarry({ index, side });
          setTechState({ left: 'waiting', right: 'waiting' });
          await wait(QUAI_ARRIVE_MS);
          if (cancelled) return;
          setCarry(null);
        })();
      } else {
        setTechState({
          left: side === 'left' ? 'away' : 'waiting',
          right: side === 'right' ? 'away' : 'waiting',
        });
        (async () => {
          await wait(QUAI_LEAVE_MS);
          if (cancelled) return;
          setQuaiHidden((prev) => prev.filter((id) => id !== uid));
          setCarry({ index, side });
          setTechState((prev) => ({
            left: side === 'left' ? 'pushing' : prev.left,
            right: side === 'right' ? 'pushing' : prev.right,
          }));
          await wait(QUAI_ARRIVE_MS);
          if (cancelled) return;
          setCarry(null);
          setTechState({ left: 'waiting', right: 'waiting' });
        })();
      }
    }

    return () => {
      cancelled = true;
      timers.cancelAll();
      if (quaiTimersRef.current === timers) quaiTimersRef.current = null;
    };
  }, [quai, screen]);

  // ─── Compte à rebours avant le départ ───────────────────────────
  useEffect(() => {
    const running = status === 'playing';
    // En duel, l'échéance serveur continue même pendant la pause.
    const duelPaused = status === 'paused' && mode === 'battle';
    if ((!running && !duelPaused) || !deadline) return undefined;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setTimeLeft(left);
      if (
        statusRef.current === 'playing' &&
        left > 0 &&
        left <= 10 &&
        left !== lastTickRef.current
      ) {
        lastTickRef.current = left;
        playGameSound('tick');
      }
      if (left <= 0 && statusRef.current === 'playing') {
        endGameRef.current(false, scoreRef.current, rowsRef.current, 'time');
      }
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [deadline, mode, playGameSound, status]);

  // ─── Compte à rebours de l'invitation (reçue ou envoyée) ────────
  useEffect(() => {
    if (screen !== 'battle-invite' && screen !== 'battle-wait') return undefined;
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
        if (fresh.status === 'playing' && screen === 'battle-play') {
          const host = fresh.hostId === myId;
          const opponentLoaded = Number(host ? fresh.guestRows : fresh.hostRows) || 0;
          if (opponentRowsRef.current !== null && opponentLoaded > opponentRowsRef.current) {
            playGameSound('opponent');
          }
          opponentRowsRef.current = opponentLoaded;
        }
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
          if (status === 'playing' || status === 'paused') {
            duelPauseEndsAtRef.current = 0;
            setDuelPauseLeft(0);
            setStatus('idle');
            playGameSound(cancelled ? 'warning' : fresh.winnerId === myId ? 'victory' : 'defeat');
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
  }, [match, myId, playGameSound, screen, startGame, status]);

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
      const invites = pendingGuestInvites(data.matches, myId);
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
    if (!piece || piece.staged || status !== 'playing') return board;
    return mergePiece(board, piece);
  }, [board, piece, status]);

  const drawnPieces = useMemo(() => groupPieces(displayBoard), [displayBoard]);

  // Élément posé sur la passerelle : dessiné à part, hors du véhicule.
  const stagedDrawing = useMemo(() => {
    if (!piece?.staged) return null;
    const height = piece.matrix.length;
    const width = piece.matrix[0].length;
    return {
      uid: piece.uid,
      tone: piece.tone,
      kind: piece.kind,
      x: piece.x,
      y: 1 - height,
      w: width,
      h: height,
      cells: cellsOf(piece.matrix).map(([col, row]) => [piece.x + col, 1 - height + row]),
    };
  }, [piece]);

  // Technicien qui pousse l'élément actif dans le véhicule jusqu'à sa place.
  const pusher = useMemo(() => {
    if (!piece || piece.staged || status !== 'playing') return null;
    const width = piece.matrix[0].length;
    const height = piece.matrix.length;
    return { x: piece.x + width / 2, y: piece.y + height };
  }, [piece, status]);

  // Retour rapide du technicien : il disparaît une fois ressorti.
  // Le minuteur se fige pendant la pause comme l'animation CSS.
  useEffect(() => {
    if (!pusherReturn) return undefined;
    const timers = createPausableTimers({ paused: statusRef.current === 'paused' });
    pusherReturnTimersRef.current = timers;
    timers.schedule(() => setPusherReturn(null), PUSHER_RETURN_MS);
    return () => {
      timers.cancelAll();
      if (pusherReturnTimersRef.current === timers) pusherReturnTimersRef.current = null;
    };
  }, [pusherReturn]);

  // Le quai bouge encore (arrivée ou départ des techniciens) : on ne
  // laisse pas choisir un élément tant que ce n'est pas fini.
  const quaiAnimating =
    Boolean(carry) ||
    quaiHidden.length > 0 ||
    techState.left !== 'waiting' ||
    techState.right !== 'waiting';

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
    const savedPiece = savedSolo.piece;
    const savedWidth = savedPiece?.matrix?.[0]?.length || 1;
    setPiece(
      savedPiece
        ? {
            ...savedPiece,
            x: Math.min(
              Math.max(0, Number(savedPiece.x) || 0),
              Math.max(0, gameLevel.cols - savedWidth),
            ),
            y: gameLevel.rows,
            staged: true,
          }
        : null,
    );
    const savedQuai = savedSolo.quai || [];
    syncUidCounter(savedGameUids(savedSolo));
    quaiUids.current = savedQuai.map((element) => element.uid);
    setQuai(savedQuai);
    setQuaiHidden([]);
    setCarry(null);
    setTechState({ left: 'waiting', right: 'waiting' });
    setRowsLoaded(countFullRows(savedSolo.board));
    setScore(Number(savedSolo.score) || 0);
    const savedCrushed = Math.max(0, Math.floor(Number(savedSolo.crushedWorkers) || 0));
    crushedWorkersRef.current = savedCrushed;
    setCrushedWorkers(savedCrushed);
    setBloodSplats(Array.isArray(savedSolo.bloodSplats) ? savedSolo.bloodSplats : []);
    setGoreBurst(null);
    setPusherReturn(null);
    entrantRef.current = null;
    setEntrant(null);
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
    lastTickRef.current = null;
    opponentRowsRef.current = null;
    playGameSound('resume');
  }, [savedSolo, playGameSound]);

  // ─── Pause ──────────────────────────────────────────────────────
  const paused = status === 'paused';
  const pauseGame = useCallback(() => {
    if (statusRef.current !== 'playing') return;
    if (mode === 'battle') {
      // En duel : une seule pause, 30 secondes maximum.
      if (duelPauseUsedRef.current) return;
      duelPauseUsedRef.current = true;
      setDuelPauseUsed(true);
      duelPauseEndsAtRef.current = Date.now() + DUEL_PAUSE_MS;
      setDuelPauseLeft(Math.ceil(DUEL_PAUSE_MS / 1000));
    }
    setGameTimersPaused(true);
    setStatus('paused');
    // La partie en pause reste proposée au menu si l'onglet se ferme.
    if (mode === 'solo' && myId) saveSoloGame(myId, soloSnapshotRef.current);
  }, [mode, myId, setGameTimersPaused]);

  const resumeGame = useCallback(() => {
    if (statusRef.current !== 'paused') return;
    duelPauseEndsAtRef.current = 0;
    setDuelPauseLeft(0);
    setGameTimersPaused(false);
    if (mode === 'battle' && deadline) {
      // L'échéance du duel est fixée par le serveur : la pause ne l'ajourne pas.
      setTimeLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
      setStatus('playing');
      return;
    }
    // En solo, on repart avec le temps qui restait au moment de la pause.
    setDeadline(Date.now() + Math.max(1, timeLeft) * 1000);
    setStatus('playing');
  }, [deadline, mode, setGameTimersPaused, timeLeft]);

  const togglePause = useCallback(() => {
    if (statusRef.current === 'paused') {
      resumeGame();
      playGameSound('resume');
      return;
    }
    if (statusRef.current !== 'playing') return;
    if (mode === 'battle' && duelPauseUsedRef.current) return;
    pauseGame();
    playGameSound('pause');
  }, [mode, pauseGame, playGameSound, resumeGame]);

  // ─── Clavier (bureau et fenêtre réduite) ────────────────────────
  useEffect(() => {
    if (status !== 'playing' && status !== 'paused') return undefined;
    const onKey = (event) => {
      const action = keyboardActionFor(event);
      if (!action) return;
      if (action === 'toggle-pause') {
        event.preventDefault();
        togglePause();
        return;
      }
      if (status !== 'playing') return;
      event.preventDefault();
      if (action === 'left') move(-1);
      else if (action === 'right') move(1);
      else if (action === 'rotate') rotate();
      else if (action === 'push') pushIn();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, pushIn, rotate, status, togglePause]);

  // Reprise automatique à la fin de la pause unique de duel.
  useEffect(() => {
    if (status !== 'paused' || mode !== 'battle') return undefined;
    const tick = () => {
      if (!duelPauseEndsAtRef.current) return;
      const left = Math.max(0, Math.ceil((duelPauseEndsAtRef.current - Date.now()) / 1000));
      setDuelPauseLeft(left);
      if (left <= 0) resumeGame();
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [mode, resumeGame, status]);

  // ─── Pause automatique en solo : onglet en arrière-plan ou sans focus ──
  // Un appel, un autre onglet ou un changement de fenêtre ne coûte pas de temps.
  useEffect(() => {
    if (screen !== 'play') return undefined;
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

  // La musique de fond suit la partie : pause, bilan et sortie la coupent.
  const musicPlaying =
    musicOn && (screen === 'play' || screen === 'battle-play') && status === 'playing';
  useEffect(() => {
    if (musicPlaying) playMagtrisMusic();
    else pauseMagtrisMusic();
  }, [musicPlaying]);
  useEffect(() => () => stopMagtrisMusic(), []);

  const goHome = () => {
    // Quitter une invitation ou une attente annule le duel côté serveur.
    const activeMatch = matchRef.current;
    if (activeMatch && (screen === 'battle-wait' || screen === 'battle-invite')) {
      api.request(`/magtris/matches/${activeMatch.id}/cancel`, { method: 'POST' }).catch(() => {
        /* l'expiration serveur libérera l'invitation */
      });
    }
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
          <div>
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

  // ─── Bilan de la partie (véhicule plein, parti ou objectif atteint) ──
  if (
    (screen === 'play' || screen === 'battle-play') &&
    (status === 'won' || status === 'lost') &&
    summary
  ) {
    const isBattle = screen === 'battle-play';
    const duration = formatTime(Math.max(0, Math.round((summary.durationMs || 0) / 1000)));
    const progress = Math.min(100, ((summary.rowsLoaded || 0) / (level?.target || 1)) * 100);
    return (
      <div className="magtris magtris-bilan">
        <header className="magtris-head">
          <div>
            <h2>Bilan de la partie</h2>
            <p>
              {level?.label}
              {level?.detail ? ` · ${level.detail}` : ''}
            </p>
          </div>
        </header>
        <section className={`magtris-bilan-card ${summary.won ? 'is-win' : 'is-lost'}`}>
          <div className="magtris-bilan-status">
            <h3>
              {summary.won
                ? 'Véhicule plein !'
                : summary.reason === 'time'
                  ? 'Le véhicule est parti'
                  : 'Plus de place'}
            </h3>
            <p>
              {summary.won
                ? 'Il part à l’heure. Bien joué !'
                : summary.reason === 'time'
                  ? 'Le conducteur n’a pas attendu.'
                  : 'Le véhicule est plein : plus aucun élément du quai ne rentre.'}
            </p>
          </div>
          <dl className="magtris-bilan-stats">
            <div className="magtris-bilan-stat is-main">
              <dt>Score</dt>
              <dd>{formatScore(summary.score)} pts</dd>
            </div>
            <div className="magtris-bilan-stat">
              <dt>Lignes chargées</dt>
              <dd>
                {summary.rowsLoaded} / {level?.target}
              </dd>
            </div>
            <div className="magtris-bilan-stat">
              <dt>Durée</dt>
              <dd>{duration}</dd>
            </div>
            {summary.crushedWorkers > 0 && (
              <div className="magtris-bilan-stat is-bonus">
                <dt>Techniciens écrasés</dt>
                <dd>
                  {summary.crushedWorkers} · bonus +{summary.bonusPercent} % (+
                  {formatScore(summary.bonusPoints)} pts)
                </dd>
              </div>
            )}
            {summary.penalty && (
              <div
                className={`magtris-bilan-stat ${summary.penalty.penalty > 0 ? 'is-penalty' : ''}`}
              >
                <dt>Cases vides</dt>
                <dd>
                  {summary.penalty.emptyCells}
                  {summary.penalty.penalty > 0 && ` · −${formatScore(summary.penalty.penalty)} pts`}
                </dd>
              </div>
            )}
          </dl>
          <div
            className="magtris-bilan-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={level?.target || 0}
            aria-valuenow={summary.rowsLoaded}
            aria-label={`${summary.rowsLoaded} lignes chargées sur ${level?.target}`}
          >
            <i style={{ width: `${progress}%` }} />
          </div>
          {error && <p className="magtris-error">{error}</p>}
          <div className="magtris-actions">
            {/* En duel, la partie est liée au serveur : on ne rejoue pas
                tout seul, on revient au menu pour relancer un défi. */}
            {!isBattle && (
              <Button className="magtris-btn primary" onClick={() => startGame(level, mode, match)}>
                Rejouer
              </Button>
            )}
            <Button className="magtris-btn" onClick={goHome}>
              Menu
            </Button>
          </div>
        </section>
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
      <div
        className={`magtris magtris-play ${isBattle ? 'magtris-play--battle' : ''} ${
          paused ? 'is-paused' : ''
        }`}
      >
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
            <span aria-live="polite" aria-atomic="true">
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
            className={`magtris-sound ${soundOn ? '' : 'is-off'}`}
            onClick={toggleSound}
            aria-label="Sons du jeu"
            title={soundOn ? 'Couper les sons' : 'Activer les sons'}
            aria-pressed={soundOn}
          >
            {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </Button>
          <Button
            variant="ghost"
            className={`magtris-music ${musicOn ? '' : 'is-off'}`}
            onClick={toggleMusic}
            aria-label="Musique de fond"
            title={musicOn ? 'Couper la musique de fond' : 'Activer la musique de fond'}
            aria-pressed={musicOn}
          >
            <Music size={18} />
          </Button>
          <Button
            variant="ghost"
            className="magtris-pause"
            onClick={togglePause}
            aria-keyshortcuts="Escape P"
            disabled={(!running && !paused) || (isBattle && running && duelPauseUsed)}
            aria-label={
              paused
                ? 'Reprendre la partie'
                : isBattle && duelPauseUsed
                  ? 'Pause déjà utilisée'
                  : 'Mettre en pause'
            }
            title={
              paused
                ? 'Reprendre la partie'
                : isBattle && duelPauseUsed
                  ? 'Pause déjà utilisée'
                  : 'Mettre en pause'
            }
          >
            {paused ? <Play size={18} /> : <Pause size={18} />}
          </Button>
        </header>

        {musicOn && (
          <label className="magtris-music-volume">
            <Music size={14} />
            <span>Volume musique</span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={musicVolume}
              onChange={changeMusicVolume}
              aria-label="Volume de la musique de fond"
            />
            <strong>{musicVolume}%</strong>
          </label>
        )}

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
              <div className="magtris-cargo-wheels" aria-hidden="true">
                {cargoAxlePositions(level?.cab || 'van').map((position, index) => (
                  <span
                    key={`left-${index}`}
                    className="magtris-cargo-wheel magtris-cargo-wheel--left"
                    style={{ top: `${position * 100}%` }}
                  />
                ))}
                {cargoAxlePositions(level?.cab || 'van').map((position, index) => (
                  <span
                    key={`right-${index}`}
                    className="magtris-cargo-wheel magtris-cargo-wheel--right"
                    style={{ top: `${position * 100}%` }}
                  />
                ))}
              </div>
              <div
                className="magtris-board"
                style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}
              >
                {Array.from({ length: cols * rows }, (_, index) => (
                  <i key={index} className="cell" aria-hidden="true" />
                ))}
                <svg
                  className="magtris-pieces"
                  viewBox={`0 0 ${cols} ${rows}`}
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={cargoAriaLabel({
                    rowsLoaded,
                    target: level?.target || 0,
                    score,
                  })}
                >
                  {drawnPieces.map((item) => (
                    <PieceDrawing key={item.uid} piece={item} />
                  ))}
                </svg>
                {entrant && (
                  <svg
                    key={entrant.id}
                    className="magtris-entrant"
                    viewBox={`0 0 ${cols} ${rows}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <g
                      className="magtris-entrant-move"
                      style={{
                        '--magtris-entrant-x': `${entrant.col}px`,
                        '--magtris-entrant-from-y': `${rows + 0.15}px`,
                        '--magtris-entrant-to-y': '0px',
                      }}
                    >
                      <g className="magtris-entrant-figure">
                        <WorkerTop tile={false} />
                      </g>
                    </g>
                  </svg>
                )}
                {(bloodSplats.length > 0 || goreBurst) && (
                  <svg
                    className="magtris-gore"
                    viewBox={`0 0 ${cols} ${rows}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    {bloodSplats.map((splat) => (
                      <GoreSplat key={splat.id} splat={splat} />
                    ))}
                    {goreBurst && <GoreBurst key={goreBurst.id} x={goreBurst.x} y={goreBurst.y} />}
                  </svg>
                )}
                {goreBurst && (
                  <span
                    key={`cry-${goreBurst.id}`}
                    className="magtris-gore-cry"
                    style={{
                      left: `${((goreBurst.x + 0.5) / cols) * 100}%`,
                      top: `${((goreBurst.y + 0.1) / rows) * 100}%`,
                    }}
                    role="status"
                  >
                    AAAAH !
                  </span>
                )}
                {goreBurst && (
                  <span key={`fatality-${goreBurst.id}`} className="magtris-fatality" role="status">
                    Fatality !!!
                  </span>
                )}
                {pusher && (
                  <svg
                    className="magtris-pusher"
                    viewBox={`0 0 ${cols} ${rows}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <CargoPusher x={pusher.x} y={pusher.y} look={WORKER_LOOKS.ama} />
                  </svg>
                )}
                {pusherReturn && (
                  <svg
                    key={pusherReturn.id}
                    className="magtris-pusher magtris-pusher--return"
                    viewBox={`0 0 ${cols} ${rows}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <g
                      className="magtris-pusher-return-move"
                      style={{
                        '--magtris-return-x': `${pusherReturn.x}px`,
                        '--magtris-return-y': `${pusherReturn.y}px`,
                        '--magtris-return-end-y': `${rows + 1.8}px`,
                      }}
                    >
                      <CargoPusher x={0} y={0} look={WORKER_LOOKS.ama} />
                    </g>
                  </svg>
                )}
              </div>
              <RearDoors />
              {/* Passerelle : ligne tampon hors du véhicule, même largeur
                  que la grille, entre les portes et le quai. */}
              <div className="magtris-gangway">
                <div
                  className="magtris-gangway-grid"
                  style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}
                >
                  {Array.from({ length: cols }, (_, index) => (
                    <i key={index} className="cell" />
                  ))}
                </div>
                {stagedDrawing && (
                  <svg
                    className="magtris-gangway-pieces"
                    viewBox={`0 0 ${cols} 1`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <PieceDrawing key={stagedDrawing.uid} piece={stagedDrawing} />
                  </svg>
                )}
              </div>
            </div>
          </div>

          {/* Pause : la partie est figée jusqu'au clic sur Reprendre. */}
          {paused && (
            <div
              className="magtris-pause-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Partie en pause"
            >
              <p>Partie en pause</p>
              <strong>{formatTime(timeLeft)}</strong>
              {isBattle && <p>Pause unique · reprise dans {duelPauseLeft} s</p>}
              <Button
                className="magtris-btn primary"
                onClick={togglePause}
                autoFocus
                aria-keyshortcuts="Escape P"
              >
                <Play size={16} /> Reprendre
              </Button>
            </div>
          )}
        </div>

        {/* Quai : collé aux portes arrière, les techniciens amènent les éléments. */}
        <div className="magtris-quai-wrap">
          <div
            className={`magtris-quai ${piece ? 'is-busy' : ''} ${running || paused ? '' : 'is-done'}`}
          >
            <div className="magtris-quai-row">
              <Technicians side="left" state={techState.left} />
              <div className="magtris-quai-list">
                {quai.map((element, index) => (
                  <button
                    key={element.uid}
                    type="button"
                    className={`magtris-quai-item ${
                      quaiHidden.includes(element.uid) ? 'is-pending' : ''
                    } ${carry && carry.index === index ? `is-arriving from-${carry.side}` : ''}`}
                    onClick={() => chooseFromQuai(index)}
                    disabled={!running || Boolean(piece) || quaiAnimating}
                    aria-label={quaiItemLabel(element)}
                  >
                    <QuaiPreview piece={element} />
                    {carry && carry.index === index && carry.side === 'front' && (
                      <Porter look={WORKER_LOOKS.ama} />
                    )}
                  </button>
                ))}
              </div>
              <Technicians side="right" state={techState.right} />
            </div>
          </div>
          {crewReply && (
            <div
              className={`magtris-bubble magtris-bubble--crew is-${crewReply.side}`}
              role="status"
            >
              {crewReply.text}
            </div>
          )}
        </div>

        {running && piece && (
          <div className="magtris-controls">
            <Button
              className="magtris-ctrl"
              onClick={() => move(-1)}
              aria-label="Gauche"
              aria-keyshortcuts="ArrowLeft"
            >
              <ChevronLeft size={22} />
            </Button>
            <Button
              className="magtris-ctrl"
              onClick={rotate}
              aria-label="Tourner"
              aria-keyshortcuts="ArrowUp"
            >
              <RotateCw size={20} />
            </Button>
            <Button
              className="magtris-ctrl"
              onClick={() => move(1)}
              aria-label="Droite"
              aria-keyshortcuts="ArrowRight"
            >
              <ChevronRight size={22} />
            </Button>
            <Button
              className="magtris-ctrl"
              onClick={pushIn}
              aria-label="Pousser"
              aria-keyshortcuts="ArrowDown Space"
            >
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
          Le duel démarre dès que l’invitation est acceptée.{' '}
          {match.expiresAt
            ? `Elle expire dans ${formatRemaining(Date.parse(match.expiresAt) - inviteNow)}.`
            : 'Elle expire au bout de 5 minutes.'}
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
