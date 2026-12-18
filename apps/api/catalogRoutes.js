// ============================================================
// MODULE CATALOGUE + FLIGHT-CASES + MODÈLES CAMIONS — eM@g
// Routeur ré-exportant les sous-modules :
// - catalogEquipmentRoutes.js (catalogue d'équipements)
// - catalogFlightcasesRoutes.js (flight-cases)
// - catalogTruckModelsRoutes.js (modèles de camions)
// - catalogReservationEquipmentRoutes.js (équipement des réservations)
// ============================================================

export { setupCatalogRoutes } from './catalogEquipmentRoutes.js';
export { setupFlightcasesRoutes } from './catalogFlightcasesRoutes.js';
export { setupReservationEquipmentRoutes } from './catalogReservationEquipmentRoutes.js';
export { setupTruckModelsRoutes } from './catalogTruckModelsRoutes.js';
