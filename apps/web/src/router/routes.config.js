/**
 * Sprint B — Table unique des modules / sous-vues / surfaces.
 *
 * Source de vérité pour :
 *   - le menu desktop (Header)
 *   - la validation des paramètres URL (?module=, ?tab=, ?view=)
 *   - les préférences utilisateur (UserPreferencesModal)
 *
 * Toute nouvelle entrée DOIT être ajoutée ici plutôt qu'en dur dans un composant.
 */

import {
  Boxes,
  Briefcase,
  Building2,
  Gamepad2,
  Package,
  Radio,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Truck,
  Video,
} from 'lucide-react';

/**
 * Modules desktop affichés dans le Header (`module-tabs`).
 * L'ordre par défaut est celui de ce tableau ; l'utilisateur peut le réordonner
 * via UserPreferencesModal (stocké dans `tabPrefs.tabOrder`).
 *
 * Ne PAS ajouter de modules mobile-only ici (suivi, tasks, leaves, personnel, etc.)
 */
export const DESKTOP_MODULES = [
  { id: 'vehicles', label: 'Véhicules', icon: Truck },
  { id: 'planning', label: 'Planning', icon: Radio },
  { id: 'equipment', label: 'Équipements', icon: Package },
  { id: 'affaires', label: 'Affaires', icon: Briefcase },
  { id: 'orders', label: 'Commandes', icon: ShoppingCart },
  { id: 'stock', label: 'Stocks', icon: Boxes },
  { id: 'annuaire', label: 'Annuaire', icon: Building2 },
  { id: 'video', label: 'Vidéo', icon: Video, adminOnly: true },
  { id: 'controles', label: 'Contrôles', icon: ShieldCheck },
  {
    id: 'magtris',
    label: 'TetriMag',
    icon: Gamepad2,
    adminOnly: true,
    publicFlag: 'magtrisPublic',
  },
];

/**
 * Liens externes du menu desktop, affichés après les onglets modules.
 * Hors préférences : ils ne se réordonnent pas et ne se masquent pas.
 */
export const DESKTOP_EXTERNAL_LINKS = [
  {
    id: 'magtools',
    label: 'Magtools',
    icon: Sparkles,
    href: 'https://srv-locmat.local/magtools/',
  },
];

/**
 * Modules accessibles via URL `?module=xxx` (incluent ceux atteignables uniquement
 * par lien direct, p.ex. `sonos` qui s'ouvre en fenêtre détachée).
 */
export const ALLOWED_MODULES = new Set([...DESKTOP_MODULES.map((m) => m.id), 'sonos']);

/**
 * Un module `adminOnly` n'est proposé et rendu que pour un administrateur.
 * L'API reste la garde finale ; ceci évite seulement d'exposer un onglet
 * dont les routes répondent 403.
 */
export function isModuleAllowed(module, user) {
  if (!module?.adminOnly) return true;
  if (user?.isAdmin) return true;
  // Un module admin-only peut etre ouvert a tous depuis les parametres
  // (Magtris : options.publicAccess).
  return Boolean(module.publicFlag && user?.[module.publicFlag]);
}

/**
 * Réordonne les onglets visibles sans déplacer un module masqué (admin-only).
 * Retourne le nouvel ordre complet, ou null si le déplacement est impossible.
 */
export function moveVisibleModule(order, tabId, direction, user) {
  const visible = order.filter((id) =>
    isModuleAllowed(
      DESKTOP_MODULES.find((m) => m.id === id),
      user,
    ),
  );
  const idx = visible.indexOf(tabId);
  const newIdx = idx + direction;
  if (idx < 0 || newIdx < 0 || newIdx >= visible.length) return null;

  [visible[idx], visible[newIdx]] = [visible[newIdx], visible[idx]];
  let visibleIndex = 0;
  return order.map((id) => (visible.includes(id) ? visible[visibleIndex++] : id));
}

export const DEFAULT_MODULE = 'vehicles';

/**
 * Sous-onglets du module Stocks (URL ?tab=xxx).
 */
export const STOCK_SUBTABS = new Set(['vente', 'sav', 'inventory']);
export const DEFAULT_STOCK_SUBTAB = 'vente';

/**
 * Vues du calendrier véhicules (URL ?view=xxx).
 */
export const CALENDAR_VIEWS = new Set(['day', 'week', 'month', 'year', 'affaire']);
export const DEFAULT_CALENDAR_VIEW = 'week';

// ─────────────────────────────────────────────────────────────────────────────
// Mobile (hash router — voir apps/web/src/components/mobile/README.md)
// On NE migre PAS vers React Router : les QR codes physiques imprimés sur le
// matériel pointent vers `#/mobile/equipment/EMAG-XXXXX` et ne doivent pas
// être cassés.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mapping écran ↔ chemin hash pour l'app mobile.
 * Toute nouvelle vue mobile doit être déclarée ici.
 */
export const MOBILE_ROUTES = {
  home: '/mobile',
  'parc-dashboard': '/mobile/parc',
  planning: '/mobile/planning',
  reservations: '/mobile/reservations',
  maintenances: '/mobile/maintenances',
  availability: '/mobile/availability',
  affaires: '/mobile/affaires',
  tasks: '/mobile/tasks',
  personnel: '/mobile/personnel',
  messaging: '/mobile/messaging',
  equipment: '/mobile/equipment',
  sav: '/mobile/sav',
  'equipment-qr': '/mobile/equipment-qr',
  orders: '/mobile/orders',
  inventory: '/mobile/inventory',
  location: '/mobile/location',
  sonos: '/mobile/sonos',
  suivi: '/mobile/suivi',
  video: '/mobile/video',
  sneaky: '/mobile/sneaky',
  magtris: '/mobile/magtris',
};

/** Index inverse path → screen, calculé une fois au load. */
export const MOBILE_REVERSE_ROUTES = Object.fromEntries(
  Object.entries(MOBILE_ROUTES).map(([s, p]) => [p, s]),
);

/**
 * Écrans considérés comme onglets principaux : leur dernière visite est
 * persistée dans `localStorage[MOBILE_ACTIVE_TAB_KEY]` afin d'être restaurée
 * au prochain démarrage si l'URL ne précise rien.
 */
export const MOBILE_TAB_SCREENS = new Set([
  'home',
  'planning',
  'parc-dashboard',
  'orders',
  'suivi',
]);

/**
 * Hiérarchie parentale pour `goBack()`. Tout écran absent retombe sur `home`.
 */
export const MOBILE_BACK_TARGET = {
  planning: 'parc-dashboard',
  reservations: 'parc-dashboard',
  maintenances: 'parc-dashboard',
  availability: 'parc-dashboard',
  'equipment-qr': 'equipment',
  suivi: 'home',
};

export const MOBILE_ACTIVE_TAB_KEY = 'mobileActiveTab';

/**
 * Pattern QR code matériel : `#/mobile/equipment/EMAG-12345`.
 * Source unique pour le hook router ET pour les scripts qui génèrent les
 * QR codes physiques — toute modification ici doit être répercutée sur les
 * étiquettes imprimées.
 */
export const MOBILE_QR_PATTERN = /^#\/mobile\/equipment\/(EMAG-\d+)/i;

/**
 * Pattern QR code par référence (plaques ID flight-case) :
 * `#/mobile/equipment-ref/<referenceURIEncodée>`.
 * Affiche la liste des unités partageant cette référence.
 */
export const MOBILE_QR_REF_PATTERN = /^#\/mobile\/equipment-ref\/([^?]+)/i;
