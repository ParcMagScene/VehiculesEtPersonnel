import { publicUrl } from './publicUrl';

// Musique de fond TetriMag : theme Korobeiniki inverse, boucle WAV generee
// par scripts/gen-magtris-music.py a partir de la partition MIDI.
const MUSIC_PATH = 'magtris/tetris-theme-reversed.wav';
// Volume par defaut : 40 % de 0,8, soit 0,32 avant l'ajout du reglage.
const MUSIC_MAX_VOLUME = 0.8;
const MUSIC_VOLUME_KEY = 'magtris:musicVolume';
const DEFAULT_MUSIC_VOLUME = 40;

let audio = null;
let wanted = false;
let retryHandler = null;

const UNLOCK_EVENTS = ['pointerdown', 'keydown'];

const clampPercent = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_MUSIC_VOLUME;
  return Math.max(0, Math.min(100, Math.round(number)));
};

/** Lit le volume memorise de la musique (0..100), ou le volume par defaut. */
export const readMagtrisMusicVolume = () => {
  try {
    const stored = localStorage.getItem(MUSIC_VOLUME_KEY);
    if (stored === null || stored === '') return DEFAULT_MUSIC_VOLUME;
    return clampPercent(stored);
  } catch {
    return DEFAULT_MUSIC_VOLUME;
  }
};

let musicVolume = readMagtrisMusicVolume();

const applyVolume = (element) => {
  if (!element) return;
  element.volume = (musicVolume / 100) * MUSIC_MAX_VOLUME;
};

const getAudio = () => {
  if (typeof Audio === 'undefined') return null;
  if (!audio) {
    audio = new Audio(publicUrl(MUSIC_PATH));
    audio.loop = true;
    audio.preload = 'auto';
    applyVolume(audio);
  }
  return audio;
};

/** Regle le volume de la musique (0..100), distinct du volume des sons du jeu. */
export const setMagtrisMusicVolume = (value) => {
  musicVolume = clampPercent(value);
  try {
    localStorage.setItem(MUSIC_VOLUME_KEY, String(musicVolume));
  } catch {
    /* preference non memorisee : le volume s'applique quand meme */
  }
  applyVolume(audio);
  return musicVolume;
};

const clearRetry = () => {
  if (!retryHandler || typeof window === 'undefined') return;
  for (const eventName of UNLOCK_EVENTS) {
    window.removeEventListener(eventName, retryHandler, true);
  }
  retryHandler = null;
};

/** Reessaie la lecture au prochain geste si le navigateur l'a bloquee. */
const armRetry = () => {
  if (retryHandler || typeof window === 'undefined') return;
  retryHandler = () => {
    clearRetry();
    if (wanted) playMagtrisMusic();
  };
  for (const eventName of UNLOCK_EVENTS) {
    window.addEventListener(eventName, retryHandler, { passive: true, capture: true });
  }
};

/** Lance la musique de fond (le navigateur peut refuser avant un geste). */
export const playMagtrisMusic = () => {
  wanted = true;
  const element = getAudio();
  if (!element) return;
  try {
    const playback = element.play();
    if (playback && typeof playback.then === 'function') {
      playback.then(
        () => clearRetry(),
        () => {
          if (wanted) armRetry();
        },
      );
    }
  } catch {
    /* lecture refusee par le navigateur */
    armRetry();
  }
};

/** Met la musique en pause sans perdre la position de lecture. */
export const pauseMagtrisMusic = () => {
  wanted = false;
  clearRetry();
  if (!audio) return;
  try {
    audio.pause();
  } catch {
    /* element audio indisponible */
  }
};

/** Arrete la musique et revient au debut. */
export const stopMagtrisMusic = () => {
  wanted = false;
  clearRetry();
  if (!audio) return;
  try {
    audio.pause();
    audio.currentTime = 0;
  } catch {
    /* element audio indisponible */
  }
};
