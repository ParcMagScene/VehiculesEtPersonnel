import './MobileAccess.css';

import {
  Check,
  Copy,
  Download,
  Eye,
  Link as LinkIcon,
  Loader2,
  Mail,
  Printer,
  QrCode,
  Sparkles,
} from 'lucide-react';
import QRCode from 'qrcode';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';

import { Button, Input } from '@/design-system';

import logoEmagUrl from '../../assets/logoEmagPrint';
import { buildAccessLinks } from '../../constants/accessLinks';
import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import { usePrintPreview } from '../ui/PrintPreviewProvider';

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

const ACCESS_LINKS_CONFIG = buildAccessLinks(import.meta.env.VITE_PUBLIC_URL);
const MOBILE_URL = ACCESS_LINKS_CONFIG.mobileUrl;
const DESKTOP_URL = ACCESS_LINKS_CONFIG.desktopUrl;
const MAGTOOLS_URL = ACCESS_LINKS_CONFIG.magtoolsUrl;
const EMAIL_LOGO_URL = ACCESS_LINKS_CONFIG.emailLogoUrl;

const PUBLIC_LOGOS_BASE = `${ACCESS_LINKS_CONFIG.publicBase}/Logos/`;
// Aperçu et impression : images servies par l'application elle-même (même
// origine), pour qu'elles s'affichent aussi depuis le réseau local. Le HTML
// copié ou téléchargé garde les URL publiques pour les destinataires du mail.
const toPreviewHtml = (html) =>
  html.replaceAll(PUBLIC_LOGOS_BASE, `${import.meta.env.BASE_URL}Logos/`);

const POSTER_FORMATS = [
  { id: 'A4', label: 'A4 Portrait', pageSize: 'A4' },
  { id: 'A4-paysage', label: 'A4 Paysage', pageSize: 'A4 landscape' },
  { id: 'A5', label: 'A5', pageSize: 'A5' },
  { id: 'A4-4xA6', label: '4 A6 sur A4', pageSize: 'A4 portrait' },
];

const A6_DISTRIBUTIONS = [
  {
    id: '2-2',
    label: '2 eM@g + 2 MagTools',
    order: ['emag', 'magtools', 'emag', 'magtools'],
  },
  {
    id: '4-0',
    label: '4 eM@g',
    order: ['emag', 'emag', 'emag', 'emag'],
  },
  {
    id: '3-1',
    label: '3 eM@g + 1 MagTools',
    order: ['emag', 'emag', 'emag', 'magtools'],
  },
  {
    id: '1-3',
    label: '1 eM@g + 3 MagTools',
    order: ['emag', 'magtools', 'magtools', 'magtools'],
  },
  {
    id: '0-4',
    label: '4 MagTools',
    order: ['magtools', 'magtools', 'magtools', 'magtools'],
  },
];

const MAGTOOLS_ADMIN_RULE =
  "le code administrateur sert uniquement à l'accès admin et les codes des listes aux listes enregistrées.";
const MAGTOOLS_ADMIN_RULE_CAPITALIZED = `${MAGTOOLS_ADMIN_RULE.charAt(0).toUpperCase()}${MAGTOOLS_ADMIN_RULE.slice(1)}`;

const ACCESS_LINKS = [
  {
    id: 'emag',
    name: 'eM@g',
    subtitle: 'Application mobile eM@g',
    url: MOBILE_URL,
    desktopUrl: DESKTOP_URL,
    emailQrUrl: ACCESS_LINKS_CONFIG.qr.emag.hostedUrl,
    urlLabel: "URL de l'interface mobile",
    description: 'Planning, réservations, matériel, messagerie et suivi du parc.',
    accent: ACCENT_COLORS.indigo,
    logoUrl: logoEmagUrl,
    printSubtitle: 'Accès mobile',
    printBrand: 'eM@g — Parc, matériel et planning',
    printFooterNote: 'Accès réservé aux utilisateurs autorisés',
    printFeatures: [
      'Planning, réservations et interventions',
      'Parc, matériel et suivi des véhicules',
      'Messagerie, notifications et équipements/SAV',
      'Personnel, commandes et QR équipement',
    ],
    posterTitle: 'Accès Mobile eM@g',
    posterSubtitle: "Scannez le QR code pour accéder à l'application",
    posterFooter: "Un compte autorisé est nécessaire pour accéder à l'application.",
    posterFooterBrand: 'eM@g — Gestion de parc, matériel et planning',
    posterFeatures: MOBILE_FEATURES,
  },
  {
    id: 'magtools',
    name: 'MagTools',
    subtitle: 'Outils MagTools',
    url: MAGTOOLS_URL,
    desktopUrl: MAGTOOLS_URL,
    emailQrUrl: ACCESS_LINKS_CONFIG.qr.magtools.hostedUrl,
    urlLabel: 'URL MagTools',
    description: 'Accès direct sans compte au site magtools.duckdns.org.',
    accent: ACCENT_COLORS.cyanDark,
    logoUrl: null,
    printSubtitle: 'Accès MagTools',
    printBrand: 'MagTools — Outils en ligne',
    printFooterNote: 'Accès sans compte — code administrateur et codes des listes',
    printFeatures: [
      'Lumière : librairie fixture, pont et patch DMX',
      'Son : Rack Builder',
      'Vidéo : ratio, projection et débit des signaux',
      'Listes de préparation partagées',
    ],
    posterTitle: 'Accès MagTools',
    posterSubtitle: 'Scannez le QR code pour accéder aux outils en ligne',
    posterFooter: `Accès direct sans compte utilisateur. ${MAGTOOLS_ADMIN_RULE_CAPITALIZED}`,
    posterFooterBrand: 'MagTools — Outils en ligne',
    posterFeatures: [
      { icon: '💡', label: 'Lumière', desc: 'Librairie fixture, pont et patch DMX' },
      { icon: '🔊', label: 'Son', desc: 'Rack Builder' },
      { icon: '🎥', label: 'Vidéo', desc: 'Ratio, projection et débit des signaux' },
      { icon: '📋', label: 'Préparations', desc: 'Listes de préparation partagées' },
    ],
  },
];

const escapeHtml = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const escapeAttr = (value) => escapeHtml(value).replaceAll('"', '&quot;');

const loadQrUrls = async (accesses, width) => {
  const entries = await Promise.all(
    accesses.map(async (access) => [
      access.id,
      await QRCode.toDataURL(access.url, { width, margin: 1 }),
    ]),
  );
  return Object.fromEntries(entries);
};

function buildA6Poster({ access, qrDataUrl }) {
  const { name, url, accent, logoUrl, printSubtitle, printBrand, printFooterNote, printFeatures } =
    access;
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
        <p>${escapeHtml(printFooterNote)}</p>
        <p class="a6-brand" style="color: ${accent};">${printBrand}</p>
      </div>
    </div>
  `;
}

function buildA6SheetHtml({ pageSize, posters, posterCount }) {
  const sheetContent = posters.map((poster) => buildA6Poster(poster)).join('');
  const sheets = Array.from(
    { length: posterCount },
    () => `<div class="a6-sheet">${sheetContent}</div>`,
  ).join('');

  return `<!DOCTYPE html><html><head>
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
}

function buildCollaboratorEmailHtml() {
  const emagAccess = ACCESS_LINKS.find((access) => access.id === 'emag');
  const magtoolsAccess = ACCESS_LINKS.find((access) => access.id === 'magtools');
  const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif";
  const emagAccent = emagAccess.accent;
  const magtoolsAccent = magtoolsAccess.accent;
  const buildAccessCard = ({ access, accent, title, description, buttonLabel }) => `
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="access-card" bgcolor="#f8fafc" style="width:100%;background-color:#f8fafc;border:1px solid #e2e8f0;border-top:3px solid ${accent};border-radius:10px;border-collapse:separate;">
                            <tr>
                              <td class="access-card-inner" style="padding:16px;font-family:${font};color:#1e293b;">
                                <h3 class="access-card-title" style="margin:0 0 4px;font-family:${font};font-size:16px;line-height:1.3;font-weight:700;color:#1e293b;">${escapeHtml(title)}</h3>
                                <p style="margin:0 0 12px;font-family:${font};font-size:13px;line-height:1.5;color:#475569;">${escapeHtml(description)}</p>
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" class="access-qr-table" style="margin:0 auto 10px;border-collapse:separate;">
                                  <tr>
                                    <td class="access-qr-frame" align="center" bgcolor="#ffffff" style="padding:6px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;">
                                      <img src="${escapeAttr(access.emailQrUrl)}" alt="QR code ${escapeAttr(title)}" width="104" height="104" class="access-qr" style="display:block;width:104px;height:104px;border:0;" />
                                    </td>
                                  </tr>
                                </table>
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
                                  <tr>
                                    <td bgcolor="${accent}" style="border-radius:7px;background-color:${accent};">
                                      <a class="access-button" href="${escapeAttr(access.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:9px 14px;border-radius:7px;background-color:${accent};color:#ffffff;font-family:${font};font-size:13px;font-weight:700;text-decoration:none;">${escapeHtml(buttonLabel)}</a>
                                    </td>
                                  </tr>
                                </table>
                                <div class="access-url" style="margin-top:9px;font-family:${font};font-size:11px;line-height:1.4;color:#475569;word-break:break-all;">${escapeHtml(access.url)}</div>
                              </td>
                            </tr>
                          </table>`;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <title>Accès eM@g et MagTools sur mobile et ordinateur — message aux collaborateurs</title>
  <style>
    @media print {
      @page { size: A4 portrait; margin: 10mm; }
      html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; }
      body { font-size: 12px !important; line-height: 1.4 !important; }
      .email-outer { padding: 0 !important; background: #ffffff !important; }
      .email-shell { width: 100% !important; max-width: none !important; border: 0 !important; border-radius: 0 !important; }
      .email-header { padding: 12px 20px 10px !important; }
      .email-logo { height: 38px !important; width: 48px !important; }
      .email-title { font-size: 18px !important; }
      .email-kicker { font-size: 9px !important; margin-top: 3px !important; }
      .email-content { padding: 10px 18px !important; }
      .email-subject-wrap { padding-bottom: 9px !important; }
      .email-subject td { padding: 7px 10px !important; font-size: 11.5px !important; }
      .email-paragraph { padding-bottom: 6px !important; font-size: 12px !important; }
      .email-paragraph-last { padding-bottom: 0 !important; }
      .email-section-title-cell { padding: 10px 0 6px 0 !important; }
      .email-section-title { font-size: 13.5px !important; }
      .access-card-inner { padding: 11px !important; }
      .access-card-title { font-size: 13.5px !important; }
      .access-card p { margin-bottom: 6px !important; font-size: 11.5px !important; }
      .access-qr-table { margin-bottom: 6px !important; }
      .access-qr-frame { padding: 4px !important; }
      .access-qr { width: 80px !important; height: 80px !important; }
      .access-button { padding: 6px 11px !important; font-size: 11.5px !important; }
      .access-url { margin-top: 5px !important; font-size: 9.5px !important; }
      .desktop-access-inner { padding: 8px 10px !important; }
      .desktop-access p { margin-bottom: 4px !important; font-size: 11.5px !important; }
      .desktop-access-last { margin-bottom: 0 !important; }
      .steps, .tips { font-size: 11.5px !important; }
      .steps li { margin-bottom: 3px !important; }
      .tips { padding: 8px 10px 8px 24px !important; }
      .tips li { margin-bottom: 2px !important; }
      .email-signature-cell { padding-top: 9px !important; }
      .email-signature { font-size: 12px !important; }
      .email-footer { padding: 6px 20px !important; font-size: 9.5px !important; }
      .access-card, .tips, .email-subject, .desktop-access { break-inside: avoid !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;color:#1e293b;font-family:${font};line-height:1.5;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-outer" bgcolor="#f1f5f9" style="width:100%;background-color:#f1f5f9;padding:24px 12px;border-collapse:collapse;">
    <tr>
      <td align="center" style="padding:0;">
        <table role="presentation" width="680" cellpadding="0" cellspacing="0" border="0" align="center" class="email-shell" bgcolor="#ffffff" style="width:680px;max-width:100%;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;mso-table-lspace:0pt;mso-table-rspace:0pt;">
          <tr>
            <td class="email-header" bgcolor="#eef2ff" style="padding:28px 32px 22px;border-bottom:3px solid ${ACCENT_COLORS.indigo};background-color:#eef2ff;background-image:linear-gradient(135deg, #eef2ff 0%, #ffffff 70%);font-family:${font};">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-brand" style="width:100%;border-collapse:collapse;">
                <tr>
                  <td width="65" valign="middle" style="width:65px;padding:0 14px 0 0;vertical-align:middle;font-size:0;line-height:0;">
                    <img src="${escapeAttr(EMAIL_LOGO_URL)}" alt="eM@g" width="65" height="52" class="email-logo" style="display:block;width:65px;height:52px;border:0;outline:none;" />
                  </td>
                  <td valign="middle" style="vertical-align:middle;font-family:${font};">
                    <h1 class="email-title" style="margin:0;font-family:${font};font-size:22px;line-height:1.2;font-weight:700;color:#1e293b;">Accès eM@g et MagTools</h1>
                    <p class="email-kicker" style="margin:6px 0 0;font-family:${font};font-size:12px;line-height:1.5;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${ACCENT_COLORS.indigo};">Mobile et ordinateur — message à transmettre aux collaborateurs</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-content" style="padding:26px 32px 30px;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;text-align:left;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">
                <tr>
                  <td class="email-subject-wrap" style="padding:0 0 18px 0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-subject" bgcolor="#f8fafc" style="width:100%;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;">
                      <tr>
                        <td style="padding:10px 14px;font-family:${font};font-size:13px;line-height:1.5;color:#475569;"><strong style="color:#1e293b;">Objet :</strong> Accès eM@g et MagTools (mobile et ordinateur) — instructions de connexion et conseils</td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="email-paragraph" style="padding:0 0 12px 0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">Bonjour,</td>
                </tr>
                <tr>
                  <td class="email-paragraph email-paragraph-last" style="padding:0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">Les accès eM@g et MagTools sont disponibles sur mobile et sur ordinateur. Voici les liens et les instructions pour vous connecter.</td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Vos accès</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="access-table" style="width:100%;border-collapse:collapse;">
                      <tr>
                        <td class="access-cell" width="50%" valign="top" style="width:50%;padding:0 5px 0 0;vertical-align:top;">${buildAccessCard(
                          {
                            access: emagAccess,
                            accent: emagAccent,
                            title: 'eM@g Mobile',
                            description:
                              'Planning, réservations, parc, messagerie et suivi du matériel.',
                            buttonLabel: 'Ouvrir eM@g Mobile',
                          },
                        )}</td>
                        <td class="access-cell" width="50%" valign="top" style="width:50%;padding:0 0 0 5px;vertical-align:top;">${buildAccessCard(
                          {
                            access: magtoolsAccess,
                            accent: magtoolsAccent,
                            title: 'MagTools',
                            description:
                              'Accès sans compte : lumière, son, vidéo et préparations partagées.',
                            buttonLabel: 'Ouvrir MagTools',
                          },
                        )}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Accès depuis un ordinateur</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0 0 4px 0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="desktop-access" bgcolor="#f8fafc" style="width:100%;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;border-collapse:separate;">
                      <tr>
                        <td class="desktop-access-inner" style="padding:14px 16px;font-family:${font};font-size:13px;line-height:1.5;color:#1e293b;">
                          <p style="margin:0 0 8px;font-family:${font};font-size:13px;line-height:1.5;color:#1e293b;"><strong>eM@g :</strong> ouvrez <a href="${escapeAttr(emagAccess.desktopUrl)}" target="_blank" rel="noopener" style="color:${emagAccent};font-weight:700;text-decoration:underline;">${escapeHtml(emagAccess.desktopUrl)}</a> dans un navigateur, puis connectez-vous avec votre adresse e-mail et votre mot de passe eM@g.</p>
                          <p class="desktop-access-last" style="margin:0;font-family:${font};font-size:13px;line-height:1.5;color:#1e293b;"><strong>MagTools :</strong> ouvrez <a href="${escapeAttr(magtoolsAccess.desktopUrl)}" target="_blank" rel="noopener" style="color:${magtoolsAccent};font-weight:700;text-decoration:underline;">${escapeHtml(magtoolsAccess.desktopUrl)}</a> dans un navigateur. Aucun compte utilisateur n'est nécessaire, sur ordinateur comme sur mobile.</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Instructions de connexion</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">
                    <ol class="steps" style="margin:0 0 4px 0;padding:0 0 0 20px;font-family:${font};font-size:14px;color:#1e293b;">
                      <li style="margin:0 0 6px 0;">Ouvrez le lien <strong>eM@g Mobile</strong> ci-dessus ou scannez son QR code.</li>
                      <li style="margin:0 0 6px 0;">Connectez-vous avec votre adresse e-mail et votre mot de passe eM@g.</li>
                      <li style="margin:0 0 6px 0;">Sans compte autorisé, utilisez <strong>« Créer un compte »</strong> ou <strong>« Pas d'accès ? Faire une demande »</strong> sur la page de connexion.</li>
                      <li style="margin:0 0 6px 0;">Pour <strong>MagTools</strong>, aucun compte n'est nécessaire : ouvrez le lien ou scannez le QR code ci-dessus.</li>
                      <li style="margin:0;">Pour <strong>MagTools</strong>, ${MAGTOOLS_ADMIN_RULE}</li>
                    </ol>
                  </td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Conseils</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0;font-family:${font};font-size:13px;line-height:1.5;color:#1e293b;">
                    <ul class="tips" style="margin:0;padding:14px 16px 14px 32px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;font-family:${font};font-size:13px;color:#1e293b;">
                      <li style="margin:0 0 5px 0;">Ajoutez la page eM@g Mobile à l'écran d'accueil de votre smartphone pour un accès plus rapide.</li>
                      <li style="margin:0 0 5px 0;">En cas d'oubli du mot de passe, utilisez <strong>« Réinitialiser le mot de passe »</strong> sur la page de connexion.</li>
                      <li style="margin:0 0 5px 0;">Utilisez un appareil à jour et vérifiez votre connexion internet avant de vous connecter.</li>
                      <li style="margin:0;">En cas de difficulté, contactez un administrateur ou envoyez une demande d'accès depuis l'écran de connexion.</li>
                    </ul>
                  </td>
                </tr>
                <tr>
                  <td class="email-signature-cell" style="padding:18px 0 0 0;">
                    <p class="email-signature" style="margin:0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">Bonne découverte,<br /><strong>L'équipe eM@g</strong></p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-footer" bgcolor="#f8fafc" style="padding:14px 32px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-family:${font};font-size:11px;line-height:1.5;color:#64748b;text-align:center;">eM@g — Parc, matériel et planning · MagTools — Outils en ligne</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildMagtoolsEmailHtml() {
  const magtoolsAccess = ACCESS_LINKS.find((access) => access.id === 'magtools');
  const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif";
  const accent = magtoolsAccess.accent;
  const accentSoft = '#ecfeff';
  const subject = 'Accès MagTools — guide de connexion';
  const buildAccessCard = () => `
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="access-card" bgcolor="#f8fafc" style="width:100%;background-color:#f8fafc;border:1px solid #e2e8f0;border-top:3px solid ${accent};border-radius:10px;border-collapse:separate;">
                            <tr>
                              <td class="access-card-inner" style="padding:16px;font-family:${font};color:#1e293b;">
                                <h3 class="access-card-title" style="margin:0 0 4px;font-family:${font};font-size:16px;line-height:1.3;font-weight:700;color:#1e293b;">MagTools</h3>
                                <p style="margin:0 0 12px;font-family:${font};font-size:13px;line-height:1.5;color:#475569;">Accès sans compte : lumière, son, vidéo et préparations partagées.</p>
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" class="access-qr-table" style="margin:0 auto 10px;border-collapse:separate;">
                                  <tr>
                                    <td class="access-qr-frame" align="center" bgcolor="#ffffff" style="padding:6px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;">
                                      <img src="${escapeAttr(magtoolsAccess.emailQrUrl)}" alt="QR code MagTools" width="104" height="104" class="access-qr" style="display:block;width:104px;height:104px;border:0;" />
                                    </td>
                                  </tr>
                                </table>
                                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;">
                                  <tr>
                                    <td bgcolor="${accent}" style="border-radius:7px;background-color:${accent};">
                                      <a class="access-button" href="${escapeAttr(magtoolsAccess.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:9px 14px;border-radius:7px;background-color:${accent};color:#ffffff;font-family:${font};font-size:13px;font-weight:700;text-decoration:none;">Ouvrir MagTools</a>
                                    </td>
                                  </tr>
                                </table>
                                <div class="access-url" style="margin-top:9px;font-family:${font};font-size:11px;line-height:1.4;color:#475569;word-break:break-all;">${escapeHtml(magtoolsAccess.url)}</div>
                              </td>
                            </tr>
                          </table>`;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <title>${escapeHtml(subject)} — message aux collaborateurs</title>
  <style>
    @media print {
      @page { size: A4 portrait; margin: 10mm; }
      html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; }
      body { font-size: 12px !important; line-height: 1.4 !important; }
      .email-outer { padding: 0 !important; background: #ffffff !important; }
      .email-shell { width: 100% !important; max-width: none !important; border: 0 !important; border-radius: 0 !important; }
      .email-header { padding: 12px 20px 10px !important; }
      .email-logo { height: 38px !important; width: 48px !important; }
      .email-title { font-size: 18px !important; }
      .email-kicker { font-size: 9px !important; margin-top: 3px !important; }
      .email-content { padding: 10px 18px !important; }
      .email-subject-wrap { padding-bottom: 9px !important; }
      .email-subject td { padding: 7px 10px !important; font-size: 11.5px !important; }
      .email-paragraph { padding-bottom: 6px !important; font-size: 12px !important; }
      .email-paragraph-last { padding-bottom: 0 !important; }
      .email-section-title-cell { padding: 10px 0 6px 0 !important; }
      .email-section-title { font-size: 13.5px !important; }
      .access-card-inner { padding: 11px !important; }
      .access-card-title { font-size: 13.5px !important; }
      .access-card p { margin-bottom: 6px !important; font-size: 11.5px !important; }
      .access-qr-table { margin-bottom: 6px !important; }
      .access-qr-frame { padding: 4px !important; }
      .access-qr { width: 80px !important; height: 80px !important; }
      .access-button { padding: 6px 11px !important; font-size: 11.5px !important; }
      .access-url { margin-top: 5px !important; font-size: 9.5px !important; }
      .desktop-access-inner { padding: 8px 10px !important; }
      .desktop-access p { margin-bottom: 4px !important; font-size: 11.5px !important; }
      .desktop-access-last { margin-bottom: 0 !important; }
      .steps, .tips { font-size: 11.5px !important; }
      .steps li { margin-bottom: 3px !important; }
      .tips { padding: 8px 10px 8px 24px !important; }
      .tips li { margin-bottom: 2px !important; }
      .email-signature-cell { padding-top: 9px !important; }
      .email-signature { font-size: 12px !important; }
      .email-footer { padding: 6px 20px !important; font-size: 9.5px !important; }
      .access-card, .tips, .email-subject, .desktop-access { break-inside: avoid !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;color:#1e293b;font-family:${font};line-height:1.5;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-outer" bgcolor="#f1f5f9" style="width:100%;background-color:#f1f5f9;padding:24px 12px;border-collapse:collapse;">
    <tr>
      <td align="center" style="padding:0;">
        <table role="presentation" width="680" cellpadding="0" cellspacing="0" border="0" align="center" class="email-shell" bgcolor="#ffffff" style="width:680px;max-width:100%;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;mso-table-lspace:0pt;mso-table-rspace:0pt;">
          <tr>
            <td class="email-header" bgcolor="${accentSoft}" style="padding:28px 32px 22px;border-bottom:3px solid ${accent};background-color:${accentSoft};background-image:linear-gradient(135deg, ${accentSoft} 0%, #ffffff 70%);font-family:${font};">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-brand" style="width:100%;border-collapse:collapse;">
                <tr>
                  <td width="65" valign="middle" style="width:65px;padding:0 14px 0 0;vertical-align:middle;font-size:0;line-height:0;">
                    <img src="${escapeAttr(EMAIL_LOGO_URL)}" alt="eM@g" width="65" height="52" class="email-logo" style="display:block;width:65px;height:52px;border:0;outline:none;" />
                  </td>
                  <td valign="middle" style="vertical-align:middle;font-family:${font};">
                    <h1 class="email-title" style="margin:0;font-family:${font};font-size:22px;line-height:1.2;font-weight:700;color:#1e293b;">Accès MagTools</h1>
                    <p class="email-kicker" style="margin:6px 0 0;font-family:${font};font-size:12px;line-height:1.5;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:${accent};">Guide de connexion — message à transmettre aux collaborateurs</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-content" style="padding:26px 32px 30px;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;text-align:left;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">
                <tr>
                  <td class="email-subject-wrap" style="padding:0 0 18px 0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-subject" bgcolor="#f8fafc" style="width:100%;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;">
                      <tr>
                        <td style="padding:10px 14px;font-family:${font};font-size:13px;line-height:1.5;color:#475569;"><strong style="color:#1e293b;">Objet :</strong> ${escapeHtml(subject)}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="email-paragraph" style="padding:0 0 12px 0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">Bonjour,</td>
                </tr>
                <tr>
                  <td class="email-paragraph email-paragraph-last" style="padding:0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">MagTools est disponible sur mobile et sur ordinateur, sans compte utilisateur. Voici le lien et les instructions pour vous connecter.</td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Votre accès</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="access-table" style="width:100%;border-collapse:collapse;">
                      <tr>
                        <td align="center" style="padding:0;">
                          <table role="presentation" width="360" cellpadding="0" cellspacing="0" border="0" style="width:360px;max-width:100%;margin:0 auto;border-collapse:separate;">
                            <tr>
                              <td style="padding:0;vertical-align:top;">${buildAccessCard()}</td>
                            </tr>
                          </table>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Accès depuis un ordinateur</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0 0 4px 0;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="desktop-access" bgcolor="#f8fafc" style="width:100%;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;border-collapse:separate;">
                      <tr>
                        <td class="desktop-access-inner" style="padding:12px 16px;font-family:${font};font-size:13px;line-height:1.55;color:#1e293b;">
                          <p class="desktop-access-last" style="margin:0;font-family:${font};font-size:13px;line-height:1.55;color:#1e293b;"><strong>MagTools :</strong> ouvrez <a href="${escapeAttr(magtoolsAccess.url)}" style="color:${accent};font-weight:600;text-decoration:underline;">${escapeHtml(magtoolsAccess.url)}</a> dans un navigateur. Aucun compte utilisateur n'est nécessaire, sur ordinateur comme sur mobile.</p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Instructions de connexion</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">
                    <ol class="steps" style="margin:0 0 4px 0;padding:0 0 0 20px;font-family:${font};font-size:14px;color:#1e293b;">
                      <li style="margin:0 0 6px 0;">Ouvrez le lien <strong>MagTools</strong> ci-dessus ou scannez son QR code.</li>
                      <li style="margin:0 0 6px 0;">Aucun compte n'est nécessaire : l'accès est direct, sur mobile comme sur ordinateur.</li>
                      <li style="margin:0;">Pour <strong>MagTools</strong>, ${MAGTOOLS_ADMIN_RULE}</li>
                    </ol>
                  </td>
                </tr>
                <tr>
                  <td class="email-section-title-cell" style="padding:22px 0 12px 0;">
                    <h2 class="email-section-title" style="margin:0;font-family:${font};font-size:15px;line-height:1.3;font-weight:800;color:#1e293b;">Conseils</h2>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0;font-family:${font};font-size:13px;line-height:1.5;color:#1e293b;">
                    <ul class="tips" style="margin:0;padding:14px 16px 14px 32px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;font-family:${font};font-size:13px;color:#1e293b;">
                      <li style="margin:0 0 5px 0;">Ajoutez la page MagTools à l'écran d'accueil de votre smartphone ou à vos favoris pour un accès plus rapide.</li>
                      <li style="margin:0 0 5px 0;">Utilisez un appareil à jour et vérifiez votre connexion internet avant de vous connecter.</li>
                      <li style="margin:0;">En cas de difficulté, contactez un administrateur.</li>
                    </ul>
                  </td>
                </tr>
                <tr>
                  <td class="email-signature-cell" style="padding:18px 0 0 0;">
                    <p class="email-signature" style="margin:0;font-family:${font};font-size:14px;line-height:1.5;color:#1e293b;">Bonne découverte,<br /><strong>L'équipe MagTools</strong></p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-footer" bgcolor="#f8fafc" style="padding:14px 32px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-family:${font};font-size:11px;line-height:1.5;color:#64748b;text-align:center;">MagTools — Outils en ligne · Lumière, son, vidéo et préparations partagées</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function MobileAccess() {
  const [copiedId, setCopiedId] = useState(null);
  const [posterCount, setPosterCount] = useState(1);
  const [posterFormat, setPosterFormat] = useState('A4');
  const [a6Distribution, setA6Distribution] = useState('2-2');
  const [posterBrand, setPosterBrand] = useState('emag');
  const [a6Action, setA6Action] = useState(null);
  const printPreview = usePrintPreview();

  const copyToClipboard = (url, id) => {
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const isA6Sheet = posterFormat === 'A4-4xA6';
  const selectedFormat = POSTER_FORMATS.find((format) => format.id === posterFormat);
  const selectedA6Distribution =
    A6_DISTRIBUTIONS.find((distribution) => distribution.id === a6Distribution) ||
    A6_DISTRIBUTIONS[0];
  const selectedPoster =
    ACCESS_LINKS.find((access) => access.id === posterBrand) || ACCESS_LINKS[0];

  const loadA6Posters = async () => {
    const uniqueIds = [...new Set(selectedA6Distribution.order)];
    const accesses = uniqueIds.map((id) => ACCESS_LINKS.find((item) => item.id === id));
    const qrUrls = await loadQrUrls(accesses, 600);
    return selectedA6Distribution.order.map((id) => ({
      access: ACCESS_LINKS.find((item) => item.id === id),
      qrDataUrl: qrUrls[id],
    }));
  };

  const handlePreviewA6 = async () => {
    setA6Action('preview');
    try {
      const posters = await loadA6Posters();
      const html = buildA6SheetHtml({
        pageSize: selectedFormat.pageSize,
        posters,
        posterCount,
      });
      printPreview.showHtml(html, {
        title: `Aperçu — Planche A4 (${selectedA6Distribution.label})`,
        filename: 'planche-a4-acces-mobile.pdf',
        documentType: 'mobile-access',
        showDownload: false,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[MobileAccess] aperçu de la planche A4 impossible :', err);
    } finally {
      setA6Action(null);
    }
  };

  const handleExportPdf = async () => {
    setA6Action('pdf');
    try {
      const posters = await loadA6Posters();
      const { buildA6SheetPdfBlob, downloadPdfBlob } = await import('./mobileAccessPdf');
      const blob = buildA6SheetPdfBlob({ posters, sheetCount: posterCount });
      const filename = `planche-a4-acces-mobile-${posterCount}page${posterCount > 1 ? 's' : ''}.pdf`;
      downloadPdfBlob(blob, filename);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[MobileAccess] export PDF de la planche A4 impossible :', err);
    } finally {
      setA6Action(null);
    }
  };

  const handlePrintEmail = () => {
    const html = buildCollaboratorEmailHtml();
    printPreview.showHtml(toPreviewHtml(html), {
      title: 'Mail aux collaborateurs — Accès Mobile',
      filename: 'mail-acces-mobile-collaborateurs.html',
      documentType: 'mobile-access',
      downloadHtml: html,
    });
  };

  const handleCopyEmailHtml = () => {
    copyToClipboard(buildCollaboratorEmailHtml(), 'email');
  };

  const handlePrintMagtoolsEmail = () => {
    const html = buildMagtoolsEmailHtml();
    printPreview.showHtml(toPreviewHtml(html), {
      title: 'Mail aux collaborateurs — MagTools',
      filename: 'mail-acces-magtools-collaborateurs.html',
      documentType: 'mobile-access',
      downloadHtml: html,
    });
  };

  const handleCopyMagtoolsEmailHtml = () => {
    copyToClipboard(buildMagtoolsEmailHtml(), 'magtools-email');
  };

  // ─── Impression affichette ───
  const handlePrintPoster = async () => {
    const pageSize = selectedFormat.pageSize;
    let html;

    if (isA6Sheet) {
      const posters = await loadA6Posters();
      html = buildA6SheetHtml({ pageSize, posters, posterCount });
    } else {
      const qrDataUrl = await QRCode.toDataURL(selectedPoster.url, { width: 400, margin: 1 });
      const isLandscape = selectedFormat.id === 'A4-paysage';
      const isA5 = selectedFormat.id === 'A5';
      const accent = selectedPoster.accent;
      const qrSize = isA5 ? 120 : 180;
      const titleSize = isA5 ? '22pt' : '32pt';
      const subSize = isA5 ? '11pt' : '14pt';
      const featSize = isA5 ? '9pt' : '11pt';
      const featIconSize = isA5 ? '11pt' : '14pt';
      const urlSize = isA5 ? '8pt' : '10pt';

      const featuresHtml = selectedPoster.posterFeatures
        .map(
          (f) =>
            `<div class="feat"><span class="feat-icon">${f.icon}</span><div><strong>${f.label}</strong><span class="feat-desc">${f.desc}</span></div></div>`,
        )
        .join('');
      const logoHtml = selectedPoster.logoUrl
        ? `<img src="${selectedPoster.logoUrl}" alt="${selectedPoster.name}" class="poster-logo" />`
        : `<span class="poster-logo-badge" style="color: ${accent};">✨</span>`;

      const posters = Array.from(
        { length: posterCount },
        () => `
        <div class="poster">
          <div class="poster-header">
            ${logoHtml}
            <div class="poster-titles">
              <h1>${escapeHtml(selectedPoster.posterTitle)}</h1>
              <p class="poster-subtitle">${escapeHtml(selectedPoster.posterSubtitle)}</p>
            </div>
          </div>
          <div class="poster-body">
            <div class="poster-qr-section">
              <div class="qr-frame">
                <img src="${qrDataUrl}" alt="QR Code" class="qr-img" />
              </div>
              <p class="qr-label">Scannez avec votre smartphone</p>
              <div class="url-box">${escapeHtml(selectedPoster.url)}</div>
            </div>
            <div class="poster-features">
              <h2>Fonctionnalités disponibles</h2>
              <div class="features-grid">${featuresHtml}</div>
            </div>
          </div>
          <div class="poster-footer">
            <p>${escapeHtml(selectedPoster.posterFooter)}</p>
            <p class="footer-brand">${escapeHtml(selectedPoster.posterFooterBrand)}</p>
          </div>
        </div>
      `,
      ).join('');

      html = `<!DOCTYPE html><html><head>
        <title>Affichette ${escapeHtml(selectedPoster.posterTitle)}</title>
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
            padding-bottom: 14px; border-bottom: 3px solid ${accent};
            margin-bottom: 18px;
          }
          .poster-logo { height: ${isA5 ? '50px' : '72px'}; width: auto; }
          .poster-logo-badge {
            display: flex; align-items: center; justify-content: center;
            width: ${isA5 ? '50px' : '72px'}; height: ${isA5 ? '50px' : '72px'};
            border: ${isA5 ? '3px' : '4px'} solid currentColor;
            border-radius: ${isA5 ? '12px' : '16px'};
            font-size: ${isA5 ? '26pt' : '38pt'}; line-height: 1;
            flex-shrink: 0;
          }
          .poster-titles { flex: 1; }
          .poster-titles h1 {
            font-size: ${titleSize}; color: #1e293b; font-weight: 800; line-height: 1.1;
          }
          .poster-subtitle {
            font-size: ${subSize}; color: ${accent}; font-weight: 600; margin-top: 4px;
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
            border: 4px solid ${accent}; border-radius: 16px; padding: 12px;
            background: white;
          }
          .qr-img { width: ${qrSize}px; height: ${qrSize}px; display: block; }
          .qr-label {
            font-size: ${subSize}; color: #475569; font-weight: 600; text-align: center;
          }
          .url-box {
            font-family: monospace; font-size: ${urlSize}; color: ${accent};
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
          .footer-brand { font-weight: 700; color: ${accent} !important; margin-top: 4px; }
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
            Imprimez une affichette eM@g ou MagTools en A4, A4 paysage ou A5, ou une planche A4 avec
            4 affichettes A6 selon la répartition choisie.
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

          {!isA6Sheet && (
            <>
              <div className="poster-option-group poster-brand-selector">
                <label>Affiche</label>
                <div className="poster-format-btns">
                  {ACCESS_LINKS.map((access) => (
                    <Button
                      variant="ghost"
                      key={access.id}
                      className={`poster-format-btn ${posterBrand === access.id ? 'active' : ''}`}
                      onClick={() => setPosterBrand(access.id)}
                    >
                      {access.name}
                    </Button>
                  ))}
                </div>
              </div>
              <p className="poster-format-hint">
                Affiche {selectedPoster.name} dédiée en {selectedFormat.label}.
              </p>
            </>
          )}

          {isA6Sheet && (
            <>
              <div className="poster-option-group a6-distribution">
                <label>Répartition des 4 affichettes</label>
                <div className="poster-format-btns">
                  {A6_DISTRIBUTIONS.map((distribution) => (
                    <Button
                      variant="ghost"
                      key={distribution.id}
                      className={`poster-format-btn ${a6Distribution === distribution.id ? 'active' : ''}`}
                      onClick={() => setA6Distribution(distribution.id)}
                    >
                      {distribution.label}
                    </Button>
                  ))}
                </div>
              </div>
              <p className="poster-format-hint">
                Chaque page A4 contient 4 affichettes A6 : {selectedA6Distribution.label}.
              </p>
            </>
          )}

          {isA6Sheet && (
            <div className="poster-a6-actions">
              <Button
                variant="secondary"
                className="poster-a6-action"
                onClick={handlePreviewA6}
                disabled={a6Action !== null}
                type="button"
              >
                {a6Action === 'preview' ? (
                  <Loader2 size={18} className="ui-spinner" aria-hidden="true" />
                ) : (
                  <Eye size={18} aria-hidden="true" />
                )}
                Aperçu de la planche A4
              </Button>
              <Button
                variant="secondary"
                className="poster-a6-action"
                onClick={handleExportPdf}
                disabled={a6Action !== null}
                type="button"
              >
                {a6Action === 'pdf' ? (
                  <Loader2 size={18} className="ui-spinner" aria-hidden="true" />
                ) : (
                  <Download size={18} aria-hidden="true" />
                )}
                Exporter PDF
              </Button>
            </div>
          )}

          <Button variant="ghost" className="poster-print-btn" onClick={handlePrintPoster}>
            <Printer size={18} />
            {isA6Sheet
              ? `Imprimer ${posterCount} page${posterCount > 1 ? 's' : ''} A4 (4 A6 : ${selectedA6Distribution.label})`
              : `Imprimer ${posterCount} affichette${posterCount > 1 ? 's' : ''} ${selectedPoster.name} (${selectedFormat.label})`}
          </Button>
        </div>

        {/* Mail d'information aux collaborateurs */}
        <section className="access-section">
          <h3>
            <Mail size={18} /> Informer les collaborateurs
          </h3>
          <p className="access-section-desc">
            Générez un mail HTML prêt à imprimer, à télécharger ou à copier, avec les liens
            dynamiques eM@g et MagTools, les instructions de connexion et des conseils.
          </p>
          <div className="email-actions">
            <Button
              variant="ghost"
              className="poster-print-btn"
              onClick={handlePrintEmail}
              type="button"
            >
              <Mail size={18} /> Aperçu / Imprimer le mail HTML
            </Button>
            <Button
              variant="ghost"
              className="poster-print-btn"
              onClick={handleCopyEmailHtml}
              type="button"
            >
              {copiedId === 'email' ? <Check size={18} /> : <Copy size={18} />}
              {copiedId === 'email' ? 'HTML du mail copié' : 'Copier le HTML du mail'}
            </Button>
          </div>

          <h4 className="email-subtitle">
            <Sparkles size={16} /> Guide de connexion MagTools
          </h4>
          <p className="access-section-desc">
            Générez un mail HTML prêt à imprimer, à télécharger ou à copier, avec le lien MagTools,
            son QR code, les instructions de connexion et des conseils.
          </p>
          <div className="email-actions">
            <Button
              variant="ghost"
              className="poster-print-btn"
              onClick={handlePrintMagtoolsEmail}
              type="button"
            >
              <Mail size={18} /> Aperçu / Imprimer le mail MagTools
            </Button>
            <Button
              variant="ghost"
              className="poster-print-btn"
              onClick={handleCopyMagtoolsEmailHtml}
              type="button"
            >
              {copiedId === 'magtools-email' ? <Check size={18} /> : <Copy size={18} />}
              {copiedId === 'magtools-email'
                ? 'HTML du mail MagTools copié'
                : 'Copier le HTML du mail MagTools'}
            </Button>
          </div>
        </section>

        <div className="access-info">
          <p>
            <strong>Note :</strong> Un compte autorisé est nécessaire pour eM@g Mobile. MagTools
            reste accessible sans compte : {MAGTOOLS_ADMIN_RULE}
          </p>
        </div>
      </div>
    </div>
  );
}

export default MobileAccess;
