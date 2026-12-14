import { useEffect, useRef, useState } from 'react';

import api from '../utils/api';
import { startVisibilityInterval } from '../utils/visibilityInterval';

/** Rythme de sondage : un défi doit apparaître vite sans charger l'API. */
const POLL_MS = 20000;

/**
 * Défis Magtris en attente pour l'utilisateur connecté.
 *
 * Sert au badge (onglet bureau, tuile mobile) et à la notification : dès
 * qu'une nouvelle invitation arrive, `onInvites` reçoit les invitations
 * inconnues. Le premier chargement ne notifie rien : il donne seulement la
 * liste de départ, sinon chaque ouverture de page rejouerait une alerte.
 *
 * @param {object} options
 * @param {object|null} options.currentUser
 * @param {boolean} [options.enabled] faux si le jeu n'est pas ouvert à cet utilisateur
 * @param {(invites: object[]) => void} [options.onInvites]
 * @returns {{ inviteCount: number }}
 */
export function useMagtrisInvites({ currentUser, enabled = true, onInvites } = {}) {
  const [inviteCount, setInviteCount] = useState(0);
  const knownIdsRef = useRef(null);
  const handlerRef = useRef(onInvites);

  useEffect(() => {
    handlerRef.current = onInvites;
  }, [onInvites]);

  const userId = currentUser?.id || null;
  const active = Boolean(userId) && enabled;

  useEffect(() => {
    if (!active) {
      knownIdsRef.current = null;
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
        const fresh = known ? invites.filter((invite) => !known.has(invite.id)) : [];
        knownIdsRef.current = ids;
        if (fresh.length) handlerRef.current?.(fresh);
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
