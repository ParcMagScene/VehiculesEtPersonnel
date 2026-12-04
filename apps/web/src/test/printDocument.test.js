import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildPrintDocument } from '../utils/print/printDocument';

const SRC = path.resolve(process.cwd(), 'src');

describe('buildPrintDocument', () => {
  it('produit un document A4 complet et autonome', () => {
    const html = buildPrintDocument({ title: 'Rapport', body: '<p>Contenu</p>' });

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<title>Rapport</title>');
    expect(html).toContain('@page { size: A4 portrait; margin: 10mm; }');
    expect(html).toContain('<p>Contenu</p>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('window.open');
  });

  it('échappe le titre et applique format, orientation et marges', () => {
    const html = buildPrintDocument({
      title: 'Carte <A3> & "lieux"',
      pageSize: 'A3',
      orientation: 'landscape',
      margin: '0',
      body: '',
    });

    expect(html).toContain('<title>Carte &lt;A3&gt; &amp; &quot;lieux&quot;</title>');
    expect(html).toContain('@page { size: A3 landscape; margin: 0; }');
  });

  it('rend l’en-tête, le pied de page et les styles du document', () => {
    const html = buildPrintDocument({
      body: '<main>corps</main>',
      header: '<h1>Titre</h1><span class="print-doc-meta">04/12/2026</span>',
      footer: '<span>eM@g — page</span>',
      css: '.print-map { width: 100%; }',
    });

    expect(html).toContain('<header class="print-doc-header">');
    expect(html).toContain('<footer class="print-doc-footer">');
    expect(html).toContain('.print-map { width: 100%; }');
    expect(html.indexOf('<header')).toBeLessThan(html.indexOf('<main>corps</main>'));
    expect(html.indexOf('<main>corps</main>')).toBeLessThan(html.indexOf('<footer'));
  });

  it('garde les tableaux insécables entre deux pages', () => {
    const html = buildPrintDocument({ body: '' });

    expect(html).toContain('thead { display: table-header-group; }');
    expect(html).toContain('break-inside: avoid');
  });
});

describe('générateurs de documents imprimés', () => {
  const builders = [
    'components/equipment/EquipmentSheetPrint.jsx',
    'components/locations/map-print-utils.js',
    'components/affaires/BPAnnotationViewer.jsx',
  ];

  it.each(builders)('%s passe par le socle commun et n’ouvre aucune popup', (relative) => {
    const source = fs.readFileSync(path.join(SRC, relative), 'utf8');

    expect(source).toContain('buildPrintDocument');
    expect(source).not.toContain("window.open('', '_blank')");
    expect(source).not.toMatch(/@page\s*\{\s*size/);
  });
});
