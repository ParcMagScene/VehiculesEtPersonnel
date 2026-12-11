#!/usr/bin/env node
/**
 * Corrige les tâches créées avant le correctif depuis le modal « Tâches »
 * d'un groupe d'affaire. Elles gardaient la source d'un événement de
 * calendrier et un titre qui répétait le type de l'affaire :
 *
 *   source_type         google_event                 -> affaire
 *   title               "🔧 Préparation — Location AF32887" -> "🔧 Préparation"
 *   google_event_title  "Location AF32887"           -> client (ou nom) de l'affaire
 *
 * source_id n'est pas modifié : « affaire-23 » reste l'identifiant du modal,
 * sinon la suppression depuis le modal toucherait toutes les tâches de
 * l'affaire (elles portent l'id de l'affaire comme source_id).
 *
 * Dry-run par défaut : aucune écriture. --apply écrit, après une copie de
 * sauvegarde de la base.
 *
 * Usage :
 *   node scripts/fix-affaire-task-source.mjs --db=apps/api/vehicules-dev.db
 *   node scripts/fix-affaire-task-source.mjs --db=apps/api/vehicules-dev.db --apply
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import Database from 'better-sqlite3';

const SOURCE_PREFIX = 'affaire-';
const AFFAIRE_TYPES = ['Location', 'Prestation', 'Vente', 'Installation', 'Tournée'];

const arg = (name, fallback) => {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};
const apply = process.argv.includes('--apply');
const includeDeleted = process.argv.includes('--include-deleted');
const dbPath = path.resolve(arg('db', 'apps/api/vehicules-dev.db'));

if (!fs.existsSync(dbPath)) {
  console.error(`Base introuvable : ${dbPath}`);
  process.exit(1);
}

// Retire le type et le numéro d'affaire d'un ancien nom d'événement.
const stripType = (value) => {
  let text = String(value || '').trim();
  AFFAIRE_TYPES.forEach((type) => {
    if (text.toLowerCase().startsWith(type.toLowerCase())) {
      text = text.slice(type.length).trim();
    }
  });
  return text.replace(/\bAF\s*\d{4,}\b/gi, '').trim();
};

// Le titre reste l'étape seule, sans le suffixe d'événement.
const stripTitleSuffix = (value) => {
  const text = String(value || '');
  const dash = text.indexOf(' — ');
  return (dash > 0 ? text.slice(0, dash) : text).trim();
};

const db = new Database(dbPath, { readonly: !apply });
const affaireById = new Map();
const affaireByNum = new Map();
db.prepare('SELECT id, numero_affaire, nom, client FROM affaires')
  .all()
  .forEach((a) => {
    affaireById.set(String(a.id), a);
    if (a.numero_affaire) affaireByNum.set(String(a.numero_affaire).toUpperCase(), a);
  });

const rows = db
  .prepare(
    `SELECT id, source_type, source_id, affaire_num, title, google_event_title
     FROM task_assignments
     WHERE source_type = 'google_event' AND source_id LIKE 'affaire-%'
     ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
     ORDER BY date ASC, section ASC`,
  )
  .all();

const changes = [];
const skipped = [];
for (const row of rows) {
  const suffix = String(row.source_id).slice(SOURCE_PREFIX.length);
  const affaire = /^\d+$/.test(suffix)
    ? affaireById.get(suffix)
    : affaireByNum.get((row.affaire_num || suffix).toUpperCase());
  if (!affaire) {
    skipped.push({ id: row.id, raison: `affaire introuvable (${row.source_id})` });
    continue;
  }
  const title = stripTitleSuffix(row.title);
  const eventName = stripType(row.google_event_title) || '';
  const googleEventTitle = affaire.client?.trim() || affaire.nom?.trim() || eventName || null;
  changes.push({
    id: row.id,
    source_type: 'affaire',
    title,
    google_event_title: googleEventTitle,
    avant: { source_type: row.source_type, source_id: row.source_id, title: row.title },
  });
}

console.log(`Base      : ${dbPath}`);
console.log(`Mode      : ${apply ? 'ÉCRITURE (--apply)' : 'simulation (dry-run)'}`);
console.log(`Lignes    : ${rows.length} à corriger, ${skipped.length} ignorée(s)\n`);
changes.forEach((c) => {
  console.log(`- ${c.id}`);
  console.log(`    source   ${c.avant.source_type} -> ${c.source_type}`);
  console.log(`    titre    ${JSON.stringify(c.avant.title)} -> ${JSON.stringify(c.title)}`);
  console.log(`    événement -> ${JSON.stringify(c.google_event_title)}`);
});
skipped.forEach((s) => console.log(`- ignorée ${s.id} : ${s.raison}`));

if (!apply) {
  console.log('\nAucune écriture. Relancez avec --apply pour corriger.');
  process.exit(0);
}

if (changes.length === 0) {
  console.log('\nRien à corriger.');
  process.exit(0);
}

const backup = `${dbPath}.bak-fix-affaire-source-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
fs.copyFileSync(dbPath, backup);
console.log(`\nSauvegarde : ${backup}`);

const update = db.prepare(
  `UPDATE task_assignments
   SET source_type = ?, title = ?, google_event_title = ?
   WHERE id = ?`,
);
const run = db.transaction((list) => {
  list.forEach((c) => update.run(c.source_type, c.title, c.google_event_title, c.id));
});
run(changes);
db.close();
console.log(`Corrigé : ${changes.length} ligne(s).`);
