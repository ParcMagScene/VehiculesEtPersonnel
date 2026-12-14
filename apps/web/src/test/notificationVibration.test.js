// Test — la vibration ne part pas avant le premier geste de l'utilisateur.
// Chrome refuse l'appel et ecrit un avertissement dans la console.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { vibrate } from '../utils/notificationSound';

const setActivation = (hasBeenActive) => {
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { hasBeenActive },
  });
};

let vibrateSpy;

beforeEach(() => {
  vibrateSpy = vi.fn(() => true);
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrateSpy });
});

afterEach(() => {
  delete navigator.vibrate;
  delete navigator.userActivation;
});

describe('vibration et geste utilisateur', () => {
  it("n'envoie rien avant le premier geste", () => {
    setActivation(false);

    expect(vibrate('alert')).toBe(false);
    expect(vibrateSpy).not.toHaveBeenCalled();
  });

  it('envoie le motif apres le premier geste', () => {
    setActivation(true);

    expect(vibrate('alert')).toBe(true);
    expect(vibrateSpy).toHaveBeenCalledWith([200, 100, 200, 100, 400]);
  });

  it("envoie quand le navigateur ne donne pas l'etat d'activation", () => {
    delete navigator.userActivation;

    expect(vibrate('notification')).toBe(true);
    expect(vibrateSpy).toHaveBeenCalledWith([100, 50, 100]);
  });

  it('ne casse pas quand la vibration manque', () => {
    setActivation(true);
    delete navigator.vibrate;

    expect(vibrate('notification')).toBe(false);
  });
});
