/**
 * Générateur PDF minimal pour le récapitulatif des accès et le guide
 * d'accès des collaborateurs.
 *
 * A4 paysage, deux polices Type1 standard (Helvetica / Helvetica-Bold) avec
 * l'encodage WinAnsi : les accents français sont donc rendus correctement sans
 * embarquer de police. Le document est volontairement autonome : la console
 * n'installe rien et le PDF s'ouvre/part directement à l'impression. Les QR
 * codes sont dessinés en carrés noirs, sans image.
 */
import { qrMatrix } from './qr.js'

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
    // Un tableau de liens par page : ils deviennent des annotations PDF.
    this.pageLinks = [];
    this.links = [];
  }

  addPage() {
    this.page = [];
    this.links = [];
    this.pages.push(this.page);
    this.pageLinks.push(this.links);
    return this.page;
  }

  /** Texte cliquable : le rectangle du lien couvre le texte affiché. */
  link(value, x, y, options = {}) {
    const { url, size = 9, bold = false } = options;
    this.text(value, x, y, options);
    const shown = options.maxWidth
      ? fit(value, size, options.maxWidth, bold)
      : String(value ?? '');
    this.links.push({
      x: Number(x.toFixed(2)),
      y: Number((y - 2).toFixed(2)),
      width: Number(approxWidth(shown, size, bold).toFixed(2)),
      height: size + 3,
      url: String(url || value || ''),
    });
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

function buildPdf(pages, pageLinks = []) {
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

  // Les annotations de lien viennent après les pages : on réserve leurs numéros
  // avant d'écrire les objets de page, qui doivent les citer.
  let nextId = 5 + pages.length * 2;
  const annotationIds = pages.map((_, index) =>
    (pageLinks[index] || []).map(() => {
      const id = nextId;
      nextId += 1;
      return id;
    }),
  );

  pages.forEach((commands, index) => {
    const pageId = 5 + index * 2;
    const contentId = pageId + 1;
    const content = commands.join('\n');
    const refs = annotationIds[index].map((id) => `${id} 0 R`).join(' ');
    setObject(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R` +
        (refs ? ` /Annots [${refs}]` : '') +
        ' >>',
    );
    setObject(
      contentId,
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    );
    (pageLinks[index] || []).forEach((link, position) => {
      setObject(
        annotationIds[index][position],
        `<< /Type /Annot /Subtype /Link /Rect [${link.x} ${link.y} ` +
          `${(link.x + link.width).toFixed(2)} ${(link.y + link.height).toFixed(2)}] ` +
          `/Border [0 0 0] /A << /S /URI /URI (${escapePdf(link.url)}) >> >>`,
      );
    });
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

  return buildPdf(doc.pages, doc.pageLinks);
}

/* ─────────────────── guide d'accès (document aux collaborateurs) ──────────── */

function wrapLines(text, size, maxWidth, bold = false) {
  const lines = [];
  let current = '';
  for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    const next = current ? `${current} ${word}` : word;
    if (current && approxWidth(next, size, bold) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Dessine une matrice QR en carrés noirs ; `y` est le bas du carré. */
function drawQr(doc, matrix, x, y, box) {
  doc.rect(x, y, box, box, '1 1 1');
  const cell = box / matrix.size;
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (!matrix.data[row * matrix.size + col]) continue;
      doc.rect(
        (x + col * cell).toFixed(2),
        (y + (matrix.size - 1 - row) * cell).toFixed(2),
        (cell + 0.25).toFixed(2),
        (cell + 0.25).toFixed(2),
        '0 0 0',
      );
    }
  }
}

/** Étapes, dans l'ordre d'affichage, pour les collaborateurs. */
function guideBlocks({ prodUrl, caUrl }) {
  return [
    { type: 'title', text: 'Avant de commencer : le Wi-Fi' },
    { type: 'bullet', text: 'Connectez l’appareil au Wi-Fi « Mag Scene UBIQUITI ».' },
    { type: 'bullet', text: 'Mot de passe : Mag2456@' },
    {
      type: 'bullet',
      text: 'N’utilisez pas le réseau « wifi Mag Scene » : le serveur n’y répond pas.',
    },
    { type: 'title', text: '1 · Depuis un ordinateur' },
    { type: 'bullet', text: 'Ouvrez Chrome, Safari, Edge ou Firefox.' },
    { type: 'bullet', text: 'Tapez l’adresse ci-dessous dans la barre du navigateur.' },
    { type: 'url', text: prodUrl },
    {
      type: 'bullet',
      text: 'Si le navigateur signale un problème de sécurité, installez le certificat (point 3).',
    },
    { type: 'bullet', text: 'Connectez-vous avec le compte donné par votre responsable.' },
    { type: 'title', text: '2 · Depuis un téléphone ou une tablette' },
    {
      type: 'bullet',
      text: 'Installez d’abord le certificat (point 3) : sans lui, la page reste bloquée.',
    },
    { type: 'bullet', text: 'Ouvrez l’appareil photo et scannez le QR « Mobile ».' },
    { type: 'bullet', text: 'Connectez-vous avec le même compte.' },
    {
      type: 'bullet',
      text: 'Raccourci d’écran d’accueil : créez-le après le certificat, puis connectez-vous dedans une fois.',
    },
    { type: 'title', text: '3 · Installer le certificat (une fois par appareil)' },
    { type: 'bullet', text: 'Ouvrez cette page, ou scannez le QR « Certificat » :' },
    { type: 'url', text: caUrl },
    {
      type: 'bullet',
      text: 'macOS : double-clic sur le fichier, ajoutez-le au trousseau « Système », puis « Toujours approuver ».',
    },
    {
      type: 'bullet',
      text: 'Windows : double-clic, Installer, puis choisissez « Autorités de certification racines de confiance ».',
    },
    {
      type: 'bullet',
      text: 'iPhone et iPad : ouvrez la page dans Safari, Autoriser, puis Réglages › Profil téléchargé › Installer. Ensuite Réglages › Général › Informations › Réglages de confiance › activez « Caddy Local Authority … ». Sans cette activation, le certificat est redemandé.',
    },
    {
      type: 'bullet',
      text: 'Android : Paramètres › Sécurité › Installer un certificat › Certificat d’AC.',
    },
    { type: 'title', text: 'En cas de problème' },
    { type: 'bullet', text: 'Vérifiez le Wi-Fi, puis scannez le QR : il évite les fautes de frappe.' },
    { type: 'bullet', text: 'Si le site ne répond pas, demandez l’adresse IP du serveur à votre responsable.' },
  ];
}

export function buildGuidePdf(
  config,
  { generatedAt = new Date(), prodUrl, mobileUrl, caUrl } = {},
) {
  const doc = new Doc();
  doc.addPage();

  const stamp = generatedAt.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  doc.rect(0, PAGE_HEIGHT - 88, PAGE_WIDTH, 88, '0.055 0.1 0.15');
  doc.text('eM@g — guide d’accès', MARGIN, PAGE_HEIGHT - 42, {
    size: 22,
    bold: true,
    color: '1 1 1',
  });
  doc.text('Ordinateur, téléphone, certificat : la marche à suivre.', MARGIN, PAGE_HEIGHT - 64, {
    size: 11,
    color: '0.88 0.93 0.98',
  });
  doc.text(`Document généré le ${stamp}`, MARGIN, PAGE_HEIGHT - 80, {
    size: 8.5,
    color: '0.72 0.8 0.88',
  });

  const left = MARGIN;
  const width = 520;
  const qrX = 610;

  // QR codes et repères, sur la première page uniquement.
  doc.text('Mobile (téléphone, tablette)', qrX, PAGE_HEIGHT - 116, { size: 10, bold: true });
  drawQr(doc, qrMatrix(mobileUrl), qrX, PAGE_HEIGHT - 268, 142);
  doc.link(mobileUrl, qrX, PAGE_HEIGHT - 280, {
    size: 8,
    color: '0.1 0.3 0.55',
    maxWidth: 220,
  });

  doc.text('Certificat du serveur', qrX, PAGE_HEIGHT - 316, { size: 10, bold: true });
  drawQr(doc, qrMatrix(caUrl), qrX, PAGE_HEIGHT - 452, 126);
  doc.link(caUrl, qrX, PAGE_HEIGHT - 464, {
    size: 8,
    color: '0.1 0.3 0.55',
    maxWidth: 220,
  });

  // Colonne de gauche : les étapes, avec pagination automatique.
  let y = PAGE_HEIGHT - 112;
  for (const block of guideBlocks({ prodUrl, caUrl })) {
    if (block.type === 'title') {
      if (y < 96) {
        doc.addPage();
        y = pageHeading(doc, 'suite du guide');
      }
      y -= 5;
      doc.text(block.text, left, y, { size: 11.5, bold: true });
      y -= 14;
      continue;
    }
    if (block.type === 'url') {
      if (y < 62) {
        doc.addPage();
        y = pageHeading(doc, 'suite du guide');
      }
      const boxWidth = Math.min(width, approxWidth(block.text, 11, true) + 18);
      doc.rect(left, y - 8, boxWidth, 20, '0.93 0.96 1');
      doc.link(block.text, left + 8, y, { size: 11, bold: true, color: '0.08 0.24 0.45' });
      y -= 25;
      continue;
    }
    for (const line of wrapLines(`• ${block.text}`, 9, width)) {
      if (y < 62) {
        doc.addPage();
        y = pageHeading(doc, 'suite du guide');
      }
      doc.text(line, left + 2, y, { size: 9, color: '0.24 0.3 0.38' });
      y -= 12;
    }
    y -= 2;
  }

  doc.pages.forEach((commands, index) => {
    commands.push(
      `BT 0.45 0.5 0.57 rg /F1 8 Tf 1 0 0 1 ${MARGIN} 22 Tm (eM@g — guide d’accès · page ${index + 1}/${doc.pages.length}) Tj ET`,
    );
    const right = `${config.publicHost} · ${stamp}`;
    const x = PAGE_WIDTH - MARGIN - approxWidth(right, 8, false);
    commands.push(
      `BT 0.45 0.5 0.57 rg /F1 8 Tf 1 0 0 1 ${x.toFixed(2)} 22 Tm (${escapePdf(right)}) Tj ET`,
    );
  });

  return buildPdf(doc.pages, doc.pageLinks);
}
