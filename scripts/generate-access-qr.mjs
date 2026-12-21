#!/usr/bin/env node
// Régénère les QR hébergés du mail Accès Mobile :
//   public/Logos/qr-emag-mobile.png → URL mobile eM@g
//   public/Logos/qr-magtools.png    → URL MagTools
//
// Attention : ces QR sont imprimés et ne doivent pas changer. Le script refuse
// d'écraser un QR dont le contenu diffère, sauf avec --force (changement
// d'adresse volontaire).
//
// Les URL viennent de la même config que l'écran Accès Mobile
// (apps/web/src/constants/accessLinks.js). La base publique est lue dans
// VITE_PUBLIC_URL, puis apps/web/.env.production, puis .env.development.
//
// Usage :
//   node scripts/generate-access-qr.mjs            # crée si absent, sinon vérifie
//   node scripts/generate-access-qr.mjs --check    # vérifie sans écrire
//   node scripts/generate-access-qr.mjs --force    # écrase même si le QR change
//   VITE_PUBLIC_URL=https://exemple.fr node scripts/generate-access-qr.mjs

import fs from 'node:fs';
import path from 'node:path';

import QRCode from 'qrcode';

import { buildAccessLinks } from '../apps/web/src/constants/accessLinks.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'public', 'Logos');
const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const CHECK = args.has('--check');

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

let differences = 0;
for (const { file, targetUrl } of Object.values(qr)) {
  const destination = path.join(OUTPUT_DIR, file);
  const buffer = await QRCode.toBuffer(targetUrl, { width: 300, margin: 1 });
  const current = fs.existsSync(destination) ? fs.readFileSync(destination) : null;
  const same = current !== null && current.equals(buffer);

  if (CHECK) {
    console.log(`${same ? 'OK' : 'DIFFÉRENT'} ${file} → ${targetUrl}`);
    if (!same) differences += 1;
    continue;
  }
  if (same) {
    console.log(`${file} inchangé → ${targetUrl}`);
    continue;
  }
  if (current !== null && !FORCE) {
    console.error(
      `${file} : le QR changerait → ${targetUrl}. Refusé (QR imprimé). Utiliser --force.`,
    );
    differences += 1;
    continue;
  }
  fs.writeFileSync(destination, buffer);
  console.log(`${file} régénéré → ${targetUrl}`);
}

if (differences > 0) process.exitCode = 1;
