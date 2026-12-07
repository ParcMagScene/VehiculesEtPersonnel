/**
 * Tests startVisibilityInterval — suspension des pollings onglet masqué,
 * rattrapage au retour, et couverture du focus fenêtre (alt-tab).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startVisibilityInterval } from './visibilityInterval';

describe('startVisibilityInterval', () => {
  let visibility = 'visible';
  let stops = [];

  function setVisibility(next, { dispatch = true } = {}) {
    visibility = next;
    if (dispatch) document.dispatchEvent(new Event('visibilitychange'));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    stops = [];
    // jsdom expose `visibilityState` en lecture seule : on la rend pilotable le
    // temps du test, puis on rend la main à jsdom dans afterEach.
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
  });

  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    vi.useRealTimers();
    delete document.visibilityState;
  });

  function start(callback, delayMs, options) {
    const stop = startVisibilityInterval(callback, delayMs, options);
    stops.push(stop);
    return stop;
  }

  it('appelle le callback à chaque tick quand l’onglet est visible', () => {
    const fn = vi.fn();
    start(fn, 1000);

    vi.advanceTimersByTime(3000);

    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('ignore les ticks quand l’onglet est masqué', () => {
    const fn = vi.fn();
    start(fn, 1000);
    setVisibility('hidden');

    vi.advanceTimersByTime(30000);

    expect(fn).not.toHaveBeenCalled();
  });

  it('rafraîchit immédiatement au retour d’onglet, sans attendre le tick', () => {
    const fn = vi.fn();
    start(fn, 30000);
    setVisibility('hidden');
    vi.advanceTimersByTime(36000);
    expect(fn).not.toHaveBeenCalled();

    setVisibility('visible');

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ne rafraîchit pas sur un visibilitychange sans masquage préalable', () => {
    const fn = vi.fn();
    start(fn, 30000);

    document.dispatchEvent(new Event('visibilitychange'));

    expect(fn).not.toHaveBeenCalled();
  });

  it('ignore le focus fenêtre par défaut', () => {
    const fn = vi.fn();
    start(fn, 30000);
    vi.advanceTimersByTime(5000);

    window.dispatchEvent(new Event('focus'));

    expect(fn).not.toHaveBeenCalled();
  });

  it('rafraîchit sur un focus seul quand refreshOnFocus est activé (alt-tab)', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true });
    vi.advanceTimersByTime(5000);

    window.dispatchEvent(new Event('focus'));

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('fait repartir l’intervalle après un retour d’onglet', () => {
    const fn = vi.fn();
    start(fn, 10000);
    // Le prochain tick tomberait 1 s après le retour.
    vi.advanceTimersByTime(9000);
    setVisibility('hidden');
    vi.advanceTimersByTime(36000);
    expect(fn).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);

    // Nouveau cycle complet : le tick suivant part un délai après le retour.
    vi.advanceTimersByTime(9500);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('fusionne le retour d’onglet et le focus qui le suit', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true });
    setVisibility('hidden');
    vi.advanceTimersByTime(36000);

    setVisibility('visible');
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('focus'));

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('fusionne deux focus rapprochés', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true });
    vi.advanceTimersByTime(5000);

    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(200);
    window.dispatchEvent(new Event('focus'));

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('laisse passer deux focus séparés par plus que la fenêtre de fusion', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true, coalesceMs: 500 });
    vi.advanceTimersByTime(5000);

    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('focus'));

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('absorbe le focus émis juste après le montage', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true });

    window.dispatchEvent(new Event('focus'));

    expect(fn).not.toHaveBeenCalled();
  });

  it('n’appelle pas le callback sur un focus pendant que l’onglet est masqué', () => {
    const fn = vi.fn();
    start(fn, 30000, { refreshOnFocus: true });
    setVisibility('hidden');

    window.dispatchEvent(new Event('focus'));

    expect(fn).not.toHaveBeenCalled();
  });

  it('coupe le tick et les écouteurs à l’arrêt', () => {
    const fn = vi.fn();
    const stop = start(fn, 1000, { refreshOnFocus: true });

    stop();
    vi.advanceTimersByTime(5000);
    setVisibility('hidden');
    setVisibility('visible');
    window.dispatchEvent(new Event('focus'));

    expect(fn).not.toHaveBeenCalled();
  });
});
