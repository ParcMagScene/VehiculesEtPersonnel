// ═══════════════════════════════════════════════════════════════
// map-print-utils.js — Impression et export des cartes
// ═══════════════════════════════════════════════════════════════

import { buildPrintDocument, esc } from '../../utils/print/printDocument';

/**
 * Génère le HTML A4/A3 d'impression d'une carte capturée.
 * À ouvrir via PrintPreviewProvider (modal unifié) plutôt qu'une popup.
 *
 * @param {HTMLElement} mapContainer - Le conteneur de la carte à capturer
 * @param {object} options
 * @param {'A4'|'A3'} [options.format] - Format papier
 * @param {'portrait'|'landscape'} [options.orientation] - Orientation
 * @param {string} [options.title] - Titre affiché sur l'impression
 * @returns {Promise<{ html: string, title: string, filename: string } | null>}
 */
export async function buildMapPrintHtml(
  mapContainer,
  { format = 'A4', orientation = 'landscape', title = 'Carte eM@g' } = {},
) {
  if (!mapContainer) return null;

  const pageFormat = format === 'A3' ? 'A3' : 'A4';

  // Trouver le canvas Leaflet dans le conteneur
  const canvas = mapContainer.querySelector('canvas');
  let imageUrl;

  if (canvas) {
    imageUrl = canvas.toDataURL('image/png');
  } else {
    // Fallback : capturer les tiles via un canvas intermédiaire
    imageUrl = await captureLeafletTiles(mapContainer);
  }

  const now = new Date().toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const html = buildPrintDocument({
    title,
    pageSize: pageFormat,
    orientation,
    margin: '10mm',
    css: `
      .print-map { width: 100%; border: 1px solid #e2e8f0; border-radius: 4px; }
    `,
    header: `
      <h1>eM@g — ${esc(title)}</h1>
      <span class="print-doc-meta">${now}</span>`,
    footer: '<span>eM@g — Cartographie des lieux &bull; &copy; OpenStreetMap contributors</span>',
    body: imageUrl
      ? `  <img class="print-map" src="${imageUrl}" alt="Carte" />`
      : '  <p>Carte non disponible pour l&apos;impression</p>',
  });

  return {
    html,
    title,
    filename: `carte-${title.replace(/[^a-z0-9-_]/gi, '_')}.html`,
  };
}

/**
 * Capture les tiles Leaflet rendues (non-canvas) en convertissant en image
 */
async function captureLeafletTiles(container) {
  try {
    const { default: html2canvas } = await import('html2canvas');

    // Attendre que les tiles soient chargées
    const images = container.querySelectorAll('img');
    await Promise.all(
      Array.from(images).map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((res) => {
              img.onload = res;
              img.onerror = res;
            }),
      ),
    );
    await new Promise((r) => setTimeout(r, 300));

    // Masquer les éléments inutiles avant capture
    // (les indicateurs offscreen .map-offscreen-layer doivent rester visibles
    // pour afficher la direction des lieux extérieurs à la carte)
    const hideSelectors = [
      '.leaflet-control-zoom',
      '.leaflet-control-attribution',
      '.map-search-control',
      '.map-route-toggle',
      '.map-route-panel',
      '.map-radius-control',
      '.map-print-control',
    ];
    const hidden = [];
    for (const sel of hideSelectors) {
      container.querySelectorAll(sel).forEach((el) => {
        hidden.push({ el, prev: el.style.display });
        el.style.display = 'none';
      });
    }

    const canvas = await html2canvas(container, {
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#f8fafc',
      scale: 2,
      logging: false,
      removeContainer: true,
      imageTimeout: 15000,
      foreignObjectRendering: false,
    });

    // Restaurer les éléments masqués
    for (const { el, prev } of hidden) {
      el.style.display = prev;
    }

    return canvas.toDataURL('image/png');
  } catch (err) {
    console.error('[MapPrint] Capture failed:', err);
    return null;
  }
}

/**
 * Exporter la carte en PNG (téléchargement direct)
 */
export async function exportMapPNG(mapContainer, filename = 'carte-emag.png') {
  if (!mapContainer) return;

  const canvas = mapContainer.querySelector('canvas');
  let dataUrl;

  if (canvas) {
    dataUrl = canvas.toDataURL('image/png');
  } else {
    dataUrl = await captureLeafletTiles(mapContainer);
  }

  if (!dataUrl) return;

  const link = document.createElement('a');
  link.download = filename;
  link.href = dataUrl;
  link.click();
}
