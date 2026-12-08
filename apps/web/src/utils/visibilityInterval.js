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
 * `coalesceMs` fusionne pour qu'un seul rafraîchissement parte. Le tick
 * périodique, lui, garde sa cadence exacte.
 *
 * Tous les intervalles créés ici passent par le scheduler partagé
 * (`utils/pollScheduler.js`) : un seul minuteur et un seul écouteur pour
 * l'ensemble des pollings, et les rappels dus au même instant partent groupés.
 *
 * Le retour est une fonction d'arrêt (elle coupe la tâche et, si c'était la
 * dernière, le minuteur et les écouteurs), à appeler dans le nettoyage de
 * l'effet.
 *
 * @param {() => void} callback
 * @param {number} delayMs
 * @param {{ refreshOnFocus?: boolean, coalesceMs?: number }} [options]
 * @returns {() => void} arrêt de l'intervalle et des écouteurs
 */
import { registerPoll } from './pollScheduler';

const DEFAULT_COALESCE_MS = 2000;

export function startVisibilityInterval(
  callback,
  delayMs,
  { refreshOnFocus = false, coalesceMs = DEFAULT_COALESCE_MS } = {},
) {
  return registerPoll({ callback, delayMs, refreshOnFocus, coalesceMs });
}

export default startVisibilityInterval;
