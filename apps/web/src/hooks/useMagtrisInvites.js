import { useEffect, useRef, useState } from 'react';

import api from '../utils/api';
import { startVisibilityInterval } from '../utils/visibilityInterval';

/** Rythme de sondage : un défi doit apparaître vite sans charger l'API. */
const POLL_MS = 20000;

/**
 * Défis Magtris pour l'utilisateur connecté.
 *
 * Sert au badge (onglet bureau, tuile mobile) et aux notifications :
 * - `onInvites` reçoit les invitations reçues qui n'étaient pas connues ;
 * - `onStarted` reçoit les duels acceptés par l'adversaire.
 *
 * Le premier chargement ne notifie rien : il donne seulement la liste de
 * départ, sinon chaque ouverture de page rejouerait une alerte.
 *
 * @param {object} options
 * @param {object|null} options.currentUser
 * @param {boolean} [options.enabled] faux si le jeu n'est pas ouvert à cet utilisateur
 * @param {(invites: object[]) => void} [options.onInvites]
 * @param {(matches: object[]) => void} [options.onStarted]
 * @returns {{ inviteCount: number }}
 */
export function useMagtrisInvites({ currentUser, enabled = true, onInvites, onStarted } = {}) {
  const [inviteCount, setInviteCount] = useState(0);
  const knownIdsRef = useRef(null);
  const knownStartedRef = useRef(null);
  const inviteHandlerRef = useRef(onInvites);
  const startedHandlerRef = useRef(onStarted);

  useEffect(() => {
    inviteHandlerRef.current = onInvites;
  }, [onInvites]);

  useEffect(() => {
    startedHandlerRef.current = onStarted;
  }, [onStarted]);

  const userId = currentUser?.id || null;
  const active = Boolean(userId) && enabled;

  useEffect(() => {
    if (!active) {
      knownIdsRef.current = null;
      knownStartedRef.current = null;
      setInviteCount(0);
      return undefined;
    }

    let cancelled = false;

    const load = async () => {
      try {
        const data = await api.request('/magtris/inbox');
        if (cancelled) return;

        const invites = Array.isArray(data?.invites) ? data.invites : [];
        setInviteCount(Number(data?.count) || invites.length);

        const ids = new Set(invites.map((invite) => invite.id));
        const known = knownIdsRef.current;
        const freshInvites = known ? invites.filter((invite) => !known.has(invite.id)) : [];
        knownIdsRef.current = ids;
        if (freshInvites.length) inviteHandlerRef.current?.(freshInvites);

        const started = Array.isArray(data?.started) ? data.started : [];
        const startedIds = new Set(started.map((match) => match.id));
        const knownStarted = knownStartedRef.current;
        const freshStarted = knownStarted
          ? started.filter((match) => !knownStarted.has(match.id))
          : [];
        knownStartedRef.current = startedIds;
        if (freshStarted.length) startedHandlerRef.current?.(freshStarted);
      } catch {
        /* silencieux : le tour suivant réessaie */
      }
    };

    load();
    const stop = startVisibilityInterval(load, POLL_MS, { refreshOnFocus: true });
    return () => {
      cancelled = true;
      stop();
    };
  }, [active, userId]);

  return { inviteCount };
}

export default useMagtrisInvites;
