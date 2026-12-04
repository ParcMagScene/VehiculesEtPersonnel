// ═══════════════════════════════════════════════════════════════
// useGoogleSync.js — Synchronisation intelligente Google Calendar
// Timer polling, BroadcastChannel multi-tab, diff silencieux
// Le cache (mémoire + IndexedDB + dédoublonnage) est mutualisé dans
// utils/googleEventsCache.js pour être partagé avec les autres modules.
// ═══════════════════════════════════════════════════════════════

import { endOfMonth, endOfWeek, endOfYear, startOfMonth, startOfWeek, startOfYear } from 'date-fns';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  buildGoogleEventsCacheKey,
  fetchGoogleEvents,
  getCachedGoogleEvents,
  readGoogleEventsCache,
} from '../utils/googleEventsCache';

const CHANNEL_NAME = 'emag-google-sync';
const SYNC_INTERVAL_MS = 5 * 60 * 1000; // 5 min entre chaque sync
const LEADER_HEARTBEAT_MS = 15 * 1000; // 15s heartbeat leader
const LEADER_TIMEOUT_MS = 30 * 1000; // 30s sans heartbeat → leader mort
const INITIAL_FETCH_DEBOUNCE_MS = 300;

// ── Diff engine ──

/**
 * Compare deux listes d'événements et retourne les changements.
 * @returns {{ added: Event[], removed: Event[], updated: Event[], unchanged: number }}
 */
function diffEvents(oldEvents, newEvents) {
  const oldMap = new Map(oldEvents.map((e) => [e.id, e]));
  const newMap = new Map(newEvents.map((e) => [e.id, e]));
  const added = [];
  const removed = [];
  const updated = [];
  let unchanged = 0;

  for (const [id, ev] of newMap) {
    const old = oldMap.get(id);
    if (!old) {
      added.push(ev);
    } else if (
      old.updated !== ev.updated ||
      old.summary !== ev.summary ||
      old.start?.dateTime !== ev.start?.dateTime ||
      old.end?.dateTime !== ev.end?.dateTime ||
      old.start?.date !== ev.start?.date ||
      old.end?.date !== ev.end?.date
    ) {
      updated.push(ev);
    } else {
      unchanged++;
    }
  }

  for (const id of oldMap.keys()) {
    if (!newMap.has(id)) {
      removed.push(oldMap.get(id));
    }
  }

  return { added, removed, updated, unchanged };
}

function getEventsRange(view, currentDate) {
  if (!currentDate) return null;

  if (view === 'week') {
    return {
      timeMin: startOfWeek(currentDate, { weekStartsOn: 1 }),
      timeMax: endOfWeek(currentDate, { weekStartsOn: 1 }),
    };
  }
  if (view === 'month') {
    return { timeMin: startOfMonth(currentDate), timeMax: endOfMonth(currentDate) };
  }
  if (view === 'year') {
    return { timeMin: startOfYear(currentDate), timeMax: endOfYear(currentDate) };
  }
  return null;
}

// ── Hook principal ──

/**
 * useGoogleSync — gère la synchronisation Google Calendar
 * - Lecture immédiate du cache partagé (pas d'écran vide à la navigation)
 * - Leader election multi-tab via BroadcastChannel
 * - Cache IndexedDB (survit aux reloads)
 * - Diff silencieux (pas de flash si pas de changement)
 * - Timer polling configurable
 *
 * @param {{ isSignedIn: boolean, view: string, currentDate: Date, calendarId: string }} opts
 * @returns {{ events: Event[], loading: boolean, fetchNow: () => void, lastSync: number|null, isLeader: boolean, fetchError: Error|null }}
 */
export function useGoogleSync({ isSignedIn, view, currentDate, calendarId }) {
  const [snapshot, setSnapshot] = useState({ key: '', events: [] });
  const [loadingKey, setLoadingKey] = useState('');
  const [lastSync, setLastSync] = useState(null);
  const [isLeader, setIsLeader] = useState(true);
  const [fetchError, setFetchError] = useState(null);

  const channelRef = useRef(null);
  const timerRef = useRef(null);
  const heartbeatTimerRef = useRef(null);
  const lastLeaderHeartbeatRef = useRef(Date.now());
  const tabIdRef = useRef(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36),
  );
  const mountedRef = useRef(true);
  const eventsRef = useRef({ key: '', events: [] });

  const range = useMemo(() => getEventsRange(view, currentDate), [view, currentDate]);
  const timeMin = range?.timeMin.toISOString() || '';
  const timeMax = range?.timeMax.toISOString() || '';

  const query = useMemo(
    () =>
      timeMin && timeMax
        ? {
            calendarId,
            timeMin,
            timeMax,
            singleEvents: true,
            maxResults: 2500,
            orderBy: 'startTime',
          }
        : null,
    [calendarId, timeMin, timeMax],
  );

  const cacheKey = query ? buildGoogleEventsCacheKey(query) : '';

  const queryRef = useRef(query);
  queryRef.current = query;
  const cacheKeyRef = useRef(cacheKey);
  cacheKeyRef.current = cacheKey;

  // Événements affichés : snapshot courant, sinon cache partagé (navigation instantanée).
  const events = useMemo(() => {
    if (!cacheKey) return [];
    if (snapshot.key === cacheKey) return snapshot.events;
    return getCachedGoogleEvents(query)?.events || [];
  }, [snapshot, cacheKey, query]);

  const loading = cacheKey !== '' && loadingKey === cacheKey;

  const applyEntry = useCallback((key, entry) => {
    const baseline = eventsRef.current.key === key ? eventsRef.current.events : [];
    const diff = diffEvents(baseline, entry.events);
    const changed =
      eventsRef.current.key !== key ||
      diff.added.length > 0 ||
      diff.removed.length > 0 ||
      diff.updated.length > 0;

    eventsRef.current = { key, events: entry.events };
    if (changed) setSnapshot({ key, events: entry.events });
    if (entry.timestamp) setLastSync(entry.timestamp);
  }, []);

  // ── BroadcastChannel setup ──

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;

    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;

    channel.onmessage = (e) => {
      const { type, tabId, payload } = e.data || {};

      switch (type) {
        case 'leader-heartbeat':
          if (tabId !== tabIdRef.current) {
            lastLeaderHeartbeatRef.current = Date.now();
            setIsLeader(false);
          }
          break;

        case 'events-updated':
          // Un autre onglet a rechargé les événements — relire le cache partagé
          if (
            tabId !== tabIdRef.current &&
            payload?.cacheKey === cacheKeyRef.current &&
            payload?.timestamp
          ) {
            const activeQuery = queryRef.current;
            if (!activeQuery) break;
            (async () => {
              const cached = await readGoogleEventsCache(activeQuery, { skipMemory: true });
              if (!mountedRef.current || !cached?.events) return;
              if (cacheKeyRef.current !== payload.cacheKey) return;
              applyEntry(payload.cacheKey, cached);
            })();
          }
          break;

        case 'leader-claim':
          // Another tab claims leadership — yield if our ID is lower
          if (tabId !== tabIdRef.current && tabId > tabIdRef.current) {
            setIsLeader(false);
          }
          break;
      }
    };

    // Claim leadership
    channel.postMessage({ type: 'leader-claim', tabId: tabIdRef.current });
    setIsLeader(true);

    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [applyEntry]);

  // ── Leader heartbeat ──

  useEffect(() => {
    if (!isLeader) {
      if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
      return;
    }

    const sendHeartbeat = () => {
      channelRef.current?.postMessage({
        type: 'leader-heartbeat',
        tabId: tabIdRef.current,
      });
    };

    sendHeartbeat();
    heartbeatTimerRef.current = setInterval(sendHeartbeat, LEADER_HEARTBEAT_MS);

    return () => {
      if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    };
  }, [isLeader]);

  // ── Leader takeover check ──

  useEffect(() => {
    if (isLeader) return;

    const checkLeaderAlive = setInterval(() => {
      if (Date.now() - lastLeaderHeartbeatRef.current > LEADER_TIMEOUT_MS) {
        // Leader is dead, take over
        setIsLeader(true);
        channelRef.current?.postMessage({
          type: 'leader-claim',
          tabId: tabIdRef.current,
        });
      }
    }, LEADER_HEARTBEAT_MS);

    return () => clearInterval(checkLeaderAlive);
  }, [isLeader]);

  // ── Core fetch function ──

  const loadEvents = useCallback(
    async ({ silent = false, force = false } = {}) => {
      const activeQuery = queryRef.current;
      const activeKey = cacheKeyRef.current;
      if (!isSignedIn || !activeQuery || !activeKey) return;

      if (!silent) setLoadingKey(activeKey);

      try {
        const entry = await fetchGoogleEvents(activeQuery, { force });
        if (!mountedRef.current || cacheKeyRef.current !== activeKey) return;

        applyEntry(activeKey, entry);
        setFetchError(null);

        // Prévenir les autres onglets (ils reliront le cache partagé)
        channelRef.current?.postMessage({
          type: 'events-updated',
          tabId: tabIdRef.current,
          payload: { cacheKey: activeKey, timestamp: entry.timestamp },
        });
      } catch (err) {
        if (mountedRef.current && !silent) setFetchError(err);
      } finally {
        if (mountedRef.current) {
          setLoadingKey((prev) => (prev === activeKey ? '' : prev));
        }
      }
    },
    [applyEntry, isSignedIn],
  );

  // ── Hydratation + fetch initial à chaque changement de plage ──

  useEffect(() => {
    if (!isSignedIn || !query || !cacheKey) {
      setSnapshot({ key: '', events: [] });
      return;
    }

    let cancelled = false;

    // 1. Mémoire : affichage immédiat, sans spinner.
    const memory = getCachedGoogleEvents(query);
    if (memory) applyEntry(cacheKey, memory);

    // 2. IndexedDB : couvre les reloads et les nouveaux onglets.
    (async () => {
      const persisted = memory || (await readGoogleEventsCache(query));
      if (cancelled || !persisted || cacheKeyRef.current !== cacheKey) return;
      applyEntry(cacheKey, persisted);
    })();

    // 3. Réseau : seulement si le cache n'est pas frais (géré par fetchGoogleEvents).
    const timer = setTimeout(() => {
      loadEvents({ silent: Boolean(memory) });
    }, INITIAL_FETCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isSignedIn, query, cacheKey, applyEntry, loadEvents]);

  // ── Cleanup quand déconnecté ──

  useEffect(() => {
    if (!isSignedIn) {
      setSnapshot({ key: '', events: [] });
      eventsRef.current = { key: '', events: [] };
      setLastSync(null);
      setFetchError(null);
      setLoadingKey('');
    }
  }, [isSignedIn]);

  // ── Polling périodique (leader only) ──

  useEffect(() => {
    if (!isLeader || !isSignedIn) {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }

    timerRef.current = setInterval(() => {
      loadEvents({ silent: true, force: true });
    }, SYNC_INTERVAL_MS);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isLeader, isSignedIn, loadEvents]);

  // ── Cleanup ──

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // ── Public API ──

  const fetchNow = useCallback(() => {
    loadEvents({ force: true });
  }, [loadEvents]);

  return {
    events,
    loading,
    fetchNow,
    lastSync,
    isLeader,
    fetchError,
  };
}
