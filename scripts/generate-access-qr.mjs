#!/usr/bin/env node
// Régénère les QR hébergés du mail Accès Mobile :
//   public/Logos/qr-emag-mobile.png → URL mobile eM@g
//   public/Logos/qr-magtools.png    → URL MagTools
//
// Les URL viennent de la même config que l'écran Accès Mobile
// (apps/web/src/constants/accessLinks.js). La base publique est lue dans
// VITE_PUBLIC_URL, puis apps/web/.env.production, puis .env.development.
//
// Usage :
//   node scripts/generate-access-qr.mjs
//   VITE_PUBLIC_URL=https://exemple.fr node scripts/generate-access-qr.mjs

import fs from 'node:fs';
import path from 'node:path';

import QRCode from 'qrcode';

import { buildAccessLinks } from '../apps/web/src/constants/accessLinks.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'public', 'Logos');

function readEnvValue(file, name) {
  if (!fs.existsSync(file)) return '';
  const match = fs
    .readFileSync(file, 'utf8')
    .match(new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm'));
  return match ? match[1].replace(/^["']|["']$/g, '') : '';
}

const envBase =
  process.env.VITE_PUBLIC_URL ||
  readEnvValue(path.join(ROOT, 'apps/web/.env.production'), 'VITE_PUBLIC_URL') ||
  readEnvValue(path.join(ROOT, 'apps/web/.env.development'), 'VITE_PUBLIC_URL');

const { qr } = buildAccessLinks(envBase);
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

for (const { file, targetUrl } of Object.values(qr)) {
  await QRCode.toFile(path.join(OUTPUT_DIR, file), targetUrl, { width: 300, margin: 1 });
  console.log(`${file} → ${targetUrl}`);
}
