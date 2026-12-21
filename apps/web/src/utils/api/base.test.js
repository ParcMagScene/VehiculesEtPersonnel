import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAllIndexedDB, loadAuthFromIDB, saveAuthToIDB } from '../indexedDB.js';
import { ApiClient } from './base.js';

vi.mock('../indexedDB.js', () => ({
  clearAllIndexedDB: vi.fn(),
  loadAuthFromIDB: vi.fn(),
  saveAuthToIDB: vi.fn(),
}));

const STALE_USER = { id: 1, email: 'admin@magsav.com', name: 'Alex FLAHAUT' };

describe('ApiClient — session expirée', () => {
  let reloadSpy;
  let fetchMock;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    loadAuthFromIDB.mockResolvedValue(STALE_USER);
    clearAllIndexedDB.mockResolvedValue(undefined);
    saveAuthToIDB.mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    reloadSpy = vi.fn();
    const originalLocation = window.location;
    delete window.location;
    window.location = { ...originalLocation, reload: reloadSpy };

    fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Session expirée ou révoquée' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('ne restaure pas le compte depuis IndexedDB et ne relance pas de rechargement en boucle', async () => {
    // Session expirée côté serveur, compte encore présent dans le stockage local.
    localStorage.setItem('auth_hint', '1');
    localStorage.setItem('auth_user', JSON.stringify(STALE_USER));
    const client = new ApiClient();

    // Deux requêtes concurrentes reçoivent 401 (comme au démarrage de l'app).
    await Promise.allSettled([client.request('/vehicles'), client.request('/reservations')]);
    expect(reloadSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('auth_invalidated')).toBe('1');
    expect(localStorage.getItem('auth_user')).toBeNull();
    expect(localStorage.getItem('auth_hint')).toBeNull();

    // Rechargement simulé : IndexedDB n'a pas encore fini sa purge et contient
    // toujours le compte. Le marqueur doit empêcher sa restauration.
    clearAllIndexedDB.mockClear();
    loadAuthFromIDB.mockClear();
    const fetchCallsBeforeReload = fetchMock.mock.calls.length;
    const nextClient = new ApiClient();
    await nextClient._initReady;

    expect(loadAuthFromIDB).not.toHaveBeenCalled();
    expect(clearAllIndexedDB).toHaveBeenCalledTimes(1);
    expect(nextClient.user).toBeNull();
    expect(nextClient.isAuthenticated()).toBe(false);
    expect(localStorage.getItem('auth_invalidated')).toBeNull();
    expect(fetchMock.mock.calls.length).toBe(fetchCallsBeforeReload);

    // Aucun nouveau rechargement n'est programmé : la boucle est cassée.
    vi.advanceTimersByTime(5000);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
