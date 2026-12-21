import { jsPDF } from 'jspdf';

import { ACCENT_COLORS } from '../../constants/colors';

// Gabarit PDF de la planche A4 (4 affichettes A6). Toutes les dimensions sont
// en millimètres et reprennent le CSS d'impression de MobileAccess.jsx.
const SHEET = { width: 210, height: 297 };
const POSTER = {
  width: 105,
  height: 148.4,
  border: 0.2,
  padTop: 6,
  padSide: 5,
  padBottom: 5,
  headerLogoHeight: 15,
  headerLogoWidth: 18.75,
  headerBadgeWidth: 15,
  headerBorder: 0.7,
  headerPadBottom: 2,
  headerGap: 3,
  headerMarginBottom: 2.5,
  qrSize: 50,
  qrFrameBorder: 0.9,
  qrFramePadding: 2,
  qrFrameRadius: 3,
  bodyGap: 2.5,
  footerMarginTop: 2,
  footerBorder: 0.3,
  footerPaddingTop: 1.5,
};

const LINE_HEIGHT_NORMAL = 1.2;
const PT_TO_MM = 25.4 / 72;

const mmFromPt = (pt) => pt * PT_TO_MM;
const lineHeight = (pt, factor) => mmFromPt(pt) * factor;

const parseHex = (hex) => {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
};

const setFill = (doc, hex) => {
  const [r, g, b] = parseHex(hex);
  doc.setFillColor(r, g, b);
};

const setDraw = (doc, hex) => {
  const [r, g, b] = parseHex(hex);
  doc.setDrawColor(r, g, b);
};

const setText = (doc, hex) => {
  const [r, g, b] = parseHex(hex);
  doc.setTextColor(r, g, b);
};

// Positionne la ligne de base d'un texte dans une boîte de ligne CSS.
const baselineFor = (lineTop, lineHeightMm, fontPt) => {
  const fontMm = mmFromPt(fontPt);
  return lineTop + (lineHeightMm - fontMm) / 2 + fontMm * 0.8;
};

const asLines = (value) => (Array.isArray(value) ? value : [value]);

function drawSparkle(doc, cx, cy, outerRadius, innerRadius, color) {
  setFill(doc, color);
  const points = Array.from({ length: 8 }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 4;
    const radius = index % 2 === 0 ? outerRadius : innerRadius;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  });
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    doc.triangle(cx, cy, x1, y1, x2, y2, 'F');
  }
}

function measurePoster(doc, access) {
  const contentX = POSTER.border + POSTER.padSide;
  const contentY = POSTER.border + POSTER.padTop;
  const contentW = POSTER.width - 2 * POSTER.border - 2 * POSTER.padSide;

  const titleLineH = lineHeight(16, 1.05);
  const subtitleLineH = lineHeight(8, LINE_HEIGHT_NORMAL);
  const titleBlockH = titleLineH + 1 + subtitleLineH;
  const headerH = POSTER.headerLogoHeight + POSTER.headerPadBottom + POSTER.headerBorder;
  const bodyTop = contentY + headerH + POSTER.headerMarginBottom;

  const summaryInnerX = contentX + POSTER.border + 2;
  const summaryInnerW = contentW - 2 * POSTER.border - 4;
  const liLineH = lineHeight(6.5, 1.25);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const featureLines = access.printFeatures.map((feature) =>
    asLines(doc.splitTextToSize(feature, summaryInnerW - 3)),
  );
  const liTotalH = featureLines.reduce((total, lines) => total + 0.5 + lines.length * liLineH, 0);
  const summaryTitleH = lineHeight(7, LINE_HEIGHT_NORMAL);
  const summaryH = summaryTitleH + 0.8 + liTotalH + 3 + 0.4;

  const scanH = lineHeight(8, LINE_HEIGHT_NORMAL);
  const urlLineH = lineHeight(7.5, 1.25);
  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  const urlLines = asLines(doc.splitTextToSize(access.url, contentW - 4));
  const urlTextWidth = Math.max(...urlLines.map((line) => doc.getTextWidth(line)), 0);
  const urlBoxW = Math.min(contentW, urlTextWidth + 4);
  const urlH = urlLines.length * urlLineH + 2.4;

  const qrFrameH = POSTER.qrSize + 2 * POSTER.qrFramePadding + 2 * POSTER.qrFrameBorder;
  const bodyItemsH = qrFrameH + scanH + urlH + summaryH + 3 * POSTER.bodyGap;

  const footerLineH = lineHeight(6.5, 1.25);
  const footerBoxH =
    footerLineH + 0.5 + footerLineH + POSTER.footerPaddingTop + POSTER.footerBorder;
  const footerBoxY = POSTER.height - POSTER.border - POSTER.padBottom - footerBoxH;
  const bodyBottom = footerBoxY - POSTER.footerMarginTop;
  const bodyAvailH = bodyBottom - bodyTop;
  const bodyStartY = bodyTop + Math.max(0, (bodyAvailH - bodyItemsH) / 2);

  return {
    contentX,
    contentY,
    contentW,
    centerX: contentX + contentW / 2,
    titleLineH,
    subtitleLineH,
    titleBlockH,
    bodyStartY,
    qrFrameH,
    qrFrameW: qrFrameH,
    scanH,
    urlLines,
    urlLineH,
    urlBoxW,
    urlH,
    summaryInnerX,
    summaryInnerW,
    summaryTitleH,
    summaryH,
    featureLines,
    liLineH,
    footerBoxY,
    footerLineH,
  };
}

function drawPoster(doc, poster, x, y) {
  const { access, qrDataUrl } = poster;
  const layout = measurePoster(doc, access);
  const { contentX: relContentX, contentY: relContentY, contentW, centerX: relCenterX } = layout;
  const contentX = x + relContentX;
  const contentY = y + relContentY;
  const centerX = x + relCenterX;
  const accent = access.accent;

  // Bordure pointillée de découpe entre les 4 affichettes.
  setDraw(doc, '#cbd5e1');
  doc.setLineWidth(POSTER.border);
  doc.setLineDashPattern([1.2, 1.2], 0);
  doc.rect(
    x + POSTER.border / 2,
    y + POSTER.border / 2,
    POSTER.width - POSTER.border,
    POSTER.height - POSTER.border,
  );
  doc.setLineDashPattern([], 0);

  // En-tête : logo (ou badge) + titres.
  const logoWidth = access.logoUrl ? POSTER.headerLogoWidth : POSTER.headerBadgeWidth;
  const headerY = contentY;
  const logoAlias = `a6-logo-${access.id}`;
  if (access.logoUrl) {
    doc.addImage(
      access.logoUrl,
      'PNG',
      contentX,
      headerY,
      logoWidth,
      POSTER.headerLogoHeight,
      logoAlias,
    );
  } else {
    setFill(doc, '#ffffff');
    setDraw(doc, accent);
    doc.setLineWidth(0.5);
    const badgeX = contentX;
    const badgeY = headerY + (POSTER.headerLogoHeight - POSTER.headerBadgeWidth) / 2;
    doc.roundedRect(
      badgeX,
      badgeY,
      POSTER.headerBadgeWidth,
      POSTER.headerBadgeWidth,
      3.5,
      3.5,
      'FD',
    );
    drawSparkle(doc, badgeX + 7.1, badgeY + 7.7, 3.2, 1.05, ACCENT_COLORS.amber);
    drawSparkle(doc, badgeX + 10.3, badgeY + 4.7, 1.55, 0.5, ACCENT_COLORS.amber);
  }

  const titlesX = contentX + logoWidth + POSTER.headerGap;
  const titleBlockTop = headerY + (POSTER.headerLogoHeight - layout.titleBlockH) / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  setText(doc, '#1e293b');
  doc.text(access.name, titlesX, baselineFor(titleBlockTop, layout.titleLineH, 16));
  doc.setFontSize(8);
  setText(doc, accent);
  doc.text(
    access.printSubtitle,
    titlesX,
    baselineFor(titleBlockTop + layout.titleLineH + 1, layout.subtitleLineH, 8),
  );

  setDraw(doc, accent);
  doc.setLineWidth(POSTER.headerBorder);
  const headerBorderY = headerY + POSTER.headerLogoHeight + POSTER.headerPadBottom;
  doc.line(
    contentX,
    headerBorderY + POSTER.headerBorder / 2,
    contentX + contentW,
    headerBorderY + POSTER.headerBorder / 2,
  );

  // Corps : QR code, consigne, URL et fonctionnalités.
  let cursorY = y + layout.bodyStartY;

  const qrFrameX = x + relContentX + (contentW - layout.qrFrameW) / 2;
  const qrFrameH = layout.qrFrameH;
  setFill(doc, '#ffffff');
  setDraw(doc, accent);
  doc.setLineWidth(POSTER.qrFrameBorder);
  doc.roundedRect(
    qrFrameX,
    cursorY,
    layout.qrFrameW,
    qrFrameH,
    POSTER.qrFrameRadius,
    POSTER.qrFrameRadius,
    'FD',
  );
  const qrAlias = `a6-qr-${access.id}`;
  const qrImageSize = POSTER.qrSize;
  doc.addImage(
    qrDataUrl,
    'PNG',
    qrFrameX + POSTER.qrFrameBorder + POSTER.qrFramePadding,
    cursorY + POSTER.qrFrameBorder + POSTER.qrFramePadding,
    qrImageSize,
    qrImageSize,
    qrAlias,
  );
  cursorY += qrFrameH + POSTER.bodyGap;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  setText(doc, '#475569');
  doc.text('Scannez avec votre smartphone', centerX, baselineFor(cursorY, layout.scanH, 8), {
    align: 'center',
  });
  cursorY += layout.scanH + POSTER.bodyGap;

  const urlBoxX = centerX - layout.urlBoxW / 2;
  setFill(doc, '#f1f5f9');
  doc.roundedRect(urlBoxX, cursorY, layout.urlBoxW, layout.urlH, 1.5, 1.5, 'F');
  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  setText(doc, accent);
  layout.urlLines.forEach((line, index) => {
    doc.text(
      line,
      centerX,
      baselineFor(cursorY + 1.2 + index * layout.urlLineH, layout.urlLineH, 7.5),
      { align: 'center' },
    );
  });
  cursorY += layout.urlH + POSTER.bodyGap;

  const summaryX = contentX;
  const summaryY = cursorY;
  setFill(doc, '#f8fafc');
  setDraw(doc, '#e2e8f0');
  doc.setLineWidth(0.2);
  doc.roundedRect(summaryX, summaryY, contentW, layout.summaryH, 2, 2, 'FD');

  const summaryInnerX = x + layout.summaryInnerX;
  const summaryInnerTop = summaryY + POSTER.border + 1.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  setText(doc, '#1e293b');
  doc.text('FONCTIONNALITÉS', summaryInnerX, baselineFor(summaryInnerTop, layout.summaryTitleH, 7));

  let lineTop = summaryInnerTop + layout.summaryTitleH + 0.8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  setText(doc, '#475569');
  layout.featureLines.forEach((lines) => {
    lineTop += 0.5;
    setFill(doc, '#475569');
    doc.circle(summaryInnerX + 1.1, lineTop + layout.liLineH / 2, 0.35, 'F');
    lines.forEach((line, index) => {
      doc.text(
        line,
        summaryInnerX + 3,
        baselineFor(lineTop + index * layout.liLineH, layout.liLineH, 6.5),
      );
    });
    lineTop += lines.length * layout.liLineH;
  });

  // Pied de page.
  const footerY = y + layout.footerBoxY;
  setDraw(doc, '#e2e8f0');
  doc.setLineWidth(POSTER.footerBorder);
  doc.line(
    contentX,
    footerY + POSTER.footerBorder / 2,
    contentX + contentW,
    footerY + POSTER.footerBorder / 2,
  );

  const footerContentTop = footerY + POSTER.footerBorder + POSTER.footerPaddingTop;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  setText(doc, '#94a3b8');
  doc.text(
    access.printFooterNote,
    centerX,
    baselineFor(footerContentTop, layout.footerLineH, 6.5),
    { align: 'center' },
  );

  doc.setFont('helvetica', 'bold');
  setText(doc, accent);
  doc.text(
    access.printBrand,
    centerX,
    baselineFor(footerContentTop + layout.footerLineH + 0.5, layout.footerLineH, 6.5),
    { align: 'center' },
  );
}

/**
 * Construit la planche A4 (4 affichettes A6 par page) au format PDF.
 *
 * @param {object} options
 * @param {Array<{access: object, qrDataUrl: string}>} options.posters - Les 4 affichettes de la page, dans l'ordre.
 * @param {number} [options.sheetCount] - Nombre de pages A4 à générer.
 * @returns {Blob} PDF prêt à être prévisualisé ou téléchargé.
 */
export function buildA6SheetPdfBlob({ posters, sheetCount = 1 }) {
  const pages = Math.max(1, Math.min(20, Number(sheetCount) || 1));
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [SHEET.width, SHEET.height],
    compress: true,
  });
  doc.setProperties({
    title: 'Planche A4 — Accès Mobile eM@g et MagTools',
    subject: 'Affichettes A6 Accès Mobile',
    creator: 'eM@g',
  });

  for (let pageIndex = 0; pageIndex < pages; pageIndex += 1) {
    if (pageIndex > 0) {
      doc.addPage([SHEET.width, SHEET.height], 'portrait');
    }
    posters.forEach((poster, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      drawPoster(doc, poster, column * POSTER.width, row * POSTER.height);
    });
  }

  return doc.output('blob');
}

/** Télécharge un Blob PDF via un lien temporaire (sans aperçu iframe natif). */
export function downloadPdfBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
