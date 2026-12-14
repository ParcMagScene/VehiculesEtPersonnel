// Test — l'accueil mobile montre les deux accès vidéo aux administrateurs.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import MobileHome from '../components/mobile/MobileHome';

const noop = vi.fn();

describe('accueil mobile et accès administrateur', () => {
  it('montre Caméras et Photo furtive à un administrateur', () => {
    render(<MobileHome onNavigate={noop} currentUser={{ isAdmin: true, role: 'admin' }} />);

    expect(screen.getByText('Caméras')).toBeTruthy();
    expect(screen.getByText('Photo furtive')).toBeTruthy();
  });

  it('cache ces deux tuiles à un utilisateur simple', () => {
    render(<MobileHome onNavigate={noop} currentUser={{ role: 'user', permissions: {} }} />);

    expect(screen.queryByText('Caméras')).toBeNull();
    expect(screen.queryByText('Photo furtive')).toBeNull();
  });
});
