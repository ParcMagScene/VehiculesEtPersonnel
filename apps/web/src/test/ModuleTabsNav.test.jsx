import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ModuleTabsNav, { computeVisibleCount } from '../components/header/ModuleTabsNav';
import { DESKTOP_EXTERNAL_LINKS, DESKTOP_MODULES } from '../router/routes.config';

const adminUser = { id: 1, name: 'Admin', isAdmin: true };
const entryLabels = [
  ...DESKTOP_MODULES.map((module) => module.label),
  ...DESKTOP_EXTERNAL_LINKS.map((link) => link.label),
];
const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

describe('computeVisibleCount', () => {
  it('affiche tout quand la largeur est inconnue ou suffisante', () => {
    expect(computeVisibleCount([100, 100, 100], 0, 4, 70)).toBe(3);
    expect(computeVisibleCount([100, 100, 100], 400, 4, 70)).toBe(3);
  });

  it('réserve la place du bouton Plus et renvoie le nombre d’entrées visibles', () => {
    expect(computeVisibleCount([100, 100, 100], 250, 4, 70)).toBe(1);
    expect(computeVisibleCount([100, 100, 100], 250, 4, 300)).toBe(0);
  });
});

describe('ModuleTabsNav — barre sur une ligne et menu Plus', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    if (clientWidthDescriptor) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDescriptor);
    } else {
      delete HTMLElement.prototype.clientWidth;
    }
  });

  it('place les entrées en trop dans Plus sans perdre ni entrée ni badge', async () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.classList?.contains('header-modules') ? 240 : 0;
      },
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.classList?.contains('module-tabs-measure-more')) return { width: 70 };
      if (this.parentElement?.classList?.contains('module-tabs-measure')) {
        return { width: (this.textContent?.length || 0) * 8 + 36 };
      }
      return { width: 0 };
    });

    await act(async () => {
      render(
        <ModuleTabsNav
          currentUser={adminUser}
          tabPrefs={{}}
          activeModule="vehicles"
          setActiveModule={vi.fn()}
          pendingRequestsCounts={{ reservationRequests: 2 }}
          pendingMaterialRequests={3}
          controlsBadge={{ late: 1, soon: 0 }}
          magtrisInviteCount={2}
        />,
      );
    });

    const tablist = screen.getByRole('tablist', { name: 'Module principal' });
    const visibleLabels = within(tablist)
      .getAllByRole('tab')
      .map((tab) => tab.querySelector('span')?.textContent);

    const plusButton = screen.getByRole('button', { name: /Plus/ });
    expect(within(plusButton).getByLabelText(/6 notification/)).toBeInTheDocument();

    fireEvent.click(plusButton);
    const menu = screen.getByRole('menu', { name: 'Modules supplémentaires' });
    const menuItems = within(menu).getAllByRole('menuitem');
    const menuLabels = menuItems.map((item) => item.querySelector('span')?.textContent);

    expect(menuItems.length).toBeGreaterThan(0);
    expect([...visibleLabels, ...menuLabels].sort()).toEqual([...entryLabels].sort());

    const magtrisItem = menuItems.find(
      (item) => item.querySelector('span')?.textContent === 'TetriMag',
    );
    expect(magtrisItem).toBeTruthy();
    expect(within(magtrisItem).getByLabelText('2 défi(s) TetriMag en attente')).toBeInTheDocument();
  });
});
