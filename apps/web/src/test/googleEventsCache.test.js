import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    getGoogleEventsV2: vi.fn(),
    getGoogleEventV2: vi.fn(),
  },
}));

vi.mock('../utils/api', () => ({ default: mockApi }));

const QUERY = {
  calendarId: 'cal-1',
  timeMin: '2026-12-01T00:00:00.000Z',
  timeMax: '2026-12-31T23:59:59.999Z',
  singleEvents: true,
  maxResults: 2500,
  orderBy: 'startTime',
};

// Chaque test repart d'un état de cache vierge (les Map sont au niveau module).
async function loadCache() {
  vi.resetModules();
  return import('../utils/googleEventsCache');
}

// Laisse tourner les microtâches (lecture mémoire puis IndexedDB indisponible en jsdom).
async function flushMicrotasks(count = 12) {
  for (let i = 0; i < count; i += 1) {
    await Promise.resolve();
  }
}

describe('googleEventsCache', () => {
  let now = 1_700_000_000_000;

  beforeEach(() => {
    vi.resetAllMocks();
    now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('clé de cache normalisée', () => {
    it("produit la même clé quel que soit l'ordre des paramètres", async () => {
      const { buildGoogleEventsCacheKey } = await loadCache();

      const reordered = {
        orderBy: QUERY.orderBy,
        maxResults: QUERY.maxResults,
        singleEvents: QUERY.singleEvents,
        timeMax: QUERY.timeMax,
        timeMin: QUERY.timeMin,
        calendarId: QUERY.calendarId,
      };

      expect(buildGoogleEventsCacheKey(reordered)).toBe(buildGoogleEventsCacheKey(QUERY));
    });

    it('distingue calendrier, plage, singleEvents et recherche', async () => {
      const { buildGoogleEventsCacheKey } = await loadCache();
      const base = buildGoogleEventsCacheKey(QUERY);

      expect(buildGoogleEventsCacheKey({ ...QUERY, calendarId: 'cal-2' })).not.toBe(base);
      expect(buildGoogleEventsCacheKey({ ...QUERY, timeMin: '2026-11-01T00:00:00.000Z' })).not.toBe(
        base,
      );
      expect(buildGoogleEventsCacheKey({ ...QUERY, timeMax: '2027-01-31T23:59:59.999Z' })).not.toBe(
        base,
      );
      expect(buildGoogleEventsCacheKey({ ...QUERY, singleEvents: false })).not.toBe(base);
      expect(buildGoogleEventsCacheKey({ ...QUERY, q: 'chantier' })).not.toBe(base);
      expect(buildGoogleEventsCacheKey({ ...QUERY, maxResults: 500 })).not.toBe(base);
    });

    it("utilise un marqueur explicite quand aucun calendrier n'est fourni", async () => {
      const { buildGoogleEventsCacheKey } = await loadCache();
      const key = buildGoogleEventsCacheKey({ timeMin: 'a', timeMax: 'b' });

      // calendrier par défaut du service account, distinct d'un id explicite
      expect(key).toContain('|default|');
      expect(key).not.toBe(
        buildGoogleEventsCacheKey({ timeMin: 'a', timeMax: 'b', calendarId: 'x' }),
      );
    });
  });

  describe('hit / miss selon le TTL', () => {
    it('sert le second appel depuis le cache tant que le TTL est valide', async () => {
      const { fetchGoogleEvents, getGoogleEventsCacheStats } = await loadCache();
      mockApi.getGoogleEventsV2.mockResolvedValue({ items: [{ id: 'ev-1' }] });

      const first = await fetchGoogleEvents(QUERY);
      now += 5 * 60_000 - 1; // 1 ms avant expiration
      const second = await fetchGoogleEvents(QUERY);

      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(1);
      expect(second).toBe(first);
      expect(second.events).toEqual([{ id: 'ev-1' }]);
      expect(getGoogleEventsCacheStats().lists).toBe(1);
    });

    it('refait un appel réseau une fois le TTL dépassé', async () => {
      const { fetchGoogleEvents } = await loadCache();
      mockApi.getGoogleEventsV2
        .mockResolvedValueOnce({ items: [{ id: 'ev-1' }] })
        .mockResolvedValueOnce({ items: [{ id: 'ev-1' }, { id: 'ev-2' }] });

      await fetchGoogleEvents(QUERY);
      now += 5 * 60_000 + 1;
      const refreshed = await fetchGoogleEvents(QUERY);

      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(2);
      expect(refreshed.events).toHaveLength(2);
    });

    it('respecte un TTL personnalisé', async () => {
      const { fetchGoogleEvents } = await loadCache();
      mockApi.getGoogleEventsV2.mockResolvedValue({ items: [] });

      await fetchGoogleEvents(QUERY, { ttl: 1_000 });
      now += 1_001;
      await fetchGoogleEvents(QUERY, { ttl: 1_000 });

      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(2);
    });

    it('force ignore un cache encore frais (rafraîchissement après mutation)', async () => {
      const { fetchGoogleEvents } = await loadCache();
      mockApi.getGoogleEventsV2.mockResolvedValue({ items: [{ id: 'ev-1' }] });

      await fetchGoogleEvents(QUERY);
      await fetchGoogleEvents(QUERY, { force: true });

      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(2);
    });
  });

  describe('dédoublonnage des requêtes simultanées', () => {
    it("ne déclenche qu'un seul GET pour deux appels concurrents sur la même plage", async () => {
      const { fetchGoogleEvents, getGoogleEventsCacheStats } = await loadCache();
      let resolveRequest;
      mockApi.getGoogleEventsV2.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRequest = resolve;
          }),
      );

      const first = fetchGoogleEvents(QUERY);
      const second = fetchGoogleEvents(QUERY);
      await flushMicrotasks();

      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(1);
      expect(typeof resolveRequest).toBe('function');

      resolveRequest({ items: [{ id: 'ev-1' }] });
      const [a, b] = await Promise.all([first, second]);

      expect(a).toBe(b);
      expect(a.events).toEqual([{ id: 'ev-1' }]);
      expect(getGoogleEventsCacheStats().inFlight).toBe(0);
    });

    it("dédoublonne aussi les GET d'événement unitaire", async () => {
      const { fetchGoogleEvent } = await loadCache();
      let resolveRequest;
      mockApi.getGoogleEventV2.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRequest = resolve;
          }),
      );

      const first = fetchGoogleEvent('ev-9', 'cal-1');
      const second = fetchGoogleEvent('ev-9', 'cal-1');
      await flushMicrotasks();

      expect(mockApi.getGoogleEventV2).toHaveBeenCalledTimes(1);

      resolveRequest({ id: 'ev-9', summary: 'AF 123' });
      const [a, b] = await Promise.all([first, second]);

      expect(a).toBe(b);
      expect(a).toEqual({ id: 'ev-9', summary: 'AF 123' });
    });
  });

  describe('invalidation après mutation', () => {
    it('vide le cache de liste et force un nouveau GET', async () => {
      const { fetchGoogleEvents, getCachedGoogleEvents, invalidateGoogleEventsCache } =
        await loadCache();
      mockApi.getGoogleEventsV2.mockResolvedValue({ items: [{ id: 'ev-1' }] });

      await fetchGoogleEvents(QUERY);
      expect(getCachedGoogleEvents(QUERY)).not.toBeNull();

      invalidateGoogleEventsCache();
      expect(getCachedGoogleEvents(QUERY)).toBeNull();

      await fetchGoogleEvents(QUERY);
      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(2);
    });

    it('vide aussi le cache unitaire par événement', async () => {
      const { fetchGoogleEvent, getCachedGoogleEvent, invalidateGoogleEventsCache } =
        await loadCache();
      mockApi.getGoogleEventV2.mockResolvedValue({ id: 'ev-9', summary: 'AF 123' });

      await fetchGoogleEvent('ev-9', 'cal-1');
      expect(getCachedGoogleEvent('ev-9', 'cal-1')).toMatchObject({ id: 'ev-9' });

      invalidateGoogleEventsCache();
      expect(getCachedGoogleEvent('ev-9', 'cal-1')).toBeNull();

      await fetchGoogleEvent('ev-9', 'cal-1');
      expect(mockApi.getGoogleEventV2).toHaveBeenCalledTimes(2);
    });

    it('indexe les événements des listes pour un accès unitaire sans réseau', async () => {
      const { fetchGoogleEvents, fetchGoogleEventsByIds } = await loadCache();
      mockApi.getGoogleEventsV2.mockResolvedValue({
        items: [
          { id: 'ev-1', summary: 'A' },
          { id: 'ev-2', summary: 'B' },
        ],
      });

      await fetchGoogleEvents(QUERY);
      const events = await fetchGoogleEventsByIds(['ev-2', 'ev-1', 'ev-2']);

      expect(events.map((ev) => ev.id)).toEqual(['ev-2', 'ev-1']);
      expect(mockApi.getGoogleEventV2).not.toHaveBeenCalled();
    });
  });

  describe('isolation des objets et réponses en vol', () => {
    it('retourne des copies : annoter un événement ne corrompt pas le cache', async () => {
      const {
        fetchGoogleEvents,
        fetchGoogleEventsByIds,
        getCachedGoogleEvent,
        getCachedGoogleEvents,
      } = await loadCache();
      mockApi.getGoogleEventsV2.mockResolvedValue({ items: [{ id: 'ev-1', summary: 'AF 123' }] });

      await fetchGoogleEvents(QUERY);

      const events = await fetchGoogleEventsByIds(['ev-1']);
      expect(events).toHaveLength(1);

      // Ce que fait le panneau d'affaire : annotation locale de l'événement.
      events[0].affaire = 'AF 123';
      events[0].summary = 'modifié localement';

      expect(getCachedGoogleEvent('ev-1')).toMatchObject({ summary: 'AF 123' });
      expect(getCachedGoogleEvent('ev-1').affaire).toBeUndefined();
      expect(getCachedGoogleEvents(QUERY).events[0]).toMatchObject({ summary: 'AF 123' });
    });

    it("n'écrit pas une réponse partie avant une invalidation et relance un appel propre", async () => {
      const { fetchGoogleEvents, getCachedGoogleEvents, invalidateGoogleEventsCache } =
        await loadCache();

      let resolveStale;
      mockApi.getGoogleEventsV2
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveStale = resolve;
            }),
        )
        .mockResolvedValueOnce({ items: [{ id: 'fresh' }] });

      const staleRequest = fetchGoogleEvents(QUERY);
      await flushMicrotasks();
      expect(typeof resolveStale).toBe('function');

      // Mutation : le cache est invalidé alors que la requête est encore en vol.
      invalidateGoogleEventsCache();
      resolveStale({ items: [{ id: 'stale' }] });

      const result = await staleRequest;

      expect(result.events.map((ev) => ev.id)).toEqual(['fresh']);
      expect(getCachedGoogleEvents(QUERY).events.map((ev) => ev.id)).toEqual(['fresh']);
      expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(2);
    });
  });
});
