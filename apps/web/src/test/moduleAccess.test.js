import { describe, expect, it } from 'vitest';

import { DESKTOP_MODULES, isModuleAllowed, moveVisibleModule } from '../router/routes.config';

describe('accès aux modules', () => {
  const video = DESKTOP_MODULES.find((m) => m.id === 'video');
  const vehicles = DESKTOP_MODULES.find((m) => m.id === 'vehicles');

  it('marque Vidéo comme réservé aux administrateurs', () => {
    expect(video.adminOnly).toBe(true);
  });

  it('refuse Vidéo à un utilisateur standard', () => {
    expect(isModuleAllowed(video, { isAdmin: false })).toBe(false);
    expect(isModuleAllowed(video, null)).toBe(false);
  });

  it('autorise Vidéo à un administrateur', () => {
    expect(isModuleAllowed(video, { isAdmin: true })).toBe(true);
  });

  it('laisse les autres modules accessibles à tous', () => {
    expect(isModuleAllowed(vehicles, { isAdmin: false })).toBe(true);
    expect(isModuleAllowed(vehicles, null)).toBe(true);
  });

  it('déplace Contrôles au-dessus d’Annuaire sans toucher à Vidéo masquée', () => {
    const order = DESKTOP_MODULES.map((m) => m.id);
    const next = moveVisibleModule(order, 'controles', -1, { isAdmin: false });

    // Contrôles remonte juste au-dessus d'Annuaire ; Vidéo reste à sa place.
    expect(next.indexOf('controles')).toBeLessThan(order.indexOf('controles'));
    expect(next.indexOf('controles')).toBeLessThan(next.indexOf('annuaire'));
    expect(next.indexOf('video')).toBeGreaterThan(next.indexOf('controles'));
  });

  it('cache Magtris aux utilisateurs sauf si les paramètres l’ouvrent', () => {
    const magtris = DESKTOP_MODULES.find((m) => m.id === 'magtris');

    expect(isModuleAllowed(magtris, { isAdmin: false })).toBe(false);
    expect(isModuleAllowed(magtris, null)).toBe(false);
    expect(isModuleAllowed(magtris, { isAdmin: true })).toBe(true);
    expect(isModuleAllowed(magtris, { isAdmin: false, magtrisPublic: true })).toBe(true);
  });

  it('ne déplace pas un onglet admin-only pour un utilisateur standard', () => {
    const order = DESKTOP_MODULES.map((m) => m.id);

    expect(moveVisibleModule(order, 'video', -1, { isAdmin: false })).toBeNull();
  });
});
