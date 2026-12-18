// ═══════════════════════════════════════════════════════════════
// Module Inventaire — Routeur principal
// Extrait de inventoryRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { setupInventoryAnomalyRoutes } from './inventoryAnomalyRoutes.js';
import { setupInventoryLocationRoutes } from './inventoryLocationRoutes.js';
import { setupInventoryPriceRoutes } from './inventoryPriceRoutes.js';
import { setupInventoryStatsRoutes } from './inventoryStatsRoutes.js';
import logger from './logger.js';

export function setupInventoryRoutes(app, authenticate) {
  // ═══ Garde d'écriture ═══
  // Toutes les écritures de l'inventaire (emplacements, prix, moteur de prix,
  // anomalies, comptages, cache de stats, classification ABC) portent
  // `requireNotReadOnly` après l'authentification : un compte en lecture seule
  // est refusé (403), les autres profils sont inchangés. Les lectures et les
  // stats restent ouvertes à tout compte authentifié.

  setupInventoryLocationRoutes(app, authenticate);
  setupInventoryPriceRoutes(app, authenticate);
  setupInventoryAnomalyRoutes(app, authenticate);
  setupInventoryStatsRoutes(app, authenticate);

  logger.info('  📦 Routes Inventaire enregistrées');
}
