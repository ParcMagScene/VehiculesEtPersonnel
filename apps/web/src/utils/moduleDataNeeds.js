/**
 * Datasets « lourds » chargés à la demande, module par module.
 *
 * Au démarrage, useAppData ne charge plus que le socle (véhicules, lieux, garages,
 * maintenances, config Google, utilisateurs). Les jeux de données ci-dessous
 * représentaient ~2,6 Mo de JSON et une soixantaine de requêtes avant le premier écran :
 *  - clients : ~1,6 Mo (`/api/annuaire/clients`), persons : ~680 Ko, réservations : ~339 Ko
 *
 * Chaque module déclare ce dont il a réellement besoin ; App.jsx appelle
 * `data.ensureData(...)` au changement de module (chargement idempotent, dédupliqué).
 */
export const MODULE_DATA_NEEDS = {
  // Calendrier / planning véhicules : réservations pour la grille, personnes pour les affectations.
  vehicles: ['reservations', 'persons'],
  // Module Planning : affectations (persons) + réservations liées aux tâches.
  planning: ['reservations', 'persons'],
  // Affaires : réservations pour la colonne véhicules.
  affaires: ['reservations'],
  // Commandes : sélecteur client (chargé à l'ouverture du module, pas au boot).
  orders: ['clients'],
};

/** Datasets nécessaires aux panneaux/modales globaux (gestion, réservation, maintenance). */
export const OVERLAY_DATA_NEEDS = ['reservations', 'clients'];

/**
 * @param {string} moduleName
 * @returns {string[]} noms des datasets à garantir pour ce module
 */
export function dataNeedsForModule(moduleName) {
  return MODULE_DATA_NEEDS[moduleName] || [];
}
