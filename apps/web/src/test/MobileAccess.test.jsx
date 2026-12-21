// Test — l'accès mobile propose les QR eM@g et MagTools et imprime 4 A6 par page A4.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { toDataURLMock } = vi.hoisted(() => ({ toDataURLMock: vi.fn() }));

vi.mock('qrcode', () => ({
  default: { toDataURL: toDataURLMock },
}));

import MobileAccess from '../components/auth/MobileAccess';

describe('MobileAccess', () => {
  beforeEach(() => {
    toDataURLMock.mockReset();
    toDataURLMock.mockResolvedValue('data:image/png;base64,qr');
  });

  afterEach(() => {
    document.querySelectorAll('iframe').forEach((iframe) => iframe.remove());
  });

  it('affiche les accès dédiés eM@g et MagTools', () => {
    render(<MobileAccess />);

    expect(screen.getByText('eM@g')).toBeTruthy();
    expect(screen.getByText('MagTools')).toBeTruthy();
    expect(screen.getByDisplayValue('https://emag.duckdns.org/#/mobile')).toBeTruthy();
    expect(screen.getByDisplayValue('https://magtools.duckdns.org/')).toBeTruthy();
  });

  it('imprime une page A4 avec 4 affichettes A6 : 2 eM@g et 2 MagTools', async () => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: '4 A6 sur A4' }));
    fireEvent.click(screen.getByRole('button', { name: /Imprimer 1 page A4/ }));

    await waitFor(() => expect(toDataURLMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());

    const doc = document.querySelector('iframe').contentDocument;
    const sheets = doc.querySelectorAll('.a6-sheet');
    expect(sheets).toHaveLength(1);

    const posters = [...sheets[0].querySelectorAll('.a6-poster')];
    expect(posters).toHaveLength(4);
    expect(posters.map((p) => p.querySelector('h1').textContent)).toEqual([
      'eM@g',
      'MagTools',
      'eM@g',
      'MagTools',
    ]);
    expect(posters.map((p) => p.querySelectorAll('.a6-summary li').length)).toEqual([4, 4, 4, 4]);
    expect(doc.body.textContent).toContain('https://emag.duckdns.org/#/mobile');
    expect(doc.body.textContent).toContain('https://magtools.duckdns.org/');
    expect(doc.body.textContent).toContain('Planning, réservations et interventions');
    expect(doc.body.textContent).toContain('Lumière : librairie fixture, pont et patch DMX');

    const logos = [...sheets[0].querySelectorAll('img.a6-logo')];
    expect(logos).toHaveLength(2);
    for (const logo of logos) {
      expect(logo.src).toMatch(/^data:image\/png;base64,/);
    }

    const style = doc.querySelector('style').textContent;
    expect(style).toContain('size: A4 portrait; margin: 0');
    expect(style).toContain('grid-template-columns: repeat(2, 105mm)');
    expect(style).toContain('grid-template-rows: repeat(2, 148.4mm)');
  });
});
