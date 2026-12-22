import { publicUrl } from './publicUrl';
/**
 * Système audio & feedback via Web Audio API
 * Sons synthétiques, vibration, volume global
 */

let audioCtx = null;
let masterVolume = 0.7; // 0..1

// Chrome bloque la création/reprise d'un AudioContext avant une interaction.
// L'instance n'existe donc qu'après le premier geste utilisateur ; les sons
// demandés avant sont ignorés silencieusement (pas d'avertissement).
const AudioContextCtor =
  typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;

const UNLOCK_EVENTS = ['pointerdown', 'keydown'];

// Le navigateur indique si la page a déjà reçu un geste utilisateur.
// Sans ce drapeau, un son lancé par un événement réseau (message, minuterie)
// crée ou reprend le contexte hors geste : Chrome bloque alors l'audio et
// écrit un avertissement dans la console.
const hasUserActivation = () => {
  const activation = typeof navigator !== 'undefined' ? navigator.userActivation : null;
  if (!activation) return true;
  return activation.hasBeenActive === true;
};

/**
 * Crée ou réveille le contexte audio, puis le renvoie.
 * Renvoie null si le navigateur n'a pas encore autorisé le son.
 * @param {boolean} fromGesture l'appel vient d'un écouteur de geste
 */
const unlockAudio = (fromGesture = false) => {
  if (!AudioContextCtor) return null;
  if (!fromGesture && !hasUserActivation()) return null;
  if (!audioCtx) {
    try {
      audioCtx = new AudioContextCtor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') {
    if (!fromGesture && !hasUserActivation()) return null;
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
};

if (typeof window !== 'undefined') {
  // Le contexte n'existe qu'après un vrai geste. On garde les écouteurs :
  // un contexte peut être suspendu plus tard (veille, changement de sortie)
  // et doit être réveillé par le geste suivant.
  for (const eventName of UNLOCK_EVENTS) {
    window.addEventListener(eventName, () => unlockAudio(true), {
      passive: true,
      capture: true,
    });
  }
}

/** Régler le volume global (0..1) */
export const setVolume = (v) => {
  masterVolume = Math.max(0, Math.min(1, v));
};

// ── Helpers internes ──────────────────────────────────────────
const note = (ctx, freq, start, dur, vol, type = 'sine') => {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  g.gain.setValueAtTime(vol * masterVolume, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur);
};

// ── Sons disponibles ──────────────────────────────────────────

/** Arpège ascendant Do-Mi-Sol (son original de message) */
const playNotification = (ctx, t) => {
  note(ctx, 523, t, 0.15, 0.15);
  note(ctx, 659, t + 0.1, 0.2, 0.15);
  note(ctx, 784, t + 0.2, 0.25, 0.12);
};

/** Carillon doux deux notes (cloche cristalline) */
const playChime = (ctx, t) => {
  note(ctx, 1047, t, 0.4, 0.13, 'triangle'); // Do6
  note(ctx, 1568, t + 0.12, 0.5, 0.1, 'triangle'); // Sol6
};

/** "Pop" court et discret (bulle / message rapide) */
const playPop = (ctx, t) => {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(420, t);
  osc.frequency.exponentialRampToValueAtTime(880, t + 0.06);
  g.gain.setValueAtTime(0.18 * masterVolume, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.13);
};

/** Bip moderne (style smartphone, 3 notes courtes) */
const playPing = (ctx, t) => {
  note(ctx, 880, t, 0.08, 0.13, 'sine');
  note(ctx, 1175, t + 0.09, 0.08, 0.12, 'sine'); // Re6
  note(ctx, 1568, t + 0.18, 0.12, 0.1, 'sine'); // Sol6
};

/** Accord majeur bref — confirmation positive */
const playSuccess = (ctx, t) => {
  note(ctx, 523, t, 0.12, 0.12); // Do5
  note(ctx, 659, t, 0.12, 0.1); // Mi5
  note(ctx, 784, t, 0.12, 0.1); // Sol5
  note(ctx, 1047, t + 0.1, 0.2, 0.08); // Do6 résolution
};

/** Deux notes descendantes — erreur / échec */
const playError = (ctx, t) => {
  note(ctx, 440, t, 0.15, 0.18, 'square'); // La4
  note(ctx, 349, t + 0.15, 0.25, 0.14, 'square'); // Fa4
};

/** Deux bips courts — attention */
const playWarning = (ctx, t) => {
  note(ctx, 880, t, 0.08, 0.12, 'triangle');
  note(ctx, 880, t + 0.15, 0.08, 0.12, 'triangle');
};

/** Micro-clic UI */
const playClick = (ctx, t) => {
  note(ctx, 1200, t, 0.03, 0.06, 'sine');
};

/** Son de suppression — balayage descendant */
const playDelete = (ctx, t) => {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(600, t);
  osc.frequency.exponentialRampToValueAtTime(200, t + 0.2);
  g.gain.setValueAtTime(0.12 * masterVolume, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.25);
};

/** Cri de technicien écrasé : plainte qui monte puis retombe, avec choc sourd. */
const playScream = (ctx, t) => {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const wobble = ctx.createOscillator();
  const wobbleGain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(520, t);
  osc.frequency.exponentialRampToValueAtTime(980, t + 0.12);
  osc.frequency.exponentialRampToValueAtTime(260, t + 0.85);
  wobble.type = 'sine';
  wobble.frequency.setValueAtTime(26, t);
  wobble.frequency.linearRampToValueAtTime(12, t + 0.85);
  wobbleGain.gain.setValueAtTime(55, t);
  wobbleGain.gain.exponentialRampToValueAtTime(4, t + 0.85);
  wobble.connect(wobbleGain);
  wobbleGain.connect(osc.frequency);
  gain.gain.setValueAtTime(0.001 * masterVolume, t);
  gain.gain.exponentialRampToValueAtTime(0.24 * masterVolume, t + 0.03);
  gain.gain.setValueAtTime(0.2 * masterVolume, t + 0.55);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 1);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t);
  wobble.start(t);
  osc.stop(t + 1.02);
  wobble.stop(t + 1.02);
  note(ctx, 90, t, 0.16, 0.3, 'square');
};

// ── Sons du jeu TetriMag ───────────────────────────────────────
// Sons synthétiques dédiés aux actions et aux événements du jeu.
const sweep = (ctx, freqStart, freqEnd, start, dur, vol, type = 'sine') => {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), start + dur);
  g.gain.setValueAtTime(vol * masterVolume, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur + 0.01);
};

const noise = (ctx, start, dur, vol, filterFreq, filterType = 'lowpass') => {
  const length = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(filterFreq, start);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol * masterVolume, start);
  g.gain.exponentialRampToValueAtTime(0.001, start + dur);
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(start);
  src.stop(start + dur);
};

/** Choix d'un élément sur le quai. */
const playSelect = (ctx, t) => {
  note(ctx, 660, t, 0.07, 0.1, 'triangle');
  note(ctx, 990, t + 0.05, 0.1, 0.09, 'triangle');
};

/** Déplacement latéral. */
const playMove = (ctx, t) => {
  note(ctx, 240, t, 0.035, 0.06, 'sine');
};

/** Rotation d'un élément. */
const playRotate = (ctx, t) => {
  sweep(ctx, 520, 820, t, 0.07, 0.09, 'triangle');
};

/** Poussée de l'élément dans le véhicule. */
const playPush = (ctx, t) => {
  sweep(ctx, 180, 70, t, 0.18, 0.14, 'sine');
  noise(ctx, t, 0.16, 0.05, 900, 'lowpass');
};

/** Pose d'un élément sans ligne complétée. */
const playLock = (ctx, t) => {
  sweep(ctx, 140, 55, t, 0.16, 0.18, 'sine');
  noise(ctx, t, 0.08, 0.07, 500, 'lowpass');
};

/** Ligne complétée. */
const playLine = (ctx, t) => {
  [523, 659, 784, 1047].forEach((freq, index) => {
    note(ctx, freq, t + index * 0.055, 0.16, 0.1, 'triangle');
  });
  noise(ctx, t, 0.22, 0.03, 4000, 'highpass');
};

/** Deux ou trois lignes complétées d'un coup. */
const playCombo = (ctx, t) => {
  [523, 659, 784, 1047, 1319].forEach((freq, index) => {
    note(ctx, freq, t + index * 0.045, 0.18, 0.1, 'triangle');
  });
  note(ctx, 262, t, 0.25, 0.08, 'sine');
  noise(ctx, t, 0.3, 0.04, 5000, 'highpass');
};

/** Quatre lignes ou plus d'un coup. */
const playQuad = (ctx, t) => {
  [523, 659, 784, 1047, 1319, 1568].forEach((freq, index) => {
    note(ctx, freq, t + index * 0.05, 0.22, 0.11, 'triangle');
  });
  note(ctx, 262, t, 0.35, 0.1, 'sine');
  note(ctx, 392, t + 0.1, 0.35, 0.08, 'sine');
  noise(ctx, t + 0.05, 0.45, 0.05, 6000, 'highpass');
};

/** Fanfare de victoire. */
const playVictory = (ctx, t) => {
  const notes = [
    [523, 0],
    [659, 0.12],
    [784, 0.24],
    [1047, 0.36],
    [784, 0.54],
    [1047, 0.66],
    [1319, 0.78],
    [1568, 0.96],
  ];
  notes.forEach(([freq, offset]) => {
    note(ctx, freq, t + offset, offset >= 0.9 ? 0.5 : 0.22, 0.11, 'triangle');
  });
  note(ctx, 262, t, 0.5, 0.09, 'sine');
  note(ctx, 392, t + 0.36, 0.5, 0.08, 'sine');
  note(ctx, 523, t + 0.96, 0.6, 0.1, 'sine');
  noise(ctx, t + 0.96, 0.5, 0.04, 7000, 'highpass');
};

/** Descente de défaite. */
const playDefeat = (ctx, t) => {
  [392, 349, 294, 220].forEach((freq, index) => {
    note(ctx, freq, t + index * 0.16, 0.28, 0.12, 'sawtooth');
  });
  sweep(ctx, 180, 70, t + 0.55, 0.45, 0.1, 'sine');
};

/** Départ ou reprise d'une partie. */
const playStart = (ctx, t) => {
  [392, 523, 659].forEach((freq, index) => {
    note(ctx, freq, t + index * 0.08, 0.16, 0.1, 'triangle');
  });
};

/** Mise en pause. */
const playPause = (ctx, t) => {
  note(ctx, 523, t, 0.1, 0.09, 'triangle');
  note(ctx, 392, t + 0.1, 0.16, 0.08, 'triangle');
};

/** Reprise après pause. */
const playResume = (ctx, t) => {
  note(ctx, 392, t, 0.1, 0.09, 'triangle');
  note(ctx, 523, t + 0.1, 0.16, 0.08, 'triangle');
};

/** Tic du compte à rebours final. */
const playTick = (ctx, t) => {
  note(ctx, 1200, t, 0.03, 0.07, 'square');
};

/** L'adversaire charge une ligne en duel. */
const playOpponent = (ctx, t) => {
  note(ctx, 740, t, 0.09, 0.09, 'triangle');
  note(ctx, 880, t + 0.1, 0.12, 0.08, 'triangle');
};

const GAME_SOUNDS = {
  select: playSelect,
  move: playMove,
  rotate: playRotate,
  push: playPush,
  lock: playLock,
  line: playLine,
  combo: playCombo,
  quad: playQuad,
  victory: playVictory,
  defeat: playDefeat,
  start: playStart,
  pause: playPause,
  resume: playResume,
  tick: playTick,
  opponent: playOpponent,
};

export const GAME_SOUND_TYPES = Object.keys(GAME_SOUNDS);

const SOUNDS = {
  notification: playNotification,
  chime: playChime,
  pop: playPop,
  ping: playPing,
  success: playSuccess,
  error: playError,
  warning: playWarning,
  click: playClick,
  delete: playDelete,
  scream: playScream,
};

// Le cri est réservé au jeu : il n'est pas proposé comme son de notification.
export const SOUND_TYPES = Object.keys(SOUNDS).filter((type) => type !== 'scream');

/**
 * Variantes proposees a l'utilisateur pour le son d'arrivee de message.
 * Chaque entree contient la cle technique (utilisable avec playSound)
 * et un libelle francais pour l'UI.
 */
export const NOTIFICATION_SOUND_VARIANTS = [
  { id: 'notification', label: 'Arpège (par défaut)', emoji: '🎵' },
  { id: 'chime', label: 'Carillon doux', emoji: '🔔' },
  { id: 'pop', label: 'Pop discret', emoji: '💧' },
  { id: 'ping', label: 'Ping moderne', emoji: '📱' },
];

const NOTIFICATION_SOUND_IDS = new Set(NOTIFICATION_SOUND_VARIANTS.map((v) => v.id));

/**
 * Joue un son par type
 * @param {string} type
 */
export const playSound = (type = 'notification') => {
  try {
    const ctx = unlockAudio();
    if (!ctx) return;
    (SOUNDS[type] || GAME_SOUNDS[type] || SOUNDS.notification)(ctx, ctx.currentTime);
  } catch (e) {
    console.warn('Son indisponible:', e.message);
  }
};

/** Rétro-compatibilité — arpège classique */
export const playNotificationSound = () => playSound('notification');

/**
 * Joue la variante de son de notification choisie (fallback "notification"
 * si la valeur fournie n'est pas une variante connue). Utilisee par le hook
 * de messagerie pour respecter la preference utilisateur.
 * @param {string} variant
 */
export const playNotificationVariant = (variant) => {
  const id = NOTIFICATION_SOUND_IDS.has(variant) ? variant : 'notification';
  playSound(id);
};

// ── Vibration ─────────────────────────────────────────────────
const VIBRATION_PATTERNS = {
  alert: [200, 100, 200, 100, 400],
  notification: [100, 50, 100],
  success: [50],
  error: [100, 30, 100, 30, 100],
  warning: [80, 40, 80],
  click: [15],
  delete: [40, 20, 40],
};

// Chrome refuse `navigator.vibrate` avant le premier geste de l'utilisateur
// et ecrit un avertissement dans la console. On interroge donc l'etat
// d'activation du document quand le navigateur le donne.
const isUserActive = () => {
  const activation = typeof navigator !== 'undefined' ? navigator.userActivation : null;
  if (!activation) return true;
  return activation.hasBeenActive === true;
};

/**
 * Vibration haptique (mobile uniquement). Sans geste de l'utilisateur, la
 * vibration est ignoree : le navigateur la refuserait de toute facon.
 * @param {'alert'|'notification'|'success'|'error'|'warning'|'click'|'delete'} type
 * @returns {boolean} true si la vibration a ete demandee au navigateur
 */
export const vibrate = (type = 'notification') => {
  if (!isUserActive()) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    navigator.vibrate(VIBRATION_PATTERNS[type] || VIBRATION_PATTERNS.notification);
    return true;
  } catch {
    return false;
  }
};

/**
 * Demande la permission pour les notifications navigateur
 * @returns {Promise<boolean>} true si la permission est accordée
 */
export const requestNotificationPermission = async () => {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const result = await Notification.requestPermission();
  return result === 'granted';
};

/**
 * Affiche une notification navigateur
 * @param {string} title - Titre de la notification
 * @param {Object} options - Options (body, icon, tag, etc.)
 */
export const showBrowserNotification = (title, options = {}) => {
  if (!('Notification' in window) || Notification.permission !== 'granted') return null;

  try {
    const notif = new Notification(title, {
      icon: publicUrl('Logos/logo-emag-192.png'),
      badge: publicUrl('Logos/logo-emag-192.png'),
      tag: 'emag-message', // Regroupe les notifications
      renotify: true,
      ...options,
    });

    // Fermer automatiquement après 5 secondes
    setTimeout(() => notif.close(), 5000);

    // Clic sur la notification → focus la fenêtre
    notif.onclick = () => {
      window.focus();
      notif.close();
    };

    return notif;
  } catch (e) {
    console.warn('Notification navigateur échouée:', e.message);
    return null;
  }
};
