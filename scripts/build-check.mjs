#!/usr/bin/env node
// Build de vérification du front, sans toucher à apps/web/dist (servi par la PROD).
// La sortie va dans un dossier temporaire, supprimé à la fin.
//
// Usage :
//   npm run build:check
//   EMAG_KEEP_BUILD_CHECK=1 npm run build:check   # garde le dossier pour inspection

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const WEB_DIR = path.join(ROOT, 'apps', 'web');
const VITE_BIN = path.join(ROOT, 'node_modules', '.bin', 'vite');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emag-web-build-check-'));

let status = 1;
try {
  const result = spawnSync(VITE_BIN, ['build', '--outDir', outDir, '--emptyOutDir'], {
    cwd: WEB_DIR,
    stdio: 'inherit',
  });
  status = result.status ?? 1;
} finally {
  if (process.env.EMAG_KEEP_BUILD_CHECK) {
    console.log(`Build de vérification conservé : ${outDir}`);
  } else {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

process.exit(status);
