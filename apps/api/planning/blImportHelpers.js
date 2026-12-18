// ═══════════════════════════════════════════════════════════════
// Module Planning — Helpers d'import BL/BP
// Extrait de planning/blImportRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import logger from '../logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function extractAFFromFilename(filename) {
  if (!filename || typeof filename !== 'string') return null;
  const m = filename.match(/AF[-_\s]?(\d{4,6})/i);
  return m ? `AF${m[1]}` : null;
}

export function enrichItemsFournisseur(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (item.fournisseur) continue;
    const desc = item.description || '';
    const before = desc.match(/^([A-ZÀ-Ÿ][A-ZÀ-Ÿ0-9\s&'./-]{0,30}?)\s*[•·]/);
    if (before) {
      item.fournisseur = before[1].trim();
    } else {
      const after = desc.match(/[•·]\s*([A-ZÀ-Ÿ][A-ZÀ-Ÿ0-9\s&'./-]{1,30})\s*$/);
      if (after) item.fournisseur = after[1].trim();
    }
  }
}

const attachmentsBase = path.join(__dirname, '..', '..', '..', 'public', 'attachments');

/**
 * Copie un BL/BP importé dans le dossier pièces jointes de l'affaire.
 * Permet de retrouver le PDF original depuis la fiche affaire.
 */
export function copyBLToAttachments(file, affaireId) {
  if (!file || !affaireId) return;
  try {
    const safeId = affaireId.replace(/[^a-zA-Z0-9À-ÿ\s\-_().]/g, '');
    if (!safeId) return;
    const destDir = path.join(attachmentsBase, safeId);
    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
    const srcPath = path.join(__dirname, '..', '..', '..', 'public', 'bl-imports', file.filename);
    const destName = file.originalname;
    const destPath = path.join(destDir, destName);
    // Ne pas écraser si le fichier existe déjà (réimport)
    if (!fs.existsSync(destPath) && fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, destPath);
    }
  } catch (err) {
    logger.error('Erreur copie BL → attachments:', err.message);
  }
}
