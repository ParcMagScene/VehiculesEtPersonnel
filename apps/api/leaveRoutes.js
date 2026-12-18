// ═══════════════════════════════════════════════════════════════
// MODULE GESTION DES CONGÉS — Routes API Express
// Conforme Code du travail, IDCC 3252
// Montage des sous-modules.
// ═══════════════════════════════════════════════════════════════

import { setupLeaveBalanceRoutes } from './leaveBalanceRoutes.js';
import { setupLeaveCatalogRoutes } from './leaveCatalogRoutes.js';
import { setupLeaveRequestRoutes } from './leaveRequestRoutes.js';
import { EXCEPTIONAL_LEAVE_DURATIONS, LEAVE_TYPES } from './leaveRouteHelpers.js';
import { setupLeaveWorkflowRoutes } from './leaveWorkflowRoutes.js';

export function setupLeaveRoutes(app, authenticateToken, requireAdmin) {
  // ═══ Garde d'écriture ═══
  // Les écritures congés (demande, décision, signature, annulation,
  // justification) portent `requireNotReadOnly` après `authenticateToken` : un
  // compte en lecture seule est refusé (403). Les contrôles de propriété et le
  // rôle restent inchangés pour les autres profils ; les jours fériés et les
  // soldes restent réservés aux administrateurs (`requireAdmin`).
  //
  // Reste ouverte, volontairement : `POST /api/leaves/calculate`, un calcul de
  // période de congé qui n'écrit rien en base.
  // ──────────────────────────────────────
  // CONSTANTES, TYPES ET CALCULS
  // ──────────────────────────────────────
  setupLeaveCatalogRoutes(app, authenticateToken, requireAdmin);

  // ──────────────────────────────────────
  // CRÉATION ET CONSULTATION DES DEMANDES
  // ──────────────────────────────────────
  setupLeaveRequestRoutes(app, authenticateToken, requireAdmin);

  // ──────────────────────────────────────
  // DÉCISION, SIGNATURE, ANNULATION, JUSTIFICATIF
  // ──────────────────────────────────────
  setupLeaveWorkflowRoutes(app, authenticateToken);

  // ──────────────────────────────────────
  // SOLDES, PDF, STATISTIQUES, CONFLITS, HISTORIQUE
  // ──────────────────────────────────────
  setupLeaveBalanceRoutes(app, authenticateToken, requireAdmin);
}

export { EXCEPTIONAL_LEAVE_DURATIONS, LEAVE_TYPES };
