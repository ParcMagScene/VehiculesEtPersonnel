// ═══════════════════════════════════════════════════════════════
// Module Personnel — Point d'entrée : ré-exporte tous les sous-modules
// (personnes, compétences/postes, disponibilités, missions,
// affectations/planning).
// ═══════════════════════════════════════════════════════════════

export { setupAssignmentsRoutes } from './personnelAssignmentsRoutes.js';
export { setupAvailabilitiesRoutes } from './personnelAvailabilitiesRoutes.js';
export { setupMissionsRoutes } from './personnelMissionsRoutes.js';
export { setupPersonsRoutes } from './personnelPersonsRoutes.js';
export { setupSkillsRoutes } from './personnelSkillsRoutes.js';
