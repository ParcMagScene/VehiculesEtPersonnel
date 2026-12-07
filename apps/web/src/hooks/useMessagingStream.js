import { useCallback, useEffect, useRef, useState } from 'react';

import api from '../utils/api';
import { subscribeMessaging } from '../utils/messagingStream';
import {
  playNotificationVariant,
  requestNotificationPermission,
  showBrowserNotification,
} from '../utils/notificationSound';

/**
 * Messagerie temps réel — implémentation unique pour le desktop et le mobile.
 *
 * Remplace `useMessagingPolling` et `useMessagingSSE` : la connexion SSE est
 * partagée par `utils/messagingStream.js`, donc plusieurs vues (badge, écran
 * mobile, messagerie mobile) ne peuvent plus ouvrir chacune la leur.
 *
 * Préférences conservées côté desktop (`userPrefsRef`) :
 * - `soundEnabled` → joue (ou non) le son, avec `notificationSoundVariant` ;
 * - `notificationsEnabled` → toast in-app et notification navigateur.
 * Sans `userPrefsRef` (mobile), le son et la notification navigateur par
 * défaut sont actifs, comme avant.
 *
 * @param {object} options
 * @param {object|null} options.currentUser
 * @param {(message: object) => void} [options.onNewMessage]
 * @param {boolean} [options.isMessagingOpen] utilisée quand il n'y a pas de `showMessagingRef`
 * @param {{ current: object }} [options.userPrefsRef]
 * @param {{ current: boolean }} [options.showMessagingRef]
 * @param {{ info: (message: string) => void }} [options.toast]
 * @returns {{ unreadMsgCount: number }}
 */
export function useMessagingStream({
  currentUser,
  onNewMessage,
  isMessagingOpen = false,
  userPrefsRef,
  showMessagingRef,
  toast,
} = {}) {
  const [unreadMsgCount, setUnreadMsgCount] = useState(0);
  const prevUnreadRef = useRef(-1);
  const isMountedRef = useRef(true);

  const handleUnreadUpdate = useCallback(
    (payload) => {
      const newCount = Number(payload?.unread) || 0;
      const prevCount = prevUnreadRef.current;

      if (newCount > prevCount && prevCount !== -1) {
        const prefs = userPrefsRef?.current || {};
        const diff = newCount - prevCount;
        const label = `${diff} nouveau${diff > 1 ? 'x' : ''} message${diff > 1 ? 's' : ''}`;
        const panelOpen = showMessagingRef ? showMessagingRef.current : isMessagingOpen;

        // Son selon la variante choisie par l'utilisateur.
        if (prefs.soundEnabled !== false) {
          playNotificationVariant(prefs.notificationSoundVariant);
        }

        // Toast in-app, sauf si la messagerie est déjà ouverte.
        if (prefs.notificationsEnabled !== false && !panelOpen && toast) {
          toast.info(`💬 ${label}`);
        }

        // Notification navigateur : soumise à la préférence côté desktop, active
        // par défaut côté mobile (aucune préférence fournie).
        const browserEnabled = userPrefsRef ? prefs.notificationsEnabled === true : true;
        if (browserEnabled && !panelOpen) {
          showBrowserNotification(label, {
            body: 'Cliquez pour ouvrir la messagerie eM@g',
          });
        }
      }

      prevUnreadRef.current = newCount;
      if (isMountedRef.current) setUnreadMsgCount(newCount);
    },
    [isMessagingOpen, showMessagingRef, toast, userPrefsRef],
  );

  // Les gestionnaires passent par des refs : un changement de préférence ou
  // d'état du panneau ne doit pas réabonner (donc rouvrir) la connexion.
  const unreadHandlerRef = useRef(handleUnreadUpdate);
  const messageHandlerRef = useRef(onNewMessage);
  useEffect(() => {
    unreadHandlerRef.current = handleUnreadUpdate;
  }, [handleUnreadUpdate]);
  useEffect(() => {
    messageHandlerRef.current = onNewMessage;
  }, [onNewMessage]);

  // Seule l'arrivée ou la perte d'une session ouvre/ferme le flux : l'identité
  // de l'objet `currentUser` change à chaque rafraîchissement des données.
  const isAuthenticated = Boolean(currentUser);

  useEffect(() => {
    if (!isAuthenticated) return undefined;

    requestNotificationPermission();

    const unsubscribe = subscribeMessaging({
      onUnread: (payload) => unreadHandlerRef.current?.(payload),
      onNewMessage: (message) => messageHandlerRef.current?.(message),
    });

    // Compteur initial : le SSE en envoie un à l'ouverture, ce chargement sert
    // de base de comparaison pour la première hausse (et couvre un SSE lent).
    let cancelled = false;
    api
      .getUnreadCount()
      .then((data) => {
        if (!cancelled) unreadHandlerRef.current?.({ unread: Number(data?.unread) || 0 });
      })
      .catch(() => {
        /* silencieux : le flux prendra le relais */
      });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isAuthenticated]);

  useEffect(
    () => () => {
      isMountedRef.current = false;
    },
    [],
  );

  return { unreadMsgCount };
}

export default useMessagingStream;
