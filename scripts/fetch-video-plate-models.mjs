#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// fetch-video-plate-models.mjs — poids des modèles de plaques
// ═══════════════════════════════════════════════════════════════
// Deux fichiers, non versionnés, rangés dans apps/api/models/plates/.
//
// Usage :
//   npm run ai:plates              télécharge ce qui manque
//   npm run ai:plates -- --force   retélécharge dans tous les cas
//   npm run ai:plates -- --soft    simple avertissement en cas d'échec
//
// Licences, vérifiées avant installation :
// - tinylens/license-plate-detector-base : Apache-2.0 (poids et code).
//   Détecteur D-FINE issu de ustc-community/dfine-nano-coco, Apache-2.0.
// - fast-plate-ocr « european_mobile_vit_v2_ocr » : MIT (dépôt ankandrew).
// Aucune image ne sort du serveur.

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TARGET_DIR = resolve(__dirname, '../apps/api/models/plates');

const FILES = [
  {
    name: 'plate_detector_int8.onnx',
    label: 'détecteur de plaques (tinylens, Apache-2.0)',
    url: 'https://huggingface.co/tinylens/license-plate-detector-base/resolve/main/onnx/model_quantized.onnx',
    sha256: 'dfd649c807cb7502e309ccc22fa2fe7a4913a87cbe0ac8313560f88b7ca37c34',
    bytes: 29617926,
  },
  {
    name: 'plate_ocr_eu.onnx',
    label: 'lecteur de plaques (fast-plate-ocr, MIT)',
    url: 'https://github.com/ankandrew/fast-plate-ocr/releases/download/arg-plates/european_mobile_vit_v2_ocr.onnx',
    sha256: '5f388f57ddec318d38d17e420d292f5a049595bec93f111838903f6617f6943f',
    bytes: 4985005,
  },
  {
    name: 'plate_ocr_eu.yaml',
    label: 'réglage du lecteur (9 cases, alphabet 0-9 A-Z)',
    url: 'https://github.com/ankandrew/fast-plate-ocr/releases/download/arg-plates/european_mobile_vit_v2_ocr_config.yaml',
    sha256: '202b90f2a1f3a0d486b8f1fbd5cdc2f19f4f4881a094f086b983976ed3108aaf',
    bytes: 507,
  },
];

const args = process.argv.slice(2);
const soft = args.includes('--soft');
const force = args.includes('--force');

const fail = (message) => {
  const text = `Modèles de plaques absents : ${message}`;
  if (soft) {
    console.warn(`⚠️  ${text}`);
    console.warn('   La lecture des plaques restera indisponible.');
    process.exit(0);
  }
  console.error(`❌ ${text}`);
  console.error('   Relancez « npm run ai:plates », ou copiez les fichiers dans');
  console.error(`   ${TARGET_DIR} (voir les empreintes dans ce script).`);
  process.exit(1);
};

const sha256 = async (path) => {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
};

const isReady = async (file) => {
  const path = resolve(TARGET_DIR, file.name);
  try {
    const info = await stat(path);
    if (info.size !== file.bytes) return false;
    return (await sha256(path)) === file.sha256;
  } catch {
    return false;
  }
};

await mkdir(TARGET_DIR, { recursive: true });

for (const file of FILES) {
  if (!force && (await isReady(file))) {
    console.log(`✅ Déjà présent : ${file.name}`);
    continue;
  }
  const target = resolve(TARGET_DIR, file.name);
  const partial = `${target}.part`;
  console.log(`⬇️  ${file.label} (${Math.round(file.bytes / 1e6)} Mo)...`);
  try {
    const response = await fetch(file.url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    await writeFile(partial, Buffer.from(await response.arrayBuffer()));
    const digest = await sha256(partial);
    if (digest !== file.sha256) throw new Error(`empreinte invalide (${digest})`);
    await rename(partial, target);
    console.log(`✅ Installé : ${file.name}`);
  } catch (error) {
    await rm(partial, { force: true });
    fail(error.message);
  }
}

console.log('✅ Modèles de plaques prêts dans apps/api/models/plates/');
