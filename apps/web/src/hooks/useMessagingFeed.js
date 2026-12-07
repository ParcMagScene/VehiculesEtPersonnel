import { useCallback, useEffect, useRef, useState } from 'react';

import { subscribeMessaging } from '../utils/messagingStream';

// Fusion des rafraîchissements déclenchés par le flux (new_message + unread_update).
const CONVERSATIONS_REFRESH_MIN_MS = 1200;
// Accusé de lecture différé : une seule écriture par ouverture de conversation.
const READ_RECEIPT_DEBOUNCE_MS = 800;
// Fenêtre de corrélation entre new_message et l'unread_update qui le suit.
const NEW_MESSAGE_CORRELATION_MS = 1500;
// Repli quand le flux partagé n'est pas (ou plus) ouvert.
export const FALLBACK_POLL_MS = 30000;

/**
 * Branche une liste de conversations sur le flux de messagerie partagé.
 *
 * Logique commune au panneau desktop et à l'écran mobile :
 * - abonnement au flux tant que `enabled` (pas de `EventSource` propre) ;
 * - `new_message` → message ajouté à la conversation ouverte, compteurs mis à
 *   jour de façon ciblée, liste rafraîchie seulement si la conversation est
 *   inconnue ;
 * - `unread_update` → compteur exact par conversation ;
 * - accusé de lecture différé, pour ne pas écrire en base à chaque message ;
 * - repli polling (`fallbackPollMs`, 30 s par défaut) uniquement quand le flux
 *   n'est pas ouvert.
 *
 * @param {object} options
 * @param {boolean} [options.enabled] abonnement actif (ex. panneau ouvert)
 * @param {object[]} options.conversations liste courante
 * @param {object|null} options.activeConversation conversation affichée
 * @param {() => any} options.loadConversations rechargement de la liste
 * @param {(convId: number, opts?: { markAsRead?: boolean }) => any} options.loadMessages
 * @param {(convId: number) => any} options.markConversationRead accusé de lecture
 * @param {Function} options.setConversations setter d'état de la liste
 * @param {Function} options.setMessages setter d'état des messages
 * @param {number} [options.fallbackPollMs] délai du repli polling
 * @returns {{ sseReady: boolean }} état de la connexion partagée
 */
export function useMessagingFeed({
  enabled = true,
  conversations,
  activeConversation,
  loadConversations,
  loadMessages,
  markConversationRead,
  setConversations,
  setMessages,
  fallbackPollMs = FALLBACK_POLL_MS,
}) {
  const [sseReady, setSseReady] = useState(false);
  const activeConversationRef = useRef(null);
  const conversationsRef = useRef([]);
  const convRefreshTimerRef = useRef(null);
  const lastConvRefreshRef = useRef(0);
  const readReceiptTimerRef = useRef(null);
  const pendingReadConvRef = useRef(null);
  const lastNewMessageEventRef = useRef(0);

  useEffect(() => {
    activeConversationRef.current = activeConversation;
  }, [activeConversation]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const updateConversationIfChanged = useCallback(
    (conversationId, mutate) => {
      setConversations((prev) => {
        const idx = prev.findIndex((c) => Number(c.id) === Number(conversationId));
        if (idx === -1) return prev;

        const current = prev[idx];
        const next = mutate(current);
        if (!next || next === current) return prev;

        const unchanged =
          next.unread_count === current.unread_count &&
          next.last_message === current.last_message &&
          next.last_message_at === current.last_message_at &&
          next.last_message_sender === current.last_message_sender;
        if (unchanged) return prev;

        const rest = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
        return [next, ...rest];
      });
    },
    [setConversations],
  );

  const scheduleConversationsRefresh = useCallback(
    (force = false) => {
      const now = Date.now();
      const elapsed = now - lastConvRefreshRef.current;
      const runRefresh = () => {
        lastConvRefreshRef.current = Date.now();
        loadConversations();
      };

      if (force || elapsed >= CONVERSATIONS_REFRESH_MIN_MS) {
        if (convRefreshTimerRef.current) {
          clearTimeout(convRefreshTimerRef.current);
          convRefreshTimerRef.current = null;
        }
        runRefresh();
        return;
      }

      if (!convRefreshTimerRef.current) {
        convRefreshTimerRef.current = setTimeout(() => {
          convRefreshTimerRef.current = null;
          runRefresh();
        }, CONVERSATIONS_REFRESH_MIN_MS - elapsed);
      }
    },
    [loadConversations],
  );

  // Un flux de messages ne doit pas écrire un accusé de lecture par message.
  const scheduleMarkConversationRead = useCallback(
    (convId) => {
      if (!convId) return;
      pendingReadConvRef.current = convId;
      if (readReceiptTimerRef.current) return;

      readReceiptTimerRef.current = setTimeout(() => {
        const targetConvId = pendingReadConvRef.current;
        pendingReadConvRef.current = null;
        readReceiptTimerRef.current = null;
        if (!targetConvId) return;
        markConversationRead(targetConvId);
      }, READ_RECEIPT_DEBOUNCE_MS);
    },
    [markConversationRead],
  );

  const clearScheduled = useCallback(() => {
    if (convRefreshTimerRef.current) {
      clearTimeout(convRefreshTimerRef.current);
      convRefreshTimerRef.current = null;
    }
    if (readReceiptTimerRef.current) {
      clearTimeout(readReceiptTimerRef.current);
      readReceiptTimerRef.current = null;
    }
    pendingReadConvRef.current = null;
  }, []);

  // Flux SSE partagé : on s'abonne au lieu de scruter périodiquement.
  useEffect(() => {
    if (!enabled) {
      setSseReady(false);
      return undefined;
    }

    const unsubscribe = subscribeMessaging({
      onStatus: (status) => setSseReady(status === 'open'),
      onNewMessage: (data) => {
        const currentConv = activeConversationRef.current;
        const targetConvId = Number(data?.conversation_id);
        lastNewMessageEventRef.current = Date.now();

        if (!Number.isFinite(targetConvId)) {
          scheduleConversationsRefresh();
          return;
        }

        const known = conversationsRef.current.some((c) => Number(c.id) === targetConvId);
        const isActive = Boolean(currentConv) && Number(currentConv.id) === targetConvId;

        if (!known) {
          scheduleConversationsRefresh();
        } else {
          updateConversationIfChanged(targetConvId, (current) => ({
            ...current,
            last_message: data.content,
            last_message_at: data.created_at,
            last_message_sender: data.sender_name,
            unread_count: isActive ? 0 : current.unread_count || 0,
          }));
        }

        if (!isActive) return;

        if (data?.id) {
          setMessages((prev) => {
            if (prev.some((m) => Number(m.id) === Number(data.id))) return prev;
            return [
              ...prev,
              {
                id: data.id,
                conversation_id: data.conversation_id,
                sender_id: data.sender_id,
                sender_name: data.sender_name,
                content: data.content,
                type: data.type || 'text',
                created_at: data.created_at,
                attachments: Array.isArray(data.attachments) ? data.attachments : [],
              },
            ];
          });
        } else {
          loadMessages(currentConv.id, { markAsRead: false });
        }
        scheduleMarkConversationRead(currentConv.id);
      },
      onUnread: (parsed) => {
        if (parsed && Number.isFinite(Number(parsed.conversation_id))) {
          const targetConvId = Number(parsed.conversation_id);
          const nextUnread = Number.isFinite(Number(parsed.conversation_unread))
            ? Number(parsed.conversation_unread)
            : 0;
          updateConversationIfChanged(targetConvId, (current) => ({
            ...current,
            unread_count: nextUnread,
          }));
          return;
        }

        // L'API envoie unread_update juste après new_message : on évite un
        // second rafraîchissement de la liste pour un même événement.
        if (Date.now() - lastNewMessageEventRef.current < NEW_MESSAGE_CORRELATION_MS) return;
        scheduleConversationsRefresh();
      },
    });

    return () => {
      unsubscribe();
      setSseReady(false);
      clearScheduled();
    };
  }, [
    enabled,
    clearScheduled,
    loadMessages,
    scheduleConversationsRefresh,
    scheduleMarkConversationRead,
    updateConversationIfChanged,
    setMessages,
  ]);

  // Repli polling : seulement si le flux n'est pas (ou plus) ouvert.
  useEffect(() => {
    if (!enabled || sseReady) return undefined;

    const runPoll = () => {
      scheduleConversationsRefresh(true);
      const current = activeConversationRef.current;
      if (!current) return;
      const pending = loadMessages(current.id, { markAsRead: false });
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    };

    const timerId = setInterval(runPoll, fallbackPollMs);

    return () => clearInterval(timerId);
  }, [enabled, sseReady, loadMessages, scheduleConversationsRefresh, fallbackPollMs]);

  return { sseReady };
}
