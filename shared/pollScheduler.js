/**
 * Scheduler unique des pollings d'interface.
 *
 * Module partagé par le front (`apps/web`, via `src/utils/pollScheduler.js`) et
 * par le client TV (`apps/tv-client/main.js`, servi sous
 * `/tv-client/pollScheduler.js`). Il vit hors de `apps/web/src` exprès : un
 * refactor du front ne doit pas pouvoir casser le kiosque.
 *
 * Chaque `startVisibilityInterval` entretenait son propre `setInterval` et son
 * propre écouteur `visibilitychange` : quatorze pollings montés, c'était
 * quatorze minuteurs et quatorze écouteurs, donc autant de réveils du thread
 * principal et aucune garantie que les pollings dus au même instant partent
 * groupés.
 *
 * Ce module tient **un seul** `setTimeout`, armé sur la tâche la plus proche,
 * et **un seul** écouteur `visibilitychange` (plus un seul `focus` dès qu'un
 * polling suit le focus). Les tâches dues dans le même tick exécutent leurs
 * rappels dans le même lot, une fois chacune.
 *
 * Contrat conservé, tâche par tâche : aucun rappel onglet masqué, rattrapage
 * immédiat au retour (fusionné avec le `focus` qui l'accompagne via
 * `coalesceMs`), cycle recalculé après le rattrapage, cadence exacte en régime
 * visible.
 */

const DEFAULT_COALESCE_MS = 2000;

/** @type {Set<{callback: () => void, delayMs: number, coalesceMs: number, refreshOnFocus: boolean, lastRunAt: number, nextDueAt: number}>} */
const tasks = new Set();

let timerId = null;
/** Vrai entre un masquage et le rattrapage qui suit le retour. */
let masked = false;
let visibilityListening = false;
let focusListening = false;

const isVisible = () => document.visibilityState === 'visible';

function armTimer() {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
  if (masked || tasks.size === 0 || !isVisible()) return;
  let nextDueAt = Infinity;
  for (const task of tasks) {
    if (task.nextDueAt < nextDueAt) nextDueAt = task.nextDueAt;
  }
  timerId = setTimeout(runDue, Math.max(0, nextDueAt - Date.now()));
}

// Un rappel qui lève ne doit priver les autres tâches du lot de leur tick :
// l'erreur reste visible dans la console, le scheduler continue de battre.
function runTask(task) {
  try {
    task.callback();
  } catch (error) {
    console.error('[pollScheduler] rappel de polling en échec :', error);
  }
}

function runDue() {
  timerId = null;
  if (masked || tasks.size === 0 || !isVisible()) return;
  const now = Date.now();
  const due = [];
  for (const task of tasks) {
    if (task.nextDueAt <= now) due.push(task);
  }
  if (due.length === 0) {
    armTimer();
    return;
  }
  // Cadence exacte : on réarme avant d'exécuter et chaque rappel garde sa
  // phase (un rappel en retard d'un tick ne décale pas les suivants).
  for (const task of due) {
    task.nextDueAt += task.delayMs;
    if (task.nextDueAt <= now) task.nextDueAt = now + task.delayMs;
    task.lastRunAt = now;
  }
  armTimer();
  for (const task of due) runTask(task);
}

function runBatch(batch, now) {
  for (const task of batch) {
    task.lastRunAt = now;
    task.nextDueAt = now + task.delayMs;
  }
  armTimer();
  for (const task of batch) runTask(task);
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    masked = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    return;
  }
  if (!masked) return;
  masked = false;
  if (tasks.size === 0) return;
  const now = Date.now();
  const batch = [];
  for (const task of tasks) {
    // Le retour recale le cycle de chaque polling, y compris quand son rappel
    // est absorbé par la fenêtre de fusion.
    task.nextDueAt = now + task.delayMs;
    if (now - task.lastRunAt >= task.coalesceMs) batch.push(task);
  }
  runBatch(batch, now);
}

function onFocus() {
  if (masked || !isVisible()) return;
  const now = Date.now();
  const batch = [];
  for (const task of tasks) {
    if (!task.refreshOnFocus) continue;
    if (now - task.lastRunAt < task.coalesceMs) continue;
    batch.push(task);
  }
  if (batch.length === 0) return;
  runBatch(batch, now);
}

function syncListeners() {
  const wantVisibility = tasks.size > 0;
  if (wantVisibility && !visibilityListening) {
    document.addEventListener('visibilitychange', onVisibilityChange);
    visibilityListening = true;
  } else if (!wantVisibility && visibilityListening) {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    visibilityListening = false;
  }

  let wantFocus = false;
  for (const task of tasks) {
    if (task.refreshOnFocus) {
      wantFocus = true;
      break;
    }
  }
  if (wantFocus && !focusListening) {
    window.addEventListener('focus', onFocus);
    focusListening = true;
  } else if (!wantFocus && focusListening) {
    window.removeEventListener('focus', onFocus);
    focusListening = false;
  }
}

/**
 * Enregistre un polling dans le scheduler partagé.
 *
 * @param {{ callback: () => void, delayMs: number, refreshOnFocus?: boolean, coalesceMs?: number }} poll
 * @returns {() => void} désenregistrement (à appeler au démontage)
 */
export function registerPoll({
  callback,
  delayMs,
  refreshOnFocus = false,
  coalesceMs = DEFAULT_COALESCE_MS,
}) {
  const now = Date.now();
  const task = {
    callback,
    delayMs,
    coalesceMs,
    refreshOnFocus,
    lastRunAt: now,
    nextDueAt: now + delayMs,
  };
  // Un polling monté onglet masqué doit attendre le retour, pas tirer tout de
  // suite : c'est le premier `visibilitychange` qui le rattrapera.
  masked = !isVisible();
  tasks.add(task);
  syncListeners();
  armTimer();

  return () => {
    if (!tasks.delete(task)) return;
    syncListeners();
    if (tasks.size === 0) masked = !isVisible();
    armTimer();
  };
}

/** État interne, pour les tests et les diagnostics en DEV. */
export function getPollSchedulerState() {
  return {
    taskCount: tasks.size,
    timerArmed: timerId !== null,
    visibilityListener: visibilityListening,
    focusListener: focusListening,
    masked,
  };
}

export default registerPoll;
