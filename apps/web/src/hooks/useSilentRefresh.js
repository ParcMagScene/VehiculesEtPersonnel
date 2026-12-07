import { useEffect, useRef } from 'react';

import api from '../utils/api';
import { startVisibilityInterval } from '../utils/visibilityInterval';

// Intervalle de rafraîchissement : toutes les 4 heures
const REFRESH_INTERVAL = 4 * 60 * 60 * 1000;
// Au retour sur l'onglet, on ne renouvelle que si le dernier refresh date d'au
// moins 30 min (en deçà, le token est encore largement valide).
const MIN_RETURN_INTERVAL = 30 * 60 * 1000;

/**
 * Hook de renouvellement silencieux du token JWT.
 * - Déclenche un refresh périodique (toutes les 4h, jamais onglet masqué)
 * - Déclenche un refresh au retour de veille/tab inactive (> 30 min)
 * - Déclenche un refresh au retour réseau (navigator.onLine)
 * - Met à jour les infos utilisateur côté client
 * - Ne provoque aucun redirect, popup, ni effet visible
 * - Utilise _tryRefreshToken (fetch direct) pour éviter le pipeline 401/403 de request()
 *
 * @param {boolean} isAuthenticated - Est-ce que l'utilisateur est connecté
 * @param {function} updateUser - Callback pour mettre à jour le user dans le contexte
 */
export function useSilentRefresh(isAuthenticated, updateUser) {
  const lastRefreshRef = useRef(Date.now());

  useEffect(() => {
    if (!isAuthenticated) return undefined;

    async function doRefresh() {
      try {
        // Utilise _tryRefreshToken (fetch direct, pas api.request)
        // pour ne JAMAIS déclencher clearAuth/reload depuis le refresh silencieux
        const refreshed = await api._tryRefreshToken();
        if (refreshed) {
          const user = api.getCurrentUser();
          if (user) {
            updateUser(user);
            lastRefreshRef.current = Date.now();
          }
        }
      } catch {
        // Silencieux — si le refresh échoue (session expirée, réseau…),
        // la prochaine requête API déclenchera le mécanisme standard (401 → refresh → retry → reload)
      }
    }

    // Timer périodique + rattrapage au retour d'onglet, tous deux passés par le
    // helper : aucun refresh pendant que l'onglet est masqué, et un retour
    // n'en déclenche un que si le dernier date de plus de 30 min (le `coalesceMs`
    // du helper compare justement l'écart avec le dernier passage).
    const stopInterval = startVisibilityInterval(doRefresh, REFRESH_INTERVAL, {
      coalesceMs: MIN_RETURN_INTERVAL,
    });

    // Refresh au retour réseau
    function handleOnline() {
      const elapsed = Date.now() - lastRefreshRef.current;
      if (elapsed > 5 * 60 * 1000) {
        doRefresh();
      }
    }

    window.addEventListener('online', handleOnline);

    return () => {
      stopInterval();
      window.removeEventListener('online', handleOnline);
    };
  }, [isAuthenticated, updateUser]);
}
