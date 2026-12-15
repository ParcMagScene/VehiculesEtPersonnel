// Sauvegarde locale d'une partie solo Magtris en cours.
// La partie survit à la sortie du jeu et à la fermeture de l'onglet ;
// elle est effacée dès qu'elle est terminée ou remplacée.

const KEY_PREFIX = 'magtris:solo:';
const VERSION = 1;
/** Une partie trop vieille n'est plus proposée. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

function getStorage() {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Enregistre la partie en cours pour cet utilisateur. */
export function saveSoloGame(userId, game) {
  const store = getStorage();
  if (!store || !userId || !game || typeof game.levelId !== 'string') return;
  try {
    store.setItem(
      `${KEY_PREFIX}${userId}`,
      JSON.stringify({ version: VERSION, savedAt: Date.now(), ...game }),
    );
  } catch {
    /* quota plein ou navigation privée : la reprise reste indisponible */
  }
}

/** Relit la partie enregistrée ; renvoie null si elle n'est pas utilisable. */
export function loadSoloGame(userId) {
  const store = getStorage();
  if (!store || !userId) return null;
  try {
    const raw = store.getItem(`${KEY_PREFIX}${userId}`);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || saved.version !== VERSION) return null;
    if (typeof saved.levelId !== 'string') return null;
    if (!Array.isArray(saved.board) || saved.board.length === 0) return null;
    if (!Array.isArray(saved.quai)) return null;
    if (!Number.isFinite(saved.timeLeft) || saved.timeLeft <= 0) return null;
    if (Date.now() - Number(saved.savedAt || 0) > MAX_AGE_MS) {
      clearSoloGame(userId);
      return null;
    }
    return saved;
  } catch {
    return null;
  }
}

/** Uids deja utilises dans une sauvegarde (plateau, element en cours, quai). */
export function savedGameUids(game) {
  if (!game || typeof game !== 'object') return [];
  const uids = [];
  const push = (uid) => {
    if (uid !== undefined && uid !== null) uids.push(uid);
  };
  if (Array.isArray(game.board)) {
    for (const row of game.board) {
      if (!Array.isArray(row)) continue;
      for (const cell of row) {
        if (cell && typeof cell === 'object') push(cell.uid);
      }
    }
  }
  if (game.piece && typeof game.piece === 'object') push(game.piece.uid);
  if (Array.isArray(game.quai)) {
    for (const element of game.quai) {
      if (element && typeof element === 'object') push(element.uid);
    }
  }
  return uids;
}

/** Efface toutes les parties solo enregistrées sur cet appareil. */
export function clearAllSoloGames() {
  const store = getStorage();
  if (!store) return;
  try {
    const keys = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && key.startsWith(KEY_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => store.removeItem(key));
  } catch {
    /* rien à faire */
  }
}

/** Efface la partie enregistrée. */
export function clearSoloGame(userId) {
  const store = getStorage();
  if (!store || !userId) return;
  try {
    store.removeItem(`${KEY_PREFIX}${userId}`);
  } catch {
    /* rien à faire */
  }
}
