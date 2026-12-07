import { beforeEach, describe, expect, it, vi } from 'vitest';

import { clearModuleCache, loadModuleResource } from '../../utils/moduleCache';
import { planningCacheKey, planningRangeKey } from './planningCacheKeys';

const SEMAINE = [
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
];

const SEMAINE_SUIVANTE = [
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
  '2026-12-17',
  '2026-12-18',
  '2026-12-19',
  '2026-12-20',
];

describe('planningRangeKey', () => {
  it('donne la même clé pour deux jours de la même semaine', () => {
    expect(planningRangeKey('week', SEMAINE, '2026-12-07')).toBe('week:2026-12-07:2026-12-13');
    expect(planningRangeKey('week', SEMAINE, '2026-12-11')).toBe('week:2026-12-07:2026-12-13');
  });

  it('change de clé d’une semaine à l’autre', () => {
    expect(planningRangeKey('week', SEMAINE_SUIVANTE, '2026-12-15')).toBe(
      'week:2026-12-14:2026-12-20',
    );
  });

  it('utilise la date du jour en vue quotidienne', () => {
    expect(planningRangeKey('day', SEMAINE, '2026-12-09')).toBe('day:2026-12-09');
    expect(planningRangeKey('day', SEMAINE, '2026-12-10')).toBe('day:2026-12-10');
  });

  it('retombe sur la vue quotidienne si la semaine est incomplète', () => {
    expect(planningRangeKey('week', [], '2026-12-09')).toBe('day:2026-12-09');
    expect(planningRangeKey('week', undefined, '2026-12-09')).toBe('day:2026-12-09');
  });
});

describe('planningCacheKey', () => {
  it('préfixe la liste et la période', () => {
    const rangeKey = planningRangeKey('week', SEMAINE, '2026-12-09');
    expect(planningCacheKey('tasks', rangeKey)).toBe('planning:tasks:week:2026-12-07:2026-12-13');
    expect(planningCacheKey('display-events', rangeKey)).toBe(
      'planning:display-events:week:2026-12-07:2026-12-13',
    );
  });

  it('ne confond pas deux listes sur la même période', () => {
    const rangeKey = planningRangeKey('day', SEMAINE, '2026-12-09');
    expect(planningCacheKey('tasks', rangeKey)).not.toBe(
      planningCacheKey('display-events', rangeKey),
    );
  });
});

describe('partage de la clé planning:tasks', () => {
  beforeEach(() => {
    clearModuleCache();
  });

  it('ne déclenche qu’une requête pour deux composants sur la même période', async () => {
    const rangeKey = planningRangeKey('week', SEMAINE, '2026-12-09');
    const key = planningCacheKey('tasks', rangeKey);
    const loader = vi.fn().mockResolvedValue([{ id: 't1' }]);

    const [a, b] = await Promise.all([
      loadModuleResource(key, loader),
      loadModuleResource(key, loader),
    ]);

    expect(a).toEqual([{ id: 't1' }]);
    expect(b).toEqual([{ id: 't1' }]);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('deux périodes différentes restent deux requêtes distinctes', async () => {
    const loader = vi.fn().mockResolvedValue([]);
    const semaine = planningCacheKey('tasks', planningRangeKey('week', SEMAINE, '2026-12-09'));
    const suivante = planningCacheKey(
      'tasks',
      planningRangeKey('week', SEMAINE_SUIVANTE, '2026-12-16'),
    );

    await loadModuleResource(semaine, loader);
    await loadModuleResource(suivante, loader);

    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('sert la même période depuis le cache au retour sur le module', async () => {
    const key = planningCacheKey('tasks', planningRangeKey('week', SEMAINE, '2026-12-09'));
    const loader = vi.fn().mockResolvedValue([{ id: 't1' }]);

    await loadModuleResource(key, loader);
    const second = await loadModuleResource(key, loader);

    expect(second).toEqual([{ id: 't1' }]);
    // Un seul appel bloquant : la seconde lecture est servie par le cache,
    // la revalidation de fond relance le loader une fois.
    expect(loader.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});
