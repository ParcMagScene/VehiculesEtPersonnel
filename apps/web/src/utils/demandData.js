/**
 * Chargement de données à la demande, hors arbre de props.
 *
 * `useAppData` enregistre ici son `ensureData` ; les composants qui ont besoin d'un
 * dataset lourd (clients, réservations, persons) le réclament à l'ouverture
 * (ex. ReservationModal), sans prop drilling et sans le charger au démarrage.
 */
let datasetLoader = null;

export function registerDatasetLoader(fn) {
  datasetLoader = typeof fn === 'function' ? fn : null;
}

/**
 * @param {string[]|string} names
 * @returns {Promise<void>} résolue quand les datasets demandés sont chargés (ou en échec)
 */
export function requestDatasets(names) {
  return datasetLoader ? datasetLoader(names) : Promise.resolve();
}
