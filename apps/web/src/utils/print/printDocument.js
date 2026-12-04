/**
 * printDocument — socle unique des documents imprimés (aperçu unifié).
 *
 * Tous les générateurs (rapports, fiches, cartes, BP annotés) partagent ici :
 * la déclaration @page, la typographie, l'en-tête/pied de page et les règles
 * de pagination. Les styles propres au document sont passés via `css`.
 *
 * Limite connue : la numérotation « page x/y » n'est pas réalisable en CSS
 * (les boîtes de marge @page ne sont pas supportées par Chrome/Firefox) ;
 * elle reste fournie par la boîte de dialogue d'impression du navigateur.
 */

export const PRINT_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif";

export const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const BASE_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    font-family: ${PRINT_FONT_STACK};
    color: #1e293b;
    background: #fff;
    font-size: 13px;
    line-height: 1.45;
  }
  h1, h2, h3 { break-after: avoid-page; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr, img, .print-keep { break-inside: avoid; }
  img { max-width: 100%; }

  .print-doc-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding-bottom: 8px;
    border-bottom: 2px solid #667eea;
    margin-bottom: 12px;
  }
  .print-doc-header h1 { font-size: 16px; font-weight: 600; color: #667eea; }
  .print-doc-header .print-doc-meta { font-size: 11px; color: #64748b; }

  .print-doc-footer {
    margin-top: 10mm;
    padding-top: 8px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 10px;
    color: #94a3b8;
  }
`;

/**
 * Construit un document HTML complet, prêt pour `usePrintPreview().showHtml`.
 *
 * @param {object} options
 * @param {string} options.body - Contenu HTML du document (déjà échappé).
 * @param {string} [options.title] - Titre du document (onglet + impression).
 * @param {string} [options.css] - Styles propres au document.
 * @param {'A4'|'A3'} [options.pageSize] - Format papier.
 * @param {'portrait'|'landscape'} [options.orientation] - Orientation.
 * @param {string} [options.margin] - Marges @page.
 * @param {string} [options.header] - En-tête HTML (titre, méta).
 * @param {string} [options.footer] - Pied de page HTML.
 * @param {string} [options.bodyClass] - Classe du <body>.
 * @param {string} [options.bodyStyle] - Styles inline du <body>.
 * @returns {string} Document HTML complet.
 */
export function buildPrintDocument({
  body = '',
  title = 'Document',
  css = '',
  pageSize = 'A4',
  orientation = 'portrait',
  margin = '10mm',
  header = '',
  footer = '',
  bodyClass = '',
  bodyStyle = '',
} = {}) {
  const bodyAttrs = [
    bodyClass ? ` class="${esc(bodyClass)}"` : '',
    bodyStyle ? ` style="${bodyStyle}"` : '',
  ].join('');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>${esc(title)}</title>
  <style>
    @page { size: ${pageSize} ${orientation}; margin: ${margin}; }
    ${BASE_CSS}
    ${css}
  </style>
</head>
<body${bodyAttrs}>
${header ? `  <header class="print-doc-header">${header}</header>\n` : ''}${body}
${footer ? `\n  <footer class="print-doc-footer">${footer}</footer>` : ''}
</body>
</html>`;
}
