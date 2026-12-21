import './MobileAccess.css';

import { Check, Copy, Link as LinkIcon, Printer, QrCode, Sparkles } from 'lucide-react';
import QRCode from 'qrcode';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';

import { Button, Input } from '@/design-system';

import logoEmagUrl from '../../assets/logoEmagPrint';
import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';

// Fonctionnalités mobiles affichées dans l'interface et les affichettes
const MOBILE_FEATURES = [
  { icon: '🚛', label: 'Tableau de bord Parc', desc: 'Vue temps réel des véhicules' },
  { icon: '📅', label: 'Planning interactif', desc: 'Réservations et interventions' },
  { icon: '🚗', label: 'Réservations', desc: 'Créer et suivre vos réservations' },
  { icon: '🔧', label: 'Interventions', desc: 'Demander et suivre les maintenances' },
  { icon: '👥', label: 'Personnel', desc: 'Équipe, compétences et coordonnées' },
  { icon: '💬', label: 'Messagerie', desc: 'Conversations en temps réel' },
  { icon: '📦', label: 'Équipements & SAV', desc: 'Équipements, affectations et tickets' },
  { icon: '🛒', label: 'Commandes', desc: 'Bons de commande et devis' },
  { icon: '📱', label: 'QR Code Équipement', desc: 'Scanner pour accès fiche équipement' },
  { icon: '🔔', label: 'Notifications', desc: 'Alertes messages et mises à jour' },
];

const PUBLIC_BASE = import.meta.env.VITE_PUBLIC_URL || 'https://emag.duckdns.org';
const MOBILE_URL = `${PUBLIC_BASE}/#/mobile`;
const MAGTOOLS_URL = 'https://magtools.duckdns.org/';

const POSTER_FORMATS = [
  { id: 'A4', label: 'A4 Portrait', pageSize: 'A4' },
  { id: 'A4-paysage', label: 'A4 Paysage', pageSize: 'A4 landscape' },
  { id: 'A5', label: 'A5', pageSize: 'A5' },
  { id: 'A4-4xA6', label: '4 A6 sur A4', pageSize: 'A4 portrait' },
];

const ACCESS_LINKS = [
  {
    id: 'emag',
    name: 'eM@g',
    subtitle: 'Application mobile eM@g',
    url: MOBILE_URL,
    urlLabel: "URL de l'interface mobile",
    description: 'Planning, réservations, matériel, messagerie et suivi du parc.',
    accent: ACCENT_COLORS.indigo,
    logoUrl: logoEmagUrl,
    printSubtitle: 'Accès mobile',
    printBrand: 'eM@g — Parc, matériel et planning',
    printFeatures: [
      'Planning, réservations et interventions',
      'Parc, matériel et suivi des véhicules',
      'Messagerie, notifications et équipements/SAV',
      'Personnel, commandes et QR équipement',
    ],
  },
  {
    id: 'magtools',
    name: 'MagTools',
    subtitle: 'Outils MagTools',
    url: MAGTOOLS_URL,
    urlLabel: 'URL MagTools',
    description: 'Accès direct au site magtools.duckdns.org.',
    accent: ACCENT_COLORS.cyanDark,
    logoUrl: null,
    printSubtitle: 'Accès MagTools',
    printBrand: 'MagTools — Outils en ligne',
    printFeatures: [
      'Lumière : librairie fixture, pont et patch DMX',
      'Son : Rack Builder',
      'Vidéo : ratio, projection et débit des signaux',
      'Listes de préparation partagées',
    ],
  },
];

const escapeHtml = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function buildA6Poster({ access, qrDataUrl }) {
  const { name, url, accent, logoUrl, printSubtitle, printBrand, printFeatures } = access;
  const logoHtml = logoUrl
    ? `<img src="${logoUrl}" alt="${name}" class="a6-logo" />`
    : `<span class="a6-badge" style="color: ${accent};">✨</span>`;

  return `
    <div class="a6-poster">
      <div class="a6-header" style="border-color: ${accent};">
        ${logoHtml}
        <div class="a6-titles">
          <h1>${name}</h1>
          <p style="color: ${accent};">${printSubtitle}</p>
        </div>
      </div>
      <div class="a6-body">
        <div class="a6-qr-frame" style="border-color: ${accent};">
          <img src="${qrDataUrl}" alt="QR Code ${name}" class="a6-qr-img" />
        </div>
        <p class="a6-scan">Scannez avec votre smartphone</p>
        <div class="a6-url" style="color: ${accent};">${escapeHtml(url)}</div>
        <div class="a6-summary">
          <p class="a6-summary-title">Fonctionnalités</p>
          <ul>${printFeatures.map((feature) => `<li>${escapeHtml(feature)}</li>`).join('')}</ul>
        </div>
      </div>
      <div class="a6-footer">
        <p>Accès réservé aux utilisateurs autorisés</p>
        <p class="a6-brand" style="color: ${accent};">${printBrand}</p>
      </div>
    </div>
  `;
}

function MobileAccess() {
  const [copiedId, setCopiedId] = useState(null);
  const [posterCount, setPosterCount] = useState(1);
  const [posterFormat, setPosterFormat] = useState('A4');

  const copyToClipboard = (url, id) => {
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const isA6Sheet = posterFormat === 'A4-4xA6';
  const selectedFormat = POSTER_FORMATS.find((format) => format.id === posterFormat);

  // ─── Impression affichette ───
  const handlePrintPoster = async () => {
    const pageSize = selectedFormat.pageSize;
    const qrUrls = {};

    await Promise.all(
      ACCESS_LINKS.filter((access) => isA6Sheet || access.id === 'emag').map(async (access) => {
        qrUrls[access.id] = await QRCode.toDataURL(access.url, {
          width: isA6Sheet ? 600 : 400,
          margin: 1,
        });
      }),
    );

    let html;

    if (isA6Sheet) {
      const posterPages = ACCESS_LINKS.map((access) =>
        buildA6Poster({ access, qrDataUrl: qrUrls[access.id] }),
      );
      const sheetContent = [...posterPages, ...posterPages].join('');
      const sheets = Array.from(
        { length: posterCount },
        () => `<div class="a6-sheet">${sheetContent}</div>`,
      ).join('');

      html = `<!DOCTYPE html><html><head>
        <title>Affichettes A6 Accès Mobile eM@g et MagTools</title>
        <style>
          @page { size: ${pageSize}; margin: 0; }
          * { margin: 0; padding: 0; box-sizing: border-box; }
          html, body { width: 210mm; background: white; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .a6-sheet {
            width: 210mm;
            height: 296.8mm;
            display: grid;
            grid-template-columns: repeat(2, 105mm);
            grid-template-rows: repeat(2, 148.4mm);
            overflow: hidden;
            background: white;
            page-break-after: always;
            break-after: page;
          }
          .a6-sheet:last-child { page-break-after: auto; break-after: auto; }
          .a6-poster {
            width: 105mm;
            height: 148.4mm;
            padding: 6mm 5mm 5mm;
            display: flex;
            flex-direction: column;
            background: white;
            color: #1e293b;
            border: 0.2mm dashed #cbd5e1;
            overflow: hidden;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .a6-header {
            display: flex;
            align-items: center;
            gap: 3mm;
            padding-bottom: 2mm;
            border-bottom: 0.7mm solid ${ACCENT_COLORS.indigo};
            margin-bottom: 2.5mm;
          }
          .a6-logo { height: 15mm; width: auto; max-width: 22mm; object-fit: contain; }
          .a6-badge {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 15mm;
            height: 15mm;
            border: 0.5mm solid currentColor;
            border-radius: 3.5mm;
            font-size: 20pt;
            line-height: 1;
            flex-shrink: 0;
          }
          .a6-titles { min-width: 0; }
          .a6-titles h1 {
            font-size: 16pt;
            font-weight: 800;
            line-height: 1.05;
          }
          .a6-titles p { font-size: 8pt; font-weight: 700; margin-top: 1mm; }
          .a6-body {
            flex: 1;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 2.5mm;
            text-align: center;
          }
          .a6-qr-frame {
            border: 0.9mm solid ${ACCENT_COLORS.indigo};
            border-radius: 3mm;
            padding: 2mm;
            background: white;
          }
          .a6-qr-img { width: 50mm; height: 50mm; display: block; }
          .a6-scan { font-size: 8pt; color: #475569; font-weight: 600; }
          .a6-url {
            max-width: 100%;
            padding: 1.2mm 2mm;
            border-radius: 1.5mm;
            background: #f1f5f9;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 7.5pt;
            font-weight: 700;
            line-height: 1.25;
            word-break: break-all;
          }
          .a6-summary {
            width: 100%;
            padding: 1.5mm 2mm;
            border: 0.2mm solid #e2e8f0;
            border-radius: 2mm;
            background: #f8fafc;
            text-align: left;
          }
          .a6-summary-title {
            margin-bottom: 0.8mm;
            font-size: 7pt;
            font-weight: 800;
            color: #1e293b;
            text-transform: uppercase;
            letter-spacing: 0.03em;
          }
          .a6-summary ul { padding-left: 3mm; }
          .a6-summary li {
            margin-top: 0.5mm;
            font-size: 6.5pt;
            line-height: 1.25;
            color: #475569;
          }
          .a6-footer {
            margin-top: 2mm;
            padding-top: 1.5mm;
            border-top: 0.3mm solid #e2e8f0;
            text-align: center;
          }
          .a6-footer p { font-size: 6.5pt; color: #94a3b8; line-height: 1.25; }
          .a6-brand { font-weight: 700; margin-top: 0.5mm; }
        </style>
      </head><body>${sheets}</body></html>`;
    } else {
      const isLandscape = selectedFormat.id === 'A4-paysage';
      const isA5 = selectedFormat.id === 'A5';
      const qrSize = isA5 ? 120 : 180;
      const titleSize = isA5 ? '22pt' : '32pt';
      const subSize = isA5 ? '11pt' : '14pt';
      const featSize = isA5 ? '9pt' : '11pt';
      const featIconSize = isA5 ? '11pt' : '14pt';
      const urlSize = isA5 ? '8pt' : '10pt';

      const featuresHtml = MOBILE_FEATURES.map(
        (f) =>
          `<div class="feat"><span class="feat-icon">${f.icon}</span><div><strong>${f.label}</strong><span class="feat-desc">${f.desc}</span></div></div>`,
      ).join('');

      const posters = Array.from(
        { length: posterCount },
        () => `
        <div class="poster">
          <div class="poster-header">
            <img src="${logoEmagUrl}" alt="eM@g" class="poster-logo" />
            <div class="poster-titles">
              <h1>Accès Mobile eM@g</h1>
              <p class="poster-subtitle">Scannez le QR code pour accéder à l'application</p>
            </div>
          </div>
          <div class="poster-body">
            <div class="poster-qr-section">
              <div class="qr-frame">
                <img src="${qrUrls.emag}" alt="QR Code" class="qr-img" />
              </div>
              <p class="qr-label">Scannez avec votre smartphone</p>
              <div class="url-box">${escapeHtml(MOBILE_URL)}</div>
            </div>
            <div class="poster-features">
              <h2>Fonctionnalités disponibles</h2>
              <div class="features-grid">${featuresHtml}</div>
            </div>
          </div>
          <div class="poster-footer">
            <p>Un compte autorisé est nécessaire pour accéder à l'application.</p>
            <p class="footer-brand">eM@g — Gestion de parc, matériel et planning</p>
          </div>
        </div>
      `,
      ).join('');

      html = `<!DOCTYPE html><html><head>
        <title>Affichette Accès Mobile eM@g</title>
        <style>
          @page { size: ${pageSize}; margin: 0; }
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
          .poster {
            width: 100%; min-height: 100vh; padding: ${isA5 ? '12mm' : '18mm'};
            display: flex; flex-direction: column; page-break-after: always;
            background: white;
          }
          .poster:last-child { page-break-after: auto; }
          .poster-header {
            display: flex; align-items: center; gap: 16px;
            padding-bottom: 14px; border-bottom: 3px solid ${ACCENT_COLORS.indigo};
            margin-bottom: 18px;
          }
          .poster-logo { height: ${isA5 ? '50px' : '72px'}; width: auto; }
          .poster-titles { flex: 1; }
          .poster-titles h1 {
            font-size: ${titleSize}; color: #1e293b; font-weight: 800; line-height: 1.1;
          }
          .poster-subtitle {
            font-size: ${subSize}; color: ${ACCENT_COLORS.indigo}; font-weight: 600; margin-top: 4px;
          }
          .poster-body {
            flex: 1; display: flex; gap: 24px; align-items: flex-start;
            ${isLandscape ? 'flex-direction: row;' : 'flex-direction: column; align-items: center;'}
          }
          .poster-qr-section {
            display: flex; flex-direction: column; align-items: center; gap: 10px;
            ${isLandscape ? 'flex-shrink: 0;' : ''}
          }
          .qr-frame {
            border: 4px solid ${ACCENT_COLORS.indigo}; border-radius: 16px; padding: 12px;
            background: white; box-shadow: 0 4px 20px rgba(99, 102, 241, 0.2);
          }
          .qr-img { width: ${qrSize}px; height: ${qrSize}px; display: block; }
          .qr-label {
            font-size: ${subSize}; color: #475569; font-weight: 600; text-align: center;
          }
          .url-box {
            font-family: monospace; font-size: ${urlSize}; color: ${ACCENT_COLORS.indigo};
            background: #f1f5f9; padding: 6px 14px; border-radius: 8px;
            text-align: center; word-break: break-all; font-weight: 600;
          }
          .poster-features { flex: 1; ${isLandscape ? '' : 'width: 100%;'} }
          .poster-features h2 {
            font-size: ${isA5 ? '13pt' : '16pt'}; color: #1e293b;
            margin-bottom: 12px; padding-bottom: 6px;
            border-bottom: 2px solid #e2e8f0;
          }
          .features-grid {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 8px;
          }
          .feat {
            display: flex; align-items: center; gap: 8px;
            padding: 6px 10px; border-radius: 8px; background: #f8fafc;
            border: 1px solid #e2e8f0;
          }
          .feat-icon { font-size: ${featIconSize}; flex-shrink: 0; }
          .feat strong { display: block; font-size: ${featSize}; color: #1e293b; line-height: 1.2; }
          .feat-desc { font-size: ${isA5 ? '7pt' : '9pt'}; color: ${STATUS_COLORS.neutral}; }
          .poster-footer {
            margin-top: 18px; padding-top: 10px; border-top: 2px solid #e2e8f0;
            text-align: center;
          }
          .poster-footer p { font-size: ${isA5 ? '8pt' : '10pt'}; color: #94a3b8; }
          .footer-brand { font-weight: 700; color: ${ACCENT_COLORS.indigo} !important; margin-top: 4px; }
        </style>
      </head><body>${posters}</body></html>`;
    }

    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:none;';
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument || iframe.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();
    iframe.onload = () => {
      setTimeout(() => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(() => document.body.removeChild(iframe), 1000);
      }, 800);
    };
  };

  return (
    <div className="mobile-access">
      <div className="access-header">
        <div className="header-icon">
          <img src={logoEmagUrl} alt="eM@g" className="access-logo-img" />
        </div>
        <h2>Accès Mobile</h2>
        <p>QR codes, liens et affichettes pour eM@g et MagTools</p>
      </div>

      <div className="access-content">
        {/* QR codes + URL */}
        <section className="access-section">
          <h3>
            <QrCode size={18} /> QR codes d'accès
          </h3>
          <p className="access-section-desc">
            Scannez ou copiez les liens pour accéder à eM@g et à MagTools depuis un smartphone.
          </p>

          <div className="access-cards">
            {ACCESS_LINKS.map((access) => (
              <article
                key={access.id}
                className="access-card"
                style={{ '--access-accent': access.accent }}
              >
                <div className="access-card-header">
                  <div className="access-card-logo">
                    {access.logoUrl ? (
                      <img src={access.logoUrl} alt="" className="access-card-logo-img" />
                    ) : (
                      <Sparkles size={28} aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h3>{access.name}</h3>
                    <p>{access.subtitle}</p>
                  </div>
                </div>

                <div className="qr-container">
                  <QRCodeSVG
                    value={access.url}
                    size={190}
                    level="M"
                    fgColor="#1e293b"
                    aria-label={`QR Code ${access.name}`}
                  />
                </div>

                <p className="qr-instructions">
                  <QrCode size={18} />
                  Scannez ce QR code avec votre smartphone
                </p>

                <div className="url-block">
                  <label>
                    <LinkIcon size={16} />
                    {access.urlLabel}
                  </label>
                  <div className="url-input-group">
                    <Input
                      type="text"
                      value={access.url}
                      readOnly
                      onClick={(e) => e.target.select()}
                      aria-label={`URL ${access.name}`}
                    />
                    <Button
                      variant="ghost"
                      onClick={() => copyToClipboard(access.url, access.id)}
                      className="copy-button"
                      aria-label={`Copier l'URL ${access.name}`}
                    >
                      {copiedId === access.id ? <Check size={20} /> : <Copy size={20} />}
                    </Button>
                  </div>
                  <p className="url-hint">{access.description}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Fonctionnalités */}
        <div className="features-section">
          <h3>Fonctionnalités mobiles eM@g</h3>
          <div className="features-grid-preview">
            {MOBILE_FEATURES.map((f, i) => (
              <div key={i} className="feature-item">
                <span className="feature-icon">{f.icon}</span>
                <div className="feature-text">
                  <strong>{f.label}</strong>
                  <span>{f.desc}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Impression affichettes */}
        <div className="poster-section">
          <h3>
            <Printer size={18} /> Imprimer des affichettes
          </h3>
          <p className="poster-desc">
            Imprimez une affichette eM@g en A4 ou A5, ou une planche A4 avec 4 affichettes A6 : 2
            accès eM@g et 2 accès MagTools.
          </p>

          <div className="poster-options">
            <div className="poster-option-group">
              <label>Format</label>
              <div className="poster-format-btns">
                {POSTER_FORMATS.map((f) => (
                  <Button
                    variant="ghost"
                    key={f.id}
                    className={`poster-format-btn ${posterFormat === f.id ? 'active' : ''}`}
                    onClick={() => setPosterFormat(f.id)}
                  >
                    {f.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="poster-option-group">
              <label>{isA6Sheet ? 'Pages A4' : 'Quantité'}</label>
              <Input
                type="number"
                min={1}
                max={20}
                value={posterCount}
                onChange={(e) =>
                  setPosterCount(Math.max(1, Math.min(20, parseInt(e.target.value) || 1)))
                }
                className="poster-qty-input"
              />
            </div>
          </div>

          {isA6Sheet && (
            <p className="poster-format-hint">
              Chaque page A4 contient 4 affichettes A6 : 2 accès eM@g et 2 accès MagTools.
            </p>
          )}

          <Button variant="ghost" className="poster-print-btn" onClick={handlePrintPoster}>
            <Printer size={18} />
            {isA6Sheet
              ? `Imprimer ${posterCount} page${posterCount > 1 ? 's' : ''} A4 (4 A6 : 2 eM@g + 2 MagTools)`
              : `Imprimer ${posterCount} affichette${posterCount > 1 ? 's' : ''} (${selectedFormat.label})`}
          </Button>
        </div>

        <div className="access-info">
          <p>
            <strong>Note :</strong> Les utilisateurs doivent disposer d'un compte autorisé pour
            accéder à l'interface mobile. Gérez les accès dans l'onglet "Utilisateurs".
          </p>
        </div>
      </div>
    </div>
  );
}

export default MobileAccess;
