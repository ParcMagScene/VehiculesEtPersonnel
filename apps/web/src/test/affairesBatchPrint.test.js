import { describe, expect, it } from 'vitest';

import { buildAffairesBatchHtml } from '../components/affaires/buildAffairesBatchHtml';

describe('buildAffairesBatchHtml', () => {
  it('rend une page par affaire, avec les valeurs échappées', () => {
    const html = buildAffairesBatchHtml([
      {
        numeroAffaire: 'AF1',
        client: 'Dupont & Fils',
        type: 'Location',
        status: 'brouillon',
        dateDebut: '2026-12-01',
      },
      { numeroAffaire: '<AF2>', client: 'Martin', dateDebut: '2026-12-02', dateFin: '2026-12-04' },
    ]);

    expect(html).toContain('AF1');
    expect(html).toContain('Dupont &amp; Fils');
    expect(html).toContain('&lt;AF2&gt;');
    expect(html.match(/class="af-sheet"/g)).toHaveLength(2);
    expect(html).toContain('break-after: page');
  });

  it('retourne null sans sélection', () => {
    expect(buildAffairesBatchHtml([])).toBeNull();
  });
});
