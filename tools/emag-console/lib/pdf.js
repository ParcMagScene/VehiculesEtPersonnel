/**
 * Générateur PDF minimal (sans dépendance) pour le récapitulatif des accès.
 *
 * A4 paysage, deux polices Type1 standard (Helvetica / Helvetica-Bold) avec
 * l'encodage WinAnsi : les accents français sont donc rendus correctement sans
 * embarquer de police. Le document est volontairement autonome : la console
 * n'installe rien et le PDF s'ouvre/part directement à l'impression.
 */

const PAGE_WIDTH = 842;
const PAGE_HEIGHT = 595;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const TABLE_BOTTOM = 58;

const COLUMNS = [
  { key: 'service', label: 'Service', width: 160 },
  { key: 'address', label: 'Adresse', width: 190 },
  { key: 'port', label: 'Port', width: 30 },
  { key: 'protocol', label: 'Protocole', width: 66 },
  { key: 'bind', label: 'Écoute', width: 70 },
  { key: 'exposure', label: 'Exposition', width: 56 },
  { key: 'rule', label: 'Règle pare-feu conseillée', width: 190 },
];

// WinAnsi diffère de Latin-1 sur la plage 0x80–0x9F : on mappe les caractères
// typographiques usuels, le reste de Latin-1 est déjà identique.
const WIN_ANSI_SPECIAL = {
  '€': 0x80,
  '‚': 0x82,
  ƒ: 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  ˆ: 0x88,
  '‰': 0x89,
  Š: 0x8a,
  '‹': 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  š: 0x9a,
  '›': 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
};

// Caractères hors WinAnsi mais fréquents dans les libellés : substitution
// lisible plutôt qu'un « ? ».
const ASCII_FALLBACK = {
  '→': '->',
  '←': '<-',
  '⇄': '<->',
  '≤': '<=',
  '≥': '>=',
  '×': 'x',
  '−': '-',
  '\u00a0': ' ',
};

function toLatin1(text) {
  let out = '';
  for (const char of String(text ?? '')) {
    const code = char.codePointAt(0);
    if (code === 10 || code === 13) {
      out += ' ';
    } else if (ASCII_FALLBACK[char] !== undefined) {
      out += ASCII_FALLBACK[char];
    } else if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) {
      out += char;
    } else if (WIN_ANSI_SPECIAL[char] !== undefined) {
      out += String.fromCharCode(WIN_ANSI_SPECIAL[char]);
    } else {
      out += '?';
    }
  }
  return out;
}

function escapePdf(text) {
  return toLatin1(text)
    .replace(/[\\()]/g, (match) => `\\${match}`)
    .replace(/[\x80-\xff]/g, (char) => `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`);
}

function approxWidth(text, size, bold) {
  return String(text ?? '').length * size * (bold ? 0.56 : 0.5);
}

function fit(text, size, maxWidth, bold) {
  const value = String(text ?? '');
  const perChar = size * (bold ? 0.56 : 0.5);
  const max = Math.max(4, Math.floor(maxWidth / perChar));
  return value.length <= max ? value : `${value.slice(0, max - 3).trimEnd()}...`;
}

class Doc {
  constructor() {
    this.pages = [];
    this.page = [];
  }

  addPage() {
    this.page = [];
    this.pages.push(this.page);
    return this.page;
  }

  rect(x, y, width, height, color) {
    this.page.push(`${color} rg ${x} ${y} ${width} ${height} re f`);
  }

  rule(x1, y1, x2, y2, color = '0.84 0.88 0.93') {
    this.page.push(`${color} RG 0.5 w ${x1} ${y1} m ${x2} ${y2} l S`);
  }

  text(value, x, y, options = {}) {
    const { size = 9, bold = false, color = '0.11 0.15 0.2', maxWidth, align = 'left' } = options;
    let text = String(value ?? '');
    if (maxWidth) {
      text = fit(text, size, maxWidth, bold);
    }
    let px = x;
    if (align === 'right' && maxWidth) {
      px = x + maxWidth - Math.min(maxWidth, approxWidth(text, size, bold));
    }
    this.page.push(
      `BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 1 ${px.toFixed(2)} ${y.toFixed(
        2,
      )} Tm (${escapePdf(text)}) Tj ET`,
    );
  }
}

function tableHeader(doc, y) {
  doc.rect(MARGIN, y - 20, CONTENT_WIDTH, 20, '0.94 0.96 0.98');
  let x = MARGIN + 6;
  for (const column of COLUMNS) {
    doc.text(column.label, x, y - 14, { size: 8, bold: true, maxWidth: column.width - 10 });
    x += column.width;
  }
  doc.rule(MARGIN, y - 20, MARGIN + CONTENT_WIDTH, y - 20);
  return y - 20;
}

function drawRow(doc, row, y, index) {
  if (index % 2 === 1) doc.rect(MARGIN, y - 20, CONTENT_WIDTH, 20, '0.975 0.98 0.99');
  let x = MARGIN + 6;
  for (const column of COLUMNS) {
    const value = column.key === 'port' ? String(row.port) : row[column.key];
    doc.text(value, x, y - 14, {
      size: 8.5,
      bold: column.key === 'service',
      maxWidth: column.width - 10,
    });
    x += column.width;
  }
  doc.rule(MARGIN, y - 20, MARGIN + CONTENT_WIDTH, y - 20);
  return y - 20;
}

function section(doc, title, lines, y) {
  if (y < TABLE_BOTTOM + 90) {
    doc.addPage();
    y = pageHeading(doc, 'Suite');
  }
  doc.text(title, MARGIN, y - 12, { size: 11, bold: true });
  y -= 28;
  for (const line of lines) {
    if (y < TABLE_BOTTOM + 16) {
      doc.addPage();
      y = pageHeading(doc, 'Suite');
    }
    doc.text(`• ${line}`, MARGIN + 4, y, {
      size: 8.5,
      color: '0.24 0.3 0.38',
      maxWidth: CONTENT_WIDTH - 12,
    });
    y -= 14;
  }
  return y - 8;
}

/** Bandeau de première page (titre + méta). Renvoie l'ordonnée de départ. */
function cover(doc, config, generatedAt) {
  doc.rect(0, PAGE_HEIGHT - 96, PAGE_WIDTH, 96, '0.055 0.1 0.15');
  doc.text('eM@g', MARGIN, PAGE_HEIGHT - 44, { size: 22, bold: true, color: '1 1 1' });
  doc.text('Récapitulatif des accès réseau — pare-feu', MARGIN, PAGE_HEIGHT - 66, {
    size: 12,
    color: '0.88 0.93 0.98',
  });
  doc.text(`Généré le ${generatedAt}`, MARGIN, PAGE_HEIGHT - 84, {
    size: 8.5,
    color: '0.72 0.8 0.88',
  });
  let y = PAGE_HEIGHT - 120;
  doc.text(`Nom public : ${config.publicHost}   ·   Nom LAN : ${config.lanHost}`, MARGIN, y, {
    size: 9,
  });
  y -= 15;
  doc.text(
    `Serveur : ${config.serverUser}@${config.serverHost}:${config.ports.ssh}   ·   Console : 127.0.0.1:${config.consolePort}`,
    MARGIN,
    y,
    { size: 9 },
  );
  y -= 15;
  doc.text(
    'Seuls les ports DEV et la console sont modifiables dans la console ; les ports PROD/infrastructure y sont en lecture seule et se règlent dans pm2, Caddy, mediamtx.yml et macOS.',
    MARGIN,
    y,
    { size: 8, color: '0.42 0.47 0.54', maxWidth: CONTENT_WIDTH },
  );
  return y - 18;
}

/** En-tête compact des pages suivantes. */
function pageHeading(doc, suffix) {
  doc.rect(0, PAGE_HEIGHT - 54, PAGE_WIDTH, 54, '0.055 0.1 0.15');
  doc.text(`eM@g — accès réseau (${suffix})`, MARGIN, PAGE_HEIGHT - 32, {
    size: 11,
    bold: true,
    color: '1 1 1',
  });
  return PAGE_HEIGHT - 74;
}

function buildPdf(pages) {
  const objects = [];
  const setObject = (id, body) => {
    objects[id] = body;
  };

  // 1 = catalogue, 2 = pages, 3 = Helvetica, 4 = Helvetica-Bold,
  // puis un objet page + un objet flux par page.
  const pageIds = pages.map((_, index) => 5 + index * 2);
  setObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  setObject(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  );
  setObject(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  setObject(
    4,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );

  pages.forEach((commands, index) => {
    const pageId = 5 + index * 2;
    const contentId = pageId + 1;
    const content = commands.join('\n');
    setObject(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    setObject(
      contentId,
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    );
  });

  const maxId = objects.length - 1;
  const chunks = [];
  let offset = 0;
  const push = (value) => {
    const buffer = Buffer.from(value, 'latin1');
    chunks.push(buffer);
    offset += buffer.length;
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [];
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = offset;
    push(`${id} 0 obj\n${objects[id]}\nendobj\n`);
  }
  const xrefOffset = offset;
  let xref = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1) {
    xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  push(xref);
  push(`trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

export function buildAccessPdf(config, access, { generatedAt = new Date(), links = [] } = {}) {
  const doc = new Doc();
  doc.addPage();

  const stamp = generatedAt.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  let y = cover(doc, config, stamp);
  y = tableHeader(doc, y);

  access.forEach((row, index) => {
    if (y - 20 < TABLE_BOTTOM) {
      doc.addPage();
      y = pageHeading(doc, 'suite');
      y = tableHeader(doc, y);
    }
    y = drawRow(doc, row, y, index);
  });

  // Liste des accès prêts à ouvrir/copier : c'est la partie « accès » du
  // document, celle qu'on imprime ou transmet.
  const accessLines = (links || [])
    .map((link) => {
      const target = link?.url || link?.value || '';
      return target ? `${link.label} : ${target}` : '';
    })
    .filter(Boolean);
  if (accessLines.length) {
    y -= 20;
    y = section(doc, 'Accès et adresses', accessLines, y);
  }

  y -= 20;
  y = section(
    doc,
    'Règles pare-feu recommandées',
    [
      'Box / routeur : ne rediriger que 80/tcp et 443/tcp vers le mini (Caddy gère le TLS).',
      'macOS : le pare-feu (Réglages → Réseau) filtre par application ; pour des règles par port, utiliser pf (/etc/pf.conf).',
      `Depuis le WAN, refuser : ${[
        config.ports.prodHttpApi,
        config.ports.prodHttpsApi,
        config.ports.tvLegacy,
        config.ports.devWeb,
        config.ports.devApi,
        config.consolePort,
        config.ports.mediaRtsp,
        config.ports.mediaWebrtc,
        config.ports.mediaApi,
      ].join(', ')}.`,
      `Loopback uniquement (aucune règle nécessaire) : ${config.ports.prodFront}, ${config.consolePort}, ${config.ports.mediaApi}, ${config.ports.mediaRtsp}.`,
      `LAN / VPN : ${config.ports.ssh} (SSH), ${config.ports.devWeb}/${config.ports.devApi} (DEV), ${config.ports.mediaWebrtc} (WHEP), ${config.ports.prodHttpApi}/${config.ports.prodHttpsApi} (API PROD en direct si voulu).`,
      'Avec Tailscale, supprimer la redirection 80/443 et n’ouvrir les ports qu’au tailnet.',
    ],
    y,
  );

  y = section(
    doc,
    'Sorties Internet nécessaires',
    [
      '443/tcp : API Google, mises à jour et services externes (le HTTPS local ne sort pas).',
      '587/tcp (ou 465) : envoi des e-mails (SMTP).',
      '554/tcp vers les NVR/caméras : flux RTSP des caméras.',
      '123/udp : synchronisation NTP.',
    ],
    y,
  );

  y = section(
    doc,
    'Modifier un port',
    [
      `Console et DEV : console → Configuration → Ports, puis « Enregistrer » et redémarrer DEV (ports ${config.ports.devWeb}/${config.ports.devApi}) ; le port de la console s'applique à son prochain démarrage.`,
      `PROD : apps/api/ecosystem.config.cjs (API ${config.ports.prodHttpApi}/${config.ports.prodHttpsApi}, preview ${config.ports.prodFront}) puis pm2 restart --update-env, et reverse_proxy localhost:${config.ports.prodFront} dans le Caddyfile.`,
      'Médias : mediamtx.yml (rtsp, webrtc, api), puis pm2 restart mediamtx.',
      'SSH : macOS → Réglages → Partage → Connexion à distance.',
      'Ces ports PROD/infrastructure sont en lecture seule dans la console : toute modification se fait à la source indiquée, puis on régénère ce PDF.',
    ],
    y,
  );

  // Pied de page (le nombre total de pages n'est connu qu'ici).
  doc.pages.forEach((commands, index) => {
    commands.push(
      `BT 0.45 0.5 0.57 rg /F1 8 Tf 1 0 0 1 ${MARGIN} 22 Tm (eM@g — récapitulatif des accès réseau · page ${index + 1}/${doc.pages.length}) Tj ET`,
    );
    const right = `Généré le ${stamp}`;
    const x = PAGE_WIDTH - MARGIN - approxWidth(right, 8, false);
    commands.push(
      `BT 0.45 0.5 0.57 rg /F1 8 Tf 1 0 0 1 ${x.toFixed(2)} 22 Tm (${escapePdf(right)}) Tj ET`,
    );
  });

  return buildPdf(doc.pages);
}
