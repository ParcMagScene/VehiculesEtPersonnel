/**
 * Flux SSE de messagerie — une seule connexion pour toute l'application.
 *
 * L'application ouvrait jusqu'à trois `EventSource` sur `/api/messaging/sse` :
 * `useMessagingPolling` (desktop), `useMessagingSSE` (mobile) et
 * `MobileMessaging` pour elle-même. Ce module centralise la connexion :
 *
 * - les abonnés (`subscribeMessaging`) partagent le même flux ;
 * - la connexion s'ouvre au premier abonné et se ferme au dernier ;
 * - reconnexion avec backoff (2 s × tentative, plafonné à 30 s), puis repli sur
 *   un polling de secours (`startVisibilityInterval`, 10 s) et nouvelle
 *   tentative SSE après 2 min ;
 * - les événements `unread_update` et `new_message` du serveur sont rediffusés
 *   aux abonnés, et l'état de la connexion (`open` / `closed`) est signalé pour
 *   que les vues qui ont leur propre repli (messagerie mobile) le sachent.
 *
 * Les abonnés reçoivent les charges utiles telles que le serveur les envoie :
 * `{ unread, conversation_id?, conversation_unread? }` pour les compteurs, et
 * l'objet message pour `new_message`.
 */

import api from './api';
import { startVisibilityInterval } from './visibilityInterval';

const POLL_INTERVAL_MS = 10000;
const MAX_SSE_RETRIES = 8;
const SSE_RETRY_FROM_POLLING_MS = 120000;
// Délai au-delà duquel une connexion encore fermée est considérée comme muette.
const STREAM_OPEN_TIMEOUT_MS = 5000;

const unreadListeners = new Set();
const messageListeners = new Set();
const statusListeners = new Set();

let source = null;
let streamStarted = false;
let streamOpen = false;
let subscriberCount = 0;
let retries = 0;
let reconnectTimer = null;
let pollingRetryTimer = null;
let openTimeoutTimer = null;
let stopFallbackPolling = null;

function emitUnread(payload) {
  for (const listener of unreadListeners) {
    try {
      listener(payload);
    } catch {
      /* un abonné ne doit pas casser les autres */
    }
  }
}

function emitMessage(payload) {
  for (const listener of messageListeners) {
    try {
      listener(payload);
    } catch {
      /* idem */
    }
  }
}

function emitStatus(status) {
  streamOpen = status === 'open';
  for (const listener of statusListeners) {
    try {
      listener(status);
    } catch {
      /* idem */
    }
  }
}

function parseEvent(event) {
  try {
    return JSON.parse(event.data);
  } catch {
    return null;
  }
}

function clearOpenTimeout() {
  if (openTimeoutTimer) {
    clearTimeout(openTimeoutTimer);
    openTimeoutTimer = null;
  }
}

function closeSource() {
  clearOpenTimeout();
  if (source) {
    source.close();
    source = null;
  }
  streamOpen = false;
}

function stopFallback() {
  if (stopFallbackPolling) {
    stopFallbackPolling();
    stopFallbackPolling = null;
  }
}

async function pollUnreadOnce() {
  try {
    const data = await api.getUnreadCount();
    emitUnread({ unread: Number(data?.unread) || 0 });
  } catch {
    /* réseau indisponible : prochain tick */
  }
}

function startFallback() {
  if (stopFallbackPolling) return;
  pollUnreadOnce();
  stopFallbackPolling = startVisibilityInterval(pollUnreadOnce, POLL_INTERVAL_MS);
}

function connect() {
  if (!streamStarted) return;
  closeSource();

  // La base de la page : sans elle, l'écran DEV écouterait le flux de la PROD.
  const es = new EventSource(`${import.meta.env.BASE_URL}api/messaging/sse`, {
    withCredentials: true,
  });
  source = es;

  es.addEventListener('unread_update', (event) => {
    const payload = parseEvent(event);
    if (payload) emitUnread(payload);
  });

  es.addEventListener('new_message', (event) => {
    const payload = parseEvent(event);
    if (payload) emitMessage(payload);
  });

  es.onopen = () => {
    retries = 0;
    clearOpenTimeout();
    stopFallback();
    emitStatus('open');
  };

  // Un flux bufferisé (compression, proxy) n'ouvre jamais la connexion et
  // n'émet aucune erreur : sans ce garde-fou, les notifications resteraient
  // muettes. On bascule alors sur le polling, sans abandonner la connexion.
  clearOpenTimeout();
  openTimeoutTimer = setTimeout(() => {
    openTimeoutTimer = null;
    if (!streamStarted || source !== es || streamOpen) return;
    startFallback();
  }, STREAM_OPEN_TIMEOUT_MS);

  es.onerror = () => {
    clearOpenTimeout();
    es.close();
    if (source === es) source = null;
    emitStatus('closed');
    if (!streamStarted) return;

    retries += 1;
    if (retries <= MAX_SSE_RETRIES) {
      // Backoff : 2 s × tentative, plafonné à 30 s.
      reconnectTimer = setTimeout(connect, Math.min(retries * 2000, 30000));
      return;
    }

    // SSE durablement en échec : polling de secours, nouvelle tentative après 2 min.
    startFallback();
    pollingRetryTimer = setTimeout(() => {
      retries = 0;
      stopFallback();
      connect();
    }, SSE_RETRY_FROM_POLLING_MS);
  };
}

export function closeMessagingStream() {
  streamStarted = false;
  clearOpenTimeout();
  closeSource();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pollingRetryTimer) {
    clearTimeout(pollingRetryTimer);
    pollingRetryTimer = null;
  }
  stopFallback();
  if (subscriberCount === 0) emitStatus('closed');
}

/**
 * Abonne un composant au flux de messagerie partagé.
 *
 * @param {{ onUnread?: (payload: object) => void, onNewMessage?: (message: object) => void, onStatus?: (status: 'open' | 'closed') => void }} handlers
 * @returns {() => void} désabonnement
 */
export function subscribeMessaging({ onUnread, onNewMessage, onStatus } = {}) {
  if (onUnread) unreadListeners.add(onUnread);
  if (onNewMessage) messageListeners.add(onNewMessage);
  if (onStatus) {
    statusListeners.add(onStatus);
    onStatus(streamOpen ? 'open' : 'closed');
  }

  subscriberCount += 1;
  if (!streamStarted) {
    streamStarted = true;
    connect();
  }

  return () => {
    if (onUnread) unreadListeners.delete(onUnread);
    if (onNewMessage) messageListeners.delete(onNewMessage);
    if (onStatus) statusListeners.delete(onStatus);
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0) closeMessagingStream();
  };
}

/** État courant du flux (utile aux vues qui ont leur propre repli). */
export function isMessagingStreamOpen() {
  return streamOpen;
}
