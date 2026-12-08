import { describe, expect, it } from 'vitest';

import { DESKTOP_MODULES, isModuleAllowed } from '../router/routes.config';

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
});
