/**
 * Tests du scheduler partagé des pollings — un seul minuteur et un seul
 * écouteur pour l'ensemble des `startVisibilityInterval`, lots groupés et
 * arrêt propre de la dernière tâche.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPollSchedulerState, registerPoll } from './pollScheduler';

describe('pollScheduler', () => {
  let visibility = 'visible';
  let stops = [];

  function setVisibility(next, { dispatch = true } = {}) {
    visibility = next;
    if (dispatch) document.dispatchEvent(new Event('visibilitychange'));
  }

  function start(callback, delayMs, options) {
    const stop = registerPoll({ callback, delayMs, ...options });
    stops.push(stop);
    return stop;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    stops = [];
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
  });

  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete document.visibilityState;
  });

  it('ne tient qu’un seul minuteur et qu’un seul écouteur pour plusieurs pollings', () => {
    start(vi.fn(), 30000);
    start(vi.fn(), 60000);
    start(vi.fn(), 10000, { refreshOnFocus: true });

    expect(vi.getTimerCount()).toBe(1);
    expect(getPollSchedulerState()).toMatchObject({
      taskCount: 3,
      timerArmed: true,
      visibilityListener: true,
      focusListener: true,
    });
  });

  it('déclenche dans le même lot deux pollings dus ensemble', () => {
    const calls = [];
    start(() => calls.push('a'), 500);
    start(() => calls.push('b'), 500);

    vi.advanceTimersByTime(500);

    expect(calls).toEqual(['a', 'b']);
  });

  it('isole un rappel qui lève : les autres tâches du lot partent quand même', () => {
    const error = new Error('polling cassé');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const second = vi.fn();
    const third = vi.fn();
    start(() => {
      throw error;
    }, 500);
    start(second, 500);
    start(third, 500, { refreshOnFocus: true });

    vi.advanceTimersByTime(500);

    expect(second).toHaveBeenCalledTimes(1);
    expect(third).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('[pollScheduler] rappel de polling en échec :', error);

    // Le scheduler continue de battre pour tout le monde après l'échec.
    vi.advanceTimersByTime(500);
    expect(second).toHaveBeenCalledTimes(2);
    expect(third).toHaveBeenCalledTimes(2);
  });

  it('garde la cadence de chaque tâche malgré le minuteur commun', () => {
    const fast = vi.fn();
    const slow = vi.fn();
    start(fast, 500);
    start(slow, 1000);

    vi.advanceTimersByTime(2000);

    expect(fast).toHaveBeenCalledTimes(4);
    expect(slow).toHaveBeenCalledTimes(2);
  });

  it('arrête une seule tâche sans toucher aux autres', () => {
    const kept = vi.fn();
    const stopDropped = start(vi.fn(), 500);
    start(kept, 500);

    stopDropped();
    vi.advanceTimersByTime(1000);

    expect(kept).toHaveBeenCalledTimes(2);
    expect(getPollSchedulerState()).toMatchObject({ taskCount: 1, visibilityListener: true });
  });

  it('rend le minuteur et les écouteurs quand la dernière tâche s’arrête', () => {
    const stopA = start(vi.fn(), 500);
    const stopB = start(vi.fn(), 500, { refreshOnFocus: true });

    stopA();
    stopB();

    expect(vi.getTimerCount()).toBe(0);
    expect(getPollSchedulerState()).toMatchObject({
      taskCount: 0,
      timerArmed: false,
      visibilityListener: false,
      focusListener: false,
    });
  });

  it('ne laisse partir aucun rappel onglet masqué', () => {
    const fn = vi.fn();
    start(fn, 500);
    setVisibility('hidden');
    vi.advanceTimersByTime(30000);

    expect(fn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rattrape toutes les tâches en un seul lot au retour, une fois chacune', () => {
    const calls = [];
    start(() => calls.push('a'), 10000);
    start(() => calls.push('b'), 60000);
    start(() => calls.push('c'), 10000, { refreshOnFocus: true });
    setVisibility('hidden');
    vi.advanceTimersByTime(40000);

    setVisibility('visible');

    expect(calls).toEqual(['a', 'b', 'c']);
  });

  it('ne double pas un polling au retour quand son tick tombait juste après', () => {
    const fn = vi.fn();
    start(fn, 10000);
    vi.advanceTimersByTime(9000);
    setVisibility('hidden');
    vi.advanceTimersByTime(30000);

    setVisibility('visible');
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(9000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('recale le cycle de toutes les tâches au retour', () => {
    const fn = vi.fn();
    start(fn, 10000);
    setVisibility('hidden');
    vi.advanceTimersByTime(30000);
    setVisibility('visible');
    expect(fn).toHaveBeenCalledTimes(1);

    // 9 s après le retour : rien (le cycle repart de zéro).
    vi.advanceTimersByTime(9000);
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('ne fait partir le rattrapage sur focus que pour les tâches abonnées', () => {
    const withFocus = vi.fn();
    const withoutFocus = vi.fn();
    start(withFocus, 30000, { refreshOnFocus: true });
    start(withoutFocus, 30000);
    vi.advanceTimersByTime(5000);

    window.dispatchEvent(new Event('focus'));

    expect(withFocus).toHaveBeenCalledTimes(1);
    expect(withoutFocus).not.toHaveBeenCalled();
  });

  it('fusionne un retour d’onglet et le focus qui le suit', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true });
    setVisibility('hidden');
    vi.advanceTimersByTime(36000);

    setVisibility('visible');
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('focus'));

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('attend le retour pour un polling monté onglet masqué', () => {
    setVisibility('hidden');
    const fn = vi.fn();
    start(fn, 500);

    vi.advanceTimersByTime(5000);
    expect(fn).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
