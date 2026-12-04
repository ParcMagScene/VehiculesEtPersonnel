// ═══════════════════════════════════════════════════════════════
// googleEventsCache.js — Cache partagé des événements Google Calendar
// ═══════════════════════════════════════════════════════════════
//
// Les GET /calendar/events sont lents (appel Google côté service account,
// jusqu'à 2500 events sur une fenêtre de plusieurs mois). Plusieurs modules
// (bannière calendrier, affaires, détail d'affaire) demandaient la même
// donnée à chaque montage, ce qui ralentissait la navigation.
//
// Ce module mutualise le chargement :
//   1. cache mémoire (LRU)  → réponse synchrone, navigation instantanée
//   2. cache IndexedDB      → survit aux reloads / nouveaux onglets
//   3. réseau               → seulement si l'entrée est absente ou périmée
//
// Les requêtes identiques simultanées sont dédoublonnées (une seule promesse
// partagée), et les événements unitaires sont mémorisés par id pour que le
// détail d'une affaire n'émette plus un GET par événement à chaque montage.
// ───────────────────────────────────────────────────────────────

import api from './api';

/** Durée de fraîcheur par défaut (alignée sur SYNC_INTERVAL_MS de useGoogleSync). */
export const GOOGLE_EVENTS_TTL_MS = 5 * 60_000;

const IDB_DB_NAME = 'emagGoogleSync';
const IDB_VERSION = 1;
const IDB_STORE = 'googleEventsCache';

const MAX_LIST_ENTRIES = 24;
const MAX_EVENT_ENTRIES = 500;
const DETAIL_FETCH_CONCURRENCY = 4;

/** @type {Map<string, {events: object[], timestamp: number}>} */
const listCache = new Map();
/** @type {Map<string, {event: object, timestamp: number}>} */
const eventCache = new Map();
/** @type {Map<string, Promise<any>>} */
const inFlightRequests = new Map();

// Génération du cache : incrémentée à chaque invalidation. Une réponse partie
// avant l'invalidation porte une génération périmée et ne doit pas réécrire
// le cache avec des données antérieures à la mutation.
let cacheEpoch = 0;

// ── IndexedDB (best-effort : no-op si indisponible) ─────────────

let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let request;
      try {
        request = indexedDB.open(IDB_DB_NAME, IDB_VERSION);
      } catch {
        resolve(null);
        return;
      }
      request.onerror = () => resolve(null);
      request.onsuccess = () => resolve(request.result);
      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
    }).catch(() => null);
  }
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, value, epoch) {
  if (epoch !== undefined && epoch !== cacheEpoch) return;
  const db = await openDb();
  if (!db) return;
  // L'ouverture d'IndexedDB peut prendre du temps : revérifier la génération.
  if (epoch !== undefined && epoch !== cacheEpoch) return;
  try {
    db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).put(value, key);
  } catch {
    /* silencieux — le cache mémoire suffit */
  }
}

async function idbClear() {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE).clear();
  } catch {
    /* silencieux */
  }
}

// ── Clés de cache ─────────────────────────────────────────────

/**
 * Normalise les paramètres d'une recherche d'événements en une clé stable.
 * L'ordre des query params envoyés par les appelants n'importe plus.
 */
export function buildGoogleEventsCacheKey(params = {}) {
  const singleEvents =
    params.singleEvents === undefined ? '1' : String(params.singleEvents) !== 'false' ? '1' : '0';
  return [
    'list',
    params.calendarId || 'default',
    params.timeMin || '',
    params.timeMax || '',
    singleEvents,
    params.maxResults ?? '',
    params.orderBy || '',
    params.q || '',
    params.pageToken || '',
  ].join('|');
}

// Les ids d'événement Google sont uniques : le calendrier ne sert qu'à la
// requête réseau. La clé reste donc stable même si l'appelant ne connaît pas
// le calendarId (cas du panneau d'affaire, qui n'a que les ids).
function buildEventCacheKey(eventId) {
  return `event|${eventId}`;
}

/** Ne transmet au client API que les paramètres réellement renseignés. */
function buildRequestParams(params = {}) {
  const out = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    out[key] = value;
  }
  return out;
}

// ── Mémoire (LRU) ─────────────────────────────────────────────

function touch(map, key, entry, maxEntries) {
  map.delete(key);
  map.set(key, entry);
  while (map.size > maxEntries) {
    map.delete(map.keys().next().value);
  }
}

function storeListEntry(key, entry) {
  touch(listCache, key, entry, MAX_LIST_ENTRIES);
}

/** Indexe les événements d'une liste pour les lookups unitaires. */
function indexEvents(events) {
  if (!Array.isArray(events)) return;
  const timestamp = Date.now();
  for (const ev of events) {
    if (!ev?.id) continue;
    touch(eventCache, buildEventCacheKey(ev.id), { event: ev, timestamp }, MAX_EVENT_ENTRIES);
  }
}

// ── API publique ──────────────────────────────────────────────

/**
 * Lecture synchrone du cache mémoire.
 * @returns {{events: object[], timestamp: number}|null}
 */
export function getCachedGoogleEvents(params = {}) {
  const key = buildGoogleEventsCacheKey(params);
  const entry = listCache.get(key);
  if (!entry) return null;
  touch(listCache, key, entry, MAX_LIST_ENTRIES);
  return entry;
}

/**
 * Lecture mémoire puis IndexedDB (sans réseau).
 * @param {object} params
 * @param {{skipMemory?: boolean}} [opts]
 * @returns {Promise<{events: object[], timestamp: number}|null>}
 */
export async function readGoogleEventsCache(params = {}, opts = {}) {
  const key = buildGoogleEventsCacheKey(params);
  if (!opts.skipMemory) {
    const memory = getCachedGoogleEvents(params);
    if (memory) return memory;
  }
  const persisted = await idbGet(key);
  if (!persisted || !Array.isArray(persisted.events)) return null;
  storeListEntry(key, persisted);
  indexEvents(persisted.events);
  return persisted;
}

/**
 * Charge les événements d'une plage : cache frais → IndexedDB frais → réseau.
 * Les appels concurrents sur la même clé partagent la même promesse.
 *
 * @param {object} params  Paramètres getGoogleEventsV2 (calendarId, timeMin, timeMax, …)
 * @param {{force?: boolean, ttl?: number}} [opts]
 * @returns {Promise<{events: object[], timestamp: number}>}
 */
export async function fetchGoogleEvents(params = {}, opts = {}) {
  const key = buildGoogleEventsCacheKey(params);
  const ttl = opts.ttl ?? GOOGLE_EVENTS_TTL_MS;

  if (!opts.force) {
    const memory = getCachedGoogleEvents(params);
    if (memory && Date.now() - memory.timestamp < ttl) return memory;

    const persisted = await idbGet(key);
    if (persisted && Array.isArray(persisted.events) && Date.now() - persisted.timestamp < ttl) {
      storeListEntry(key, persisted);
      indexEvents(persisted.events);
      return persisted;
    }
  }

  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const epoch = cacheEpoch;

  const request = api
    .getGoogleEventsV2(buildRequestParams(params))
    .then((data) => {
      const events = Array.isArray(data?.items) ? data.items : [];

      if (epoch !== cacheEpoch) {
        // Invalidation pendant le vol : ne rien écrire et relancer un appel
        // propre (une seule fois, pour borner la récursion).
        if (!opts._retry) {
          inFlightRequests.delete(key);
          return fetchGoogleEvents(params, { ...opts, force: true, _retry: true });
        }
        return { events, timestamp: Date.now() };
      }

      const entry = { events, timestamp: Date.now() };
      storeListEntry(key, entry);
      indexEvents(entry.events);
      idbSet(key, entry, epoch);
      return entry;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === request) inFlightRequests.delete(key);
    });

  inFlightRequests.set(key, request);
  return request;
}

/** Lecture synchrone d'un événement déjà chargé (liste ou détail). */
export function getCachedGoogleEvent(eventId, _calendarId) {
  if (!eventId) return null;
  const entry = eventCache.get(buildEventCacheKey(eventId));
  return entry?.event || null;
}

/**
 * Charge un événement unitaire (cache mémoire → IndexedDB → réseau),
 * avec dédoublonnage.
 * @returns {Promise<object|null>}
 */
export async function fetchGoogleEvent(eventId, calendarId, opts = {}) {
  if (!eventId) return null;
  const key = buildEventCacheKey(eventId);

  if (!opts.force) {
    const memory = eventCache.get(key);
    if (memory && Date.now() - memory.timestamp < GOOGLE_EVENTS_TTL_MS) return memory.event;

    const persisted = await idbGet(key);
    if (persisted?.event && Date.now() - persisted.timestamp < GOOGLE_EVENTS_TTL_MS) {
      touch(eventCache, key, persisted, MAX_EVENT_ENTRIES);
      return persisted.event;
    }
  }

  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const epoch = cacheEpoch;

  const request = api
    .getGoogleEventV2(eventId, calendarId)
    .then((event) => {
      if (epoch !== cacheEpoch) {
        if (!opts._retry) {
          inFlightRequests.delete(key);
          return fetchGoogleEvent(eventId, calendarId, { ...opts, force: true, _retry: true });
        }
        return event ? { ...event } : null;
      }

      if (event) {
        const entry = { event, timestamp: Date.now() };
        touch(eventCache, key, entry, MAX_EVENT_ENTRIES);
        idbSet(key, entry, epoch);
      }
      return event || null;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === request) inFlightRequests.delete(key);
    });

  inFlightRequests.set(key, request);
  return request;
}

/**
 * Charge plusieurs événements par id, avec concurrence bornée et cache.
 * Retourne les événements dans l'ordre demandé, en ignorant les échecs.
 */
export async function fetchGoogleEventsByIds(eventIds = [], calendarId, opts = {}) {
  const ids = [...new Set((eventIds || []).filter(Boolean))];
  if (ids.length === 0) return [];

  const concurrency = Math.max(
    1,
    Math.min(opts.concurrency || DETAIL_FETCH_CONCURRENCY, ids.length),
  );
  const results = new Array(ids.length).fill(null);
  let cursor = 0;

  const worker = async () => {
    while (cursor < ids.length) {
      const index = cursor;
      cursor += 1;
      try {
        const event = await fetchGoogleEvent(ids[index], calendarId);
        // Copie par appelant : annoter un événement (ex. numéro d'affaire) ne
        // doit jamais modifier l'objet partagé conservé dans le cache.
        results[index] = event ? { ...event } : null;
      } catch {
        results[index] = null;
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));
  return results.filter(Boolean);
}

/**
 * Vide le cache (mémoire + IndexedDB). À appeler après une mutation
 * d'événement pour éviter de servir une liste périmée.
 */
export function invalidateGoogleEventsCache() {
  // Incrémenté AVANT de vider : toute réponse déjà en vol devient obsolète.
  cacheEpoch += 1;
  listCache.clear();
  eventCache.clear();
  inFlightRequests.clear();
  idbClear();
}

/** Statistiques d'occupation (debug / tests). */
export function getGoogleEventsCacheStats() {
  return { lists: listCache.size, events: eventCache.size, inFlight: inFlightRequests.size };
}
