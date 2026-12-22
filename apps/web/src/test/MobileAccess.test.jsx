// Test — l'accès mobile propose les QR eM@g et MagTools et imprime 4 A6 par page A4.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { toDataURLMock, showHtmlMock, buildA6SheetPdfBlobMock, downloadPdfBlobMock } = vi.hoisted(
  () => ({
    toDataURLMock: vi.fn(),
    showHtmlMock: vi.fn(),
    buildA6SheetPdfBlobMock: vi.fn(),
    downloadPdfBlobMock: vi.fn(),
  }),
);

vi.mock('qrcode', () => ({
  default: { toDataURL: toDataURLMock },
}));

vi.mock('../components/ui/PrintPreviewProvider', () => ({
  usePrintPreview: () => ({ showHtml: showHtmlMock }),
}));

vi.mock('../components/auth/mobileAccessPdf', () => ({
  buildA6SheetPdfBlob: buildA6SheetPdfBlobMock,
  downloadPdfBlob: downloadPdfBlobMock,
}));

import MobileAccess from '../components/auth/MobileAccess';

describe('MobileAccess', () => {
  beforeEach(() => {
    toDataURLMock.mockReset();
    toDataURLMock.mockResolvedValue('data:image/png;base64,qr');
    showHtmlMock.mockReset();
    buildA6SheetPdfBlobMock.mockReset();
    downloadPdfBlobMock.mockReset();
    buildA6SheetPdfBlobMock.mockReturnValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
  });

  afterEach(() => {
    document.querySelectorAll('iframe').forEach((iframe) => iframe.remove());
  });

  it('affiche les accès dédiés eM@g et MagTools', () => {
    render(<MobileAccess />);

    expect(screen.getByRole('heading', { name: 'eM@g' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'MagTools' })).toBeTruthy();
    expect(screen.getByDisplayValue('https://emag.duckdns.org/#/mobile')).toBeTruthy();
    expect(screen.getByDisplayValue('https://magtools.duckdns.org/')).toBeTruthy();
  });

  it('génère un mail HTML aux collaborateurs avec liens dynamiques, QR codes hébergés, instructions et conseils', () => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: 'Aperçu / Imprimer le mail HTML' }));

    expect(showHtmlMock).toHaveBeenCalledTimes(1);
    expect(toDataURLMock).not.toHaveBeenCalled();
    const [html, options] = showHtmlMock.mock.calls[0];
    expect(html).not.toContain('data:image/');
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const links = [...doc.querySelectorAll('a.access-button')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://emag.duckdns.org/#/mobile',
      'https://magtools.duckdns.org/',
    ]);
    expect(links.map((link) => link.textContent)).toEqual([
      'Ouvrir eM@g Mobile',
      'Ouvrir MagTools',
    ]);

    const text = doc.body.textContent;
    expect(text).toContain('Instructions de connexion');
    expect(text).toContain('Conseils');
    expect(text).toContain('mot de passe eM@g');
    expect(text).toContain('Réinitialiser le mot de passe');
    expect(text).toContain("aucun compte n'est nécessaire");
    expect(text).toContain('code administrateur');
    expect(text).toContain('codes des listes');
    expect(text).toContain('https://emag.duckdns.org/#/mobile');
    expect(text).toContain('https://magtools.duckdns.org/');
    expect(text).toContain('Accès depuis un ordinateur');

    const desktopBox = doc.querySelector('table.desktop-access');
    expect(desktopBox).toBeTruthy();
    expect([...desktopBox.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
      'https://emag.duckdns.org/',
      'https://magtools.duckdns.org/',
    ]);
    expect(desktopBox.textContent).toContain('mot de passe eM@g');
    expect(desktopBox.textContent).toContain("Aucun compte utilisateur n'est nécessaire");

    const logo = doc.querySelector('img.email-logo');
    expect(logo?.getAttribute('src')).toBe('/Logos/LogoEmagTransp.png');

    const qrImages = [...doc.querySelectorAll('table.access-card img.access-qr')];
    expect(qrImages).toHaveLength(2);
    expect(qrImages.map((img) => img.getAttribute('alt'))).toEqual([
      'QR code eM@g Mobile',
      'QR code MagTools',
    ]);
    expect(qrImages.map((img) => img.getAttribute('src'))).toEqual([
      '/Logos/qr-emag-mobile.png',
      '/Logos/qr-magtools.png',
    ]);

    const downloadDoc = new DOMParser().parseFromString(options.downloadHtml, 'text/html');
    expect(options.downloadHtml).not.toContain('data:image/');
    expect(downloadDoc.querySelector('img.email-logo')?.getAttribute('src')).toBe(
      'https://emag.duckdns.org/Logos/LogoEmagTransp.png',
    );
    expect(
      [...downloadDoc.querySelectorAll('img.access-qr')].map((img) => img.getAttribute('src')),
    ).toEqual([
      'https://emag.duckdns.org/Logos/qr-emag-mobile.png',
      'https://emag.duckdns.org/Logos/qr-magtools.png',
    ]);
    expect(doc.querySelector('style').textContent).toContain('.access-qr {');

    expect(doc.querySelector('table.email-outer')).toBeTruthy();
    expect(doc.querySelector('table.email-shell')?.getAttribute('width')).toBe('680');
    expect(doc.querySelector('table.email-brand')).toBeTruthy();
    expect(doc.querySelector('table.access-table')).toBeTruthy();
    expect(doc.querySelectorAll('table.access-card')).toHaveLength(2);
    expect(doc.querySelector('.email-header')?.getAttribute('bgcolor')).toBe('#eef2ff');
    expect(html).not.toMatch(/display\s*:\s*(flex|grid)/i);
    expect(html).not.toContain('--access-accent');
    expect(html).not.toContain('var(');
    expect(doc.querySelector('style').textContent).toContain(
      '@page { size: A4 portrait; margin: 10mm; }',
    );
    expect(doc.querySelector('style').textContent).toContain('break-inside: avoid !important');
    expect(options.title).toBe('Mail aux collaborateurs — Accès Mobile');
    expect(options.filename).toBe('mail-acces-mobile-collaborateurs.html');
    expect(options.showDownload).not.toBe(false);
  });

  it('copie le HTML du mail aux collaborateurs dans le presse-papiers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    try {
      render(<MobileAccess />);

      fireEvent.click(screen.getByRole('button', { name: 'Copier le HTML du mail' }));

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const html = writeText.mock.calls[0][0];
      expect(html).toContain('<!DOCTYPE html>');
      expect(html).not.toContain('data:image/');
      expect(html.match(/class="access-qr"/g)).toHaveLength(2);
      expect(html).toContain('https://emag.duckdns.org/Logos/qr-emag-mobile.png');
      expect(html).toContain('https://emag.duckdns.org/Logos/qr-magtools.png');
      expect(html).toContain('https://emag.duckdns.org/#/mobile');
      expect(html).toContain('https://magtools.duckdns.org/');
      expect(html).toContain('Instructions de connexion');
      expect(html).toContain('Conseils');
      expect(screen.getByRole('button', { name: 'HTML du mail copié' })).toBeTruthy();
    } finally {
      if (clipboardDescriptor) {
        Object.defineProperty(window.navigator, 'clipboard', clipboardDescriptor);
      } else {
        delete window.navigator.clipboard;
      }
    }
  });

  it('génère un mail HTML aux collaborateurs dédié à MagTools', () => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: 'Aperçu / Imprimer le mail MagTools' }));

    expect(showHtmlMock).toHaveBeenCalledTimes(1);
    const [html, options] = showHtmlMock.mock.calls[0];
    expect(html).not.toContain('data:image/');
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const links = [...doc.querySelectorAll('a.access-button')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://magtools.duckdns.org/',
    ]);
    expect(links.map((link) => link.textContent)).toEqual(['Ouvrir MagTools']);

    const text = doc.body.textContent;
    expect(text).toContain('Accès MagTools');
    expect(text).toContain('Instructions de connexion');
    expect(text).toContain('Conseils');
    expect(text).toContain("Aucun compte n'est nécessaire");
    expect(text).toContain('code administrateur');
    expect(text).toContain('codes des listes');
    expect(text).toContain('https://magtools.duckdns.org/');
    expect(text).not.toContain('#/mobile');
    expect(text).not.toContain('mot de passe eM@g');
    expect(html).not.toContain('qr-emag-mobile.png');

    const qrImages = [...doc.querySelectorAll('table.access-card img.access-qr')];
    expect(qrImages).toHaveLength(1);
    expect(qrImages.map((img) => img.getAttribute('alt'))).toEqual(['QR code MagTools']);
    expect(qrImages.map((img) => img.getAttribute('src'))).toEqual(['/Logos/qr-magtools.png']);

    const downloadDoc = new DOMParser().parseFromString(options.downloadHtml, 'text/html');
    expect(
      [...downloadDoc.querySelectorAll('img.access-qr')].map((img) => img.getAttribute('src')),
    ).toEqual(['https://emag.duckdns.org/Logos/qr-magtools.png']);
    expect(doc.querySelectorAll('table.access-card')).toHaveLength(1);
    expect(doc.querySelector('.email-header')?.getAttribute('bgcolor')).toBe('#ecfeff');
    expect(html).not.toMatch(/display\s*:\s*(flex|grid)/i);
    expect(html).not.toContain('var(');
    expect(doc.querySelector('style').textContent).toContain(
      '@page { size: A4 portrait; margin: 10mm; }',
    );
    expect(options.title).toBe('Mail aux collaborateurs — MagTools');
    expect(options.filename).toBe('mail-acces-magtools-collaborateurs.html');
    expect(options.showDownload).not.toBe(false);
  });

  it('copie le HTML du mail MagTools dans le presse-papiers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    try {
      render(<MobileAccess />);

      fireEvent.click(screen.getByRole('button', { name: 'Copier le HTML du mail MagTools' }));

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const html = writeText.mock.calls[0][0];
      expect(html).toContain('<!DOCTYPE html>');
      expect(html).not.toContain('data:image/');
      expect(html.match(/class="access-qr"/g)).toHaveLength(1);
      expect(html).toContain('https://emag.duckdns.org/Logos/qr-magtools.png');
      expect(html).toContain('https://magtools.duckdns.org/');
      expect(html).not.toContain('qr-emag-mobile.png');
      expect(html).not.toContain('#/mobile');
      expect(html).toContain('Instructions de connexion');
      expect(html).toContain('Conseils');
      expect(screen.getByRole('button', { name: 'HTML du mail MagTools copié' })).toBeTruthy();
    } finally {
      if (clipboardDescriptor) {
        Object.defineProperty(window.navigator, 'clipboard', clipboardDescriptor);
      } else {
        delete window.navigator.clipboard;
      }
    }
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

  it.each([
    ['4 eM@g', ['eM@g', 'eM@g', 'eM@g', 'eM@g']],
    ['3 eM@g + 1 MagTools', ['eM@g', 'eM@g', 'eM@g', 'MagTools']],
    ['1 eM@g + 3 MagTools', ['eM@g', 'MagTools', 'MagTools', 'MagTools']],
    ['4 MagTools', ['MagTools', 'MagTools', 'MagTools', 'MagTools']],
  ])('imprime la répartition "%s"', async (label, expectedTitles) => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: '4 A6 sur A4' }));
    fireEvent.click(screen.getByRole('button', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: /Imprimer 1 page A4/ }));

    await waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());

    const doc = document.querySelector('iframe').contentDocument;
    const posters = [...doc.querySelectorAll('.a6-poster')];
    expect(posters).toHaveLength(4);
    expect(posters.map((p) => p.querySelector('h1').textContent)).toEqual(expectedTitles);
    expect(doc.querySelectorAll('img.a6-logo')).toHaveLength(
      expectedTitles.filter((title) => title === 'eM@g').length,
    );
  });

  it('ne génère le QR code qu’une fois pour une répartition mono-marque', async () => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: '4 A6 sur A4' }));
    fireEvent.click(screen.getByRole('button', { name: '4 eM@g' }));
    fireEvent.click(screen.getByRole('button', { name: /Imprimer 1 page A4/ }));

    await waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());
    expect(toDataURLMock).toHaveBeenCalledTimes(1);
    expect(toDataURLMock).toHaveBeenCalledWith('https://emag.duckdns.org/#/mobile', {
      width: 600,
      margin: 1,
    });
  });

  it("ouvre un aperçu de la planche A4 avant l'impression", async () => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: '4 A6 sur A4' }));
    fireEvent.click(screen.getByRole('button', { name: '3 eM@g + 1 MagTools' }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aperçu de la planche A4' }));

    await waitFor(() => expect(showHtmlMock).toHaveBeenCalledTimes(1));

    const [html, options] = showHtmlMock.mock.calls[0];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('.a6-sheet')).toHaveLength(2);
    const posters = [...doc.querySelectorAll('.a6-sheet')[0].querySelectorAll('.a6-poster')];
    expect(posters.map((poster) => poster.querySelector('h1').textContent)).toEqual([
      'eM@g',
      'eM@g',
      'eM@g',
      'MagTools',
    ]);
    expect(doc.querySelector('style').textContent).toContain('size: A4 portrait; margin: 0');
    expect(options.title).toContain('Planche A4');
    expect(options.showDownload).toBe(false);
    expect(options.documentType).toBe('mobile-access');
  });

  it('exporte la planche A4 en PDF avec les pages demandées', async () => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: '4 A6 sur A4' }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Exporter PDF' }));

    await waitFor(() => expect(buildA6SheetPdfBlobMock).toHaveBeenCalledTimes(1));

    const [{ posters, sheetCount }] = buildA6SheetPdfBlobMock.mock.calls[0];
    expect(sheetCount).toBe(2);
    expect(posters).toHaveLength(4);
    expect(posters.map((poster) => poster.access.name)).toEqual([
      'eM@g',
      'MagTools',
      'eM@g',
      'MagTools',
    ]);
    expect(posters.every((poster) => poster.qrDataUrl === 'data:image/png;base64,qr')).toBe(true);

    await waitFor(() => expect(downloadPdfBlobMock).toHaveBeenCalledTimes(1));
    const [blob, filename] = downloadPdfBlobMock.mock.calls[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(filename).toBe('planche-a4-acces-mobile-2pages.pdf');
  });

  it('imprime une affichette eM@g dédiée en A4', async () => {
    render(<MobileAccess />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Imprimer 1 affichette eM@g (A4 Portrait)' }),
    );

    await waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());
    expect(toDataURLMock).toHaveBeenCalledWith('https://emag.duckdns.org/#/mobile', {
      width: 400,
      margin: 1,
    });

    const doc = document.querySelector('iframe').contentDocument;
    expect(doc.querySelectorAll('.poster')).toHaveLength(1);
    expect(doc.querySelector('.poster-titles h1').textContent).toBe('Accès Mobile eM@g');
    expect(doc.querySelector('img.poster-logo')).toBeTruthy();
    expect(doc.querySelector('.poster-logo-badge')).toBeNull();
    expect(doc.body.textContent).toContain('https://emag.duckdns.org/#/mobile');
    expect(doc.body.textContent).toContain('Tableau de bord Parc');
    expect(doc.body.textContent).toContain('eM@g — Gestion de parc, matériel et planning');
    const style = doc.querySelector('style').textContent;
    expect(style).toContain('size: A4; margin: 0');
    expect(style).toContain('#6366f1');
  });

  it.each([
    ['A4 Portrait', 'A4'],
    ['A4 Paysage', 'A4 landscape'],
    ['A5', 'A5'],
  ])('imprime une affiche MagTools dédiée en %s', async (formatLabel, pageSize) => {
    render(<MobileAccess />);

    fireEvent.click(screen.getByRole('button', { name: formatLabel }));
    fireEvent.click(screen.getByRole('button', { name: 'MagTools' }));
    fireEvent.click(
      screen.getByRole('button', { name: `Imprimer 1 affichette MagTools (${formatLabel})` }),
    );

    await waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());
    expect(toDataURLMock).toHaveBeenCalledTimes(1);
    expect(toDataURLMock).toHaveBeenCalledWith('https://magtools.duckdns.org/', {
      width: 400,
      margin: 1,
    });

    const doc = document.querySelector('iframe').contentDocument;
    expect(doc.querySelectorAll('.poster')).toHaveLength(1);
    expect(doc.querySelector('.poster-titles h1').textContent).toBe('Accès MagTools');
    expect(doc.querySelector('.poster-logo-badge')).toBeTruthy();
    expect(doc.querySelector('img.poster-logo')).toBeNull();
    expect(doc.body.textContent).toContain('https://magtools.duckdns.org/');
    expect(doc.body.textContent).toContain('Lumière');
    expect(doc.body.textContent).toContain('Rack Builder');
    expect(doc.body.textContent).toContain('MagTools — Outils en ligne');
    expect(doc.body.textContent).toContain('sans compte utilisateur');
    expect(doc.body.textContent).toContain(
      "Le code administrateur sert uniquement à l'accès admin",
    );
    const style = doc.querySelector('style').textContent;
    expect(style).toContain(`size: ${pageSize}; margin: 0`);
    expect(style).toContain('#0891b2');
  });
});
