import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearModuleCache,
  getModuleCacheSize,
  invalidateModuleCache,
  loadModuleResource,
  readModuleCache,
  subscribeModuleCache,
  writeModuleCache,
} from './moduleCache';

describe('moduleCache', () => {
  beforeEach(() => {
    clearModuleCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearModuleCache();
  });

  it('sert immédiatement la valeur en cache, puis revalide en arrière-plan', async () => {
    const loader = vi.fn().mockResolvedValue({ total: 42 });

    const first = await loadModuleResource('annuaire:list', loader);
    const second = await loadModuleResource('annuaire:list', loader);

    // Le second appel ne dépend pas du réseau : même objet servi depuis le cache.
    expect(first).toEqual({ total: 42 });
    expect(second).toBe(first);
    // La revalidation de fond a bien relancé le loader une seule fois.
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
  });

  it('refait l’appel une fois le TTL dépassé', async () => {
    vi.useFakeTimers();
    const loader = vi.fn().mockResolvedValueOnce('A').mockResolvedValueOnce('B');

    expect(await loadModuleResource('annuaire:stats', loader, { ttl: 1000 })).toBe('A');
    vi.advanceTimersByTime(1500);
    expect(await loadModuleResource('annuaire:stats', loader, { ttl: 1000 })).toBe('B');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('force ignore le cache mais repeuple l’entrée', async () => {
    const loader = vi.fn().mockResolvedValueOnce('ancien').mockResolvedValueOnce('frais');

    await loadModuleResource('annuaire:list', loader);
    expect(await loadModuleResource('annuaire:list', loader, { force: true })).toBe('frais');
    expect(readModuleCache('annuaire:list')).toBe('frais');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('partage la requête en vol entre deux appelants', async () => {
    let resolveLoader;
    const loader = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveLoader = resolve;
        }),
    );

    const p1 = loadModuleResource('annuaire:lookups', loader);
    const p2 = loadModuleResource('annuaire:lookups', loader);
    // Le loader est invoqué dans une micro-tâche : on laisse le tour se terminer
    // pour récupérer sa fonction de résolution.
    await Promise.resolve();
    resolveLoader({ ok: true });

    expect(await p1).toEqual({ ok: true });
    expect(await p2).toEqual({ ok: true });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('invalide seulement le préfixe demandé', () => {
    writeModuleCache('annuaire:list', ['a']);
    writeModuleCache('orders:clients', ['b']);

    invalidateModuleCache('annuaire:');

    expect(readModuleCache('annuaire:list')).toBeUndefined();
    expect(readModuleCache('orders:clients')).toEqual(['b']);
    expect(getModuleCacheSize()).toBe(1);
  });

  it('n’écrit pas dans le cache une réponse partie avant l’invalidation', async () => {
    let resolveLoader;
    const loader = () =>
      new Promise((resolve) => {
        resolveLoader = resolve;
      });

    const pending = loadModuleResource('annuaire:list', loader);
    await Promise.resolve();
    invalidateModuleCache('annuaire:');
    resolveLoader('périmé');
    await pending;

    expect(readModuleCache('annuaire:list')).toBeUndefined();
  });

  it('ignore une clé vide et appelle directement le loader', async () => {
    const loader = vi.fn().mockResolvedValue('direct');
    expect(await loadModuleResource('', loader)).toBe('direct');
    expect(getModuleCacheSize()).toBe(0);
  });

  it('revalide en arrière-plan après avoir servi le cache', async () => {
    writeModuleCache('annuaire:stats', { total: 1 });
    const loader = vi.fn().mockResolvedValue({ total: 2 });
    const received = [];
    const unsubscribe = subscribeModuleCache('annuaire:stats', (data) => received.push(data));

    expect(await loadModuleResource('annuaire:stats', loader)).toEqual({ total: 1 });
    await vi.waitFor(() => expect(received).toEqual([{ total: 2 }]));

    expect(loader).toHaveBeenCalledTimes(1);
    expect(readModuleCache('annuaire:stats')).toEqual({ total: 2 });
    unsubscribe();
  });

  it('ne relance pas de requête quand revalidate est désactivé', async () => {
    writeModuleCache('annuaire:stats', { total: 1 });
    const loader = vi.fn().mockResolvedValue({ total: 2 });

    expect(await loadModuleResource('annuaire:stats', loader, { revalidate: false })).toEqual({
      total: 1,
    });
    await Promise.resolve();
    expect(loader).not.toHaveBeenCalled();
  });

  it('ne déclenche qu’une revalidation pour plusieurs lectures simultanées', async () => {
    writeModuleCache('annuaire:list', ['vieux']);
    const loader = vi.fn().mockResolvedValue(['neuf']);

    await Promise.all([
      loadModuleResource('annuaire:list', loader),
      loadModuleResource('annuaire:list', loader),
      loadModuleResource('annuaire:list', loader),
    ]);
    await vi.waitFor(() => expect(readModuleCache('annuaire:list')).toEqual(['neuf']));

    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('garde le cache quand la revalidation échoue', async () => {
    writeModuleCache('annuaire:list', ['stable']);
    const loader = vi.fn().mockRejectedValue(new Error('réseau'));

    expect(await loadModuleResource('annuaire:list', loader)).toEqual(['stable']);
    await vi.waitFor(() => expect(loader).toHaveBeenCalled());
    await Promise.resolve();

    expect(readModuleCache('annuaire:list')).toEqual(['stable']);
  });

  it('notifie aussi une valeur fraîche chargée sans cache', async () => {
    const loader = vi.fn().mockResolvedValue(['frais']);
    const received = [];
    const unsubscribe = subscribeModuleCache('annuaire:', (data, key) =>
      received.push([key, data]),
    );

    await loadModuleResource('annuaire:list', loader);
    await vi.waitFor(() => expect(received).toEqual([['annuaire:list', ['frais']]]));
    unsubscribe();
  });
});
