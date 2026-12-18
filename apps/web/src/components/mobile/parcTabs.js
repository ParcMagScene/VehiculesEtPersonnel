export const PARC_TAB_BY_SCREEN = {
  'parc-dashboard': 'planning',
  planning: 'planning',
  reservations: 'reservations',
  maintenances: 'maintenances',
};

export const PARC_SCREENS = new Set(Object.keys(PARC_TAB_BY_SCREEN));

export const PARC_TABS = [
  { value: 'planning', label: 'Planning' },
  { value: 'reservations', label: 'Réservations' },
  { value: 'maintenances', label: 'Interventions' },
];

export const getParcTab = (screen) => PARC_TAB_BY_SCREEN[screen] || 'planning';
