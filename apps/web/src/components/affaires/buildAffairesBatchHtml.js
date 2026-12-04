/**
 * Document d'impression par lot : une affaire par page, via le socle commun.
 */
import { AFFAIRE_STATUS_MAP } from '../../utils/affaireWorkflow';
import { buildPrintDocument, esc } from '../../utils/print/printDocument';

const formatDay = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('fr-FR');
};

const statusLabel = (affaire) => {
  if (affaire.isArchived) return 'Archivée';
  const status = AFFAIRE_STATUS_MAP?.[affaire.status || 'brouillon'];
  return status?.label || affaire.status || '—';
};

const row = (label, value) =>
  `<div class="af-field"><span class="af-label">${esc(label)}</span><span class="af-value">${esc(
    value || '—',
  )}</span></div>`;

const sheet = (affaire) => {
  const number = affaire.numeroAffaire || affaire.id || '—';
  const title = affaire.eventName || affaire.titre || '';
  const period = affaire.dateFin
    ? `${formatDay(affaire.dateDebut)} → ${formatDay(affaire.dateFin)}`
    : formatDay(affaire.dateDebut);

  return `
  <section class="af-sheet">
    <h2>${esc(number)}${title ? ` — ${esc(title)}` : ''}</h2>
    <div class="af-fields">
      ${row('Client', affaire.client)}
      ${row('Type', affaire.type)}
      ${row('Statut', statusLabel(affaire))}
      ${row('Période', period)}
      ${row('Lieu', affaire.adresseLivraison)}
      ${row('BL / BP', affaire.blImportCount > 0 ? `${affaire.blImportCount} importé(s)` : '—')}
    </div>
  </section>`;
};

/**
 * @param {Array<object>} affaires - Affaires sélectionnées.
 * @param {{title?: string, generatedAt?: Date}} [options]
 * @returns {string|null} Document HTML complet, ou null si la sélection est vide.
 */
export function buildAffairesBatchHtml(affaires = [], { title, generatedAt = new Date() } = {}) {
  const items = affaires.filter(Boolean);
  if (items.length === 0) return null;

  const documentTitle = title || `Affaires — ${items.length} sélectionnée(s)`;

  const css = `
    .af-sheet { break-after: page; }
    .af-sheet:last-child { break-after: auto; }
    .af-sheet h2 { font-size: 15px; color: #312e81; margin-bottom: 10px; padding-bottom: 4px; border-bottom: 2px solid #e0e7ff; }
    .af-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 20px; }
    .af-field { display: flex; gap: 8px; font-size: 12px; }
    .af-label { color: #64748b; min-width: 70px; }
    .af-value { font-weight: 600; }
  `;

  return buildPrintDocument({
    title: documentTitle,
    css,
    header: `<h1>eM@g — Affaires</h1><span class="print-doc-meta">${items.length} affaire(s) — ${esc(
      generatedAt.toLocaleDateString('fr-FR'),
    )}</span>`,
    footer: '<span>eM@g — sélection d\u2019affaires</span>',
    body: items.map(sheet).join(''),
  });
}
