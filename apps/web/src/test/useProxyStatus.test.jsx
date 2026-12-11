// Test — regroupement des rafraîchissements de l'état du proxy.
//
// Une grille de 16 caméras en erreur appelle `refresh()` 16 fois : une seule
// requête doit partir, car chaque appel touche `/api/video/proxy-status` (qui
// déclenche aussi la purge des paths orphelins).
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/api', () => ({
  default: { getVideoProxyStatus: vi.fn(() => Promise.resolve({ running: true })) },
}));

import { useProxyStatus } from '../hooks/useProxyStatus';
import api from '../utils/api';

beforeEach(() => {
  vi.useFakeTimers();
  api.getVideoProxyStatus.mockClear();
  api.getVideoProxyStatus.mockResolvedValue({ running: true });
});

afterEach(() => {
  vi.useRealTimers();
});

// Laisse passer la fenêtre de regroupement (300 ms) et les promesses.
async function flush(ms = 300) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useProxyStatus', () => {
  it('regroupe 16 erreurs de flux en une seule requête', async () => {
    const { result } = renderHook(() => useProxyStatus());
    await flush();
    expect(api.getVideoProxyStatus).toHaveBeenCalledTimes(1);
    expect(result.current.proxyAvailable).toBe(true);

    await act(async () => {
      for (let i = 0; i < 16; i++) result.current.refresh();
    });
    await flush();

    expect(api.getVideoProxyStatus).toHaveBeenCalledTimes(2);
  });

  it('relit l’état toutes les 30 s', async () => {
    renderHook(() => useProxyStatus());
    await flush();
    expect(api.getVideoProxyStatus).toHaveBeenCalledTimes(1);

    await flush(30_000);
    await flush();
    expect(api.getVideoProxyStatus).toHaveBeenCalledTimes(2);
  });

  it('ne lance pas deux requêtes en même temps', async () => {
    let resolveFirst;
    api.getVideoProxyStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const { result } = renderHook(() => useProxyStatus());
    await flush(); // première requête en vol

    await act(async () => {
      result.current.refresh();
    });
    await flush(); // pendant le vol : mise en attente
    expect(api.getVideoProxyStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({ running: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    await flush();

    expect(api.getVideoProxyStatus).toHaveBeenCalledTimes(2);
  });
});
