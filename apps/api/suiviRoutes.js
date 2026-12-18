// ═══════════════════════════════════════════════════════════════
// MODULE SUIVI DU PERSONNEL — Routes API Express
// Fiches quotidiennes + synthèses + export PDF
// Montage des sous-modules.
// ═══════════════════════════════════════════════════════════════

import { setupSuiviFicheRoutes } from './suiviFicheRoutes.js';
import { setupSuiviIncidentRoutes } from './suiviIncidentsRoutes.js';
import { setupSuiviRecurringRoutes } from './suiviRecurringRoutes.js';
import { setupSuiviSyntheseRoutes } from './suiviSyntheseRoutes.js';

export function setupSuiviRoutes(app, authenticateToken, requireAdmin) {
  // ═══ Garde d'écriture ═══
  // Les écritures Suivi (récurrences, fiches, entrées, reports, tickets
  // d'incidents) portent `requireNotReadOnly` après `authenticateToken` : un
  // compte en lecture seule est refusé (403), les contrôles de propriété par
  // personne (canManagePerson) restent inchangés pour les autres profils.
  //
  // Restent ouvertes, volontairement :
  //   - `POST /api/suivi/batch/pdf` et `POST /api/suivi/batch/print` : exports
  //     PDF de fiches (aucune écriture en base) ;
  //   - `POST /api/suivi/personal-auth` : échange de PIN pour ouvrir une fiche
  //     de suivi, ce n'est pas une écriture métier.

  // ─────────────────────────────────────────────────
  // Routes statiques AVANT les routes avec paramètres
  // ─────────────────────────────────────────────────
  setupSuiviRecurringRoutes(app, authenticateToken);
  setupSuiviIncidentRoutes(app, authenticateToken);
  setupSuiviSyntheseRoutes(app, authenticateToken);

  // ─────────────────────────────────────────────────
  // Routes avec paramètres dynamiques (après les statiques)
  // ─────────────────────────────────────────────────
  setupSuiviFicheRoutes(app, authenticateToken, requireAdmin);
}
