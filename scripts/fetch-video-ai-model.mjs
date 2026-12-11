#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// fetch-video-ai-model.mjs — poids du modèle de détection vidéo
// ═══════════════════════════════════════════════════════════════
// Le fichier yolox_s.onnx (34 Mo) n'est pas versionné. Un déploiement
// neuf le récupère ici, dans apps/api/models/.
//
// Usage :
//   npm run ai:model              télécharge si le modèle manque
//   npm run ai:model -- --force   retélécharge dans tous les cas
//   npm run ai:model -- --soft    simple avertissement en cas d'échec
//
// Source : YOLOX-s, Apache-2.0, Megvii (dépôt officiel GitHub).

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const MODEL_URL =
  process.env.VIDEO_AI_MODEL_URL ||
  'https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx';
const MODEL_SHA256 = 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063';
const MODEL_BYTES = 35858002;
const TARGET = resolve(__dirname, '../apps/api/models/yolox_s.onnx');

const args = process.argv.slice(2);
const soft = args.includes('--soft');
const force = args.includes('--force');

const fail = (message) => {
  const text = `Modèle IA vidéo absent : ${message}`;
  if (soft) {
    console.warn(`⚠️  ${text}`);
    console.warn('   La détection vidéo restera indisponible jusqu au téléchargement.');
    process.exit(0);
  }
  console.error(`❌ ${text}`);
  console.error(`   Téléchargez ${MODEL_URL}`);
  console.error('   puis placez le fichier dans apps/api/models/yolox_s.onnx');
  console.error(`   (sha256 attendu : ${MODEL_SHA256}).`);
  process.exit(1);
};

const sha256 = async (path) => {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
};

const isReady = async () => {
  try {
    const info = await stat(TARGET);
    if (info.size !== MODEL_BYTES) return false;
    return (await sha256(TARGET)) === MODEL_SHA256;
  } catch {
    return false;
  }
};

if (!force && (await isReady())) {
  console.log('✅ Modèle IA vidéo déjà présent (yolox_s.onnx)');
  process.exit(0);
}

console.log(`⬇️  Téléchargement du modèle IA vidéo (${Math.round(MODEL_BYTES / 1e6)} Mo)...`);
const partial = `${TARGET}.part`;
try {
  await mkdir(dirname(TARGET), { recursive: true });
  const response = await fetch(MODEL_URL, { redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  await writeFile(partial, Buffer.from(await response.arrayBuffer()));
  const digest = await sha256(partial);
  if (digest !== MODEL_SHA256) throw new Error(`empreinte invalide (${digest})`);
  await rename(partial, TARGET);
  console.log('✅ Modèle IA vidéo installé : apps/api/models/yolox_s.onnx');
} catch (error) {
  await rm(partial, { force: true });
  fail(error.message);
}
