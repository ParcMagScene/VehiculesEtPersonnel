/**
 * Intervalle qui ne s'exécute pas quand l'onglet est masqué, et qui rattrape
 * immédiatement au retour sur l'onglet.
 *
 * Les pollings (alertes, badges, messagerie, index des pièces jointes…)
 * continuaient à interroger l'API toutes les 10 à 60 s même onglet en
 * arrière-plan : réseau et thread principal réveillés pour rien. À l'inverse,
 * en repassant par le tick normal, l'utilisateur pouvait attendre jusqu'à un
 * intervalle complet avant de voir un compteur à jour : au retour de l'onglet,
 * le rappel part tout de suite.
 *
 * `refreshOnFocus` couvre le changement d'application (alt-tab, cmd-tab) : la
 * fenêtre reprend le focus sans que l'onglet soit masqué, donc sans
 * `visibilitychange`. Un retour d'onglet, lui, émet les deux événements, que
 * `coalesceMs` fusionne pour qu'un seul rafraîchissement parte.
 *
 * Le retour est une fonction d'arrêt (elle coupe le timer et les écouteurs), à
 * appeler dans le nettoyage de l'effet.
 *
 * @param {() => void} callback
 * @param {number} delayMs
 * @param {{ refreshOnFocus?: boolean, coalesceMs?: number }} [options]
 * @returns {() => void} arrêt de l'intervalle et des écouteurs
 */
const DEFAULT_COALESCE_MS = 2000;

export function startVisibilityInterval(
  callback,
  delayMs,
  { refreshOnFocus = false, coalesceMs = DEFAULT_COALESCE_MS } = {},
) {
  let masked = document.visibilityState !== 'visible';
  // L'appelant vient en général de charger les données au montage : le focus
  // que le navigateur émet à l'ouverture est donc absorbé.
  let lastRunAt = Date.now();

  // Toutes les sources (tick, retour d'onglet, focus) passent par ici : deux
  // déclencheurs rapprochés ne produisent qu'un seul rafraîchissement.
  const refresh = () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastRunAt < coalesceMs) return;
    lastRunAt = now;
    callback();
  };

  const timerId = setInterval(refresh, delayMs);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      masked = true;
      return;
    }
    // Retour sur l'onglet après une période masquée : rafraîchissement immédiat.
    if (!masked) return;
    masked = false;
    refresh();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);

  const onFocus = () => {
    if (masked) return;
    refresh();
  };

  if (refreshOnFocus) window.addEventListener('focus', onFocus);

  return () => {
    clearInterval(timerId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (refreshOnFocus) window.removeEventListener('focus', onFocus);
  };
}

export default startVisibilityInterval;
