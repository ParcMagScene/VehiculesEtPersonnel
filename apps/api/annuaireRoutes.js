// ═══════════════════════════════════════════════════════════════
// Module Annuaire — Point d'entrée : ré-exporte tous les sous-modules
// (clients, fournisseurs, prestataires, contacts, lookups, recherche,
// recherche globale, import CSV/stats, matching).
// ═══════════════════════════════════════════════════════════════

export { setupAnnuaireClientsRoutes } from './annuaireClientsRoutes.js';
export { setupAnnuaireContactsRoutes } from './annuaireContactsRoutes.js';
export { setupAnnuaireGlobalSearchRoutes } from './annuaireGlobalSearchRoutes.js';
export { setupAnnuaireImportRoutes } from './annuaireImportRoutes.js';
export { setupAnnuaireLookupsRoutes } from './annuaireLookupsRoutes.js';
export { setupAnnuaireMatchingRoutes } from './annuaireMatchingRoutes.js';
export { setupAnnuairePrestatairesRoutes } from './annuairePrestatairesRoutes.js';
export { setupAnnuaireSearchRoutes } from './annuaireSearchRoutes.js';
export { setupAnnuaireSuppliersRoutes } from './annuaireSuppliersRoutes.js';
