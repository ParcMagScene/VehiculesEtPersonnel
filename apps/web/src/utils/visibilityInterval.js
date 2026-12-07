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
 * Le retour est une fonction d'arrêt (elle coupe le timer et l'écouteur), à
 * appeler dans le nettoyage de l'effet.
 *
 * @param {() => void} callback
 * @param {number} delayMs
 * @returns {() => void} arrêt de l'intervalle et de l'écouteur
 */
export function startVisibilityInterval(callback, delayMs) {
  let masked = document.visibilityState !== 'visible';

  const timerId = setInterval(() => {
    if (document.visibilityState === 'visible') callback();
  }, delayMs);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      masked = true;
      return;
    }
    // Retour sur l'onglet après une période masquée : rafraîchissement immédiat.
    if (masked) {
      masked = false;
      callback();
    }
  };

  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    clearInterval(timerId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

export default startVisibilityInterval;
