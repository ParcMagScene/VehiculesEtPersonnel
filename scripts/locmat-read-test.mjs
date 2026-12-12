#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// locmat-read-test.mjs — Essai de lecture seule de LocMat
// ═══════════════════════════════════════════════════════════════
// Ce script ne fait QUE des SELECT. Chaque requête passe par
// `selectOnly()`, qui refuse tout le reste. Aucune écriture n'est
// possible, même par erreur de frappe.
//
// Il répond à deux questions avant toute synchro :
//   1. Le compte SQL de lecture se connecte-t-il à LocMat ?
//   2. Quelles tables et quelles colonnes peut-il lire ?
//
// Passerelle ODBC, à installer une fois (ne touche pas package.json) :
//   npm install --no-save odbc
// Le pilote « 4D ODBC Driver », fourni par 4D, doit être installé sur le Mac.
//
// Réglages par variables d'environnement :
//   LOCMAT_SQL_CONNECTION   chaîne ODBC complète (prioritaire)
//   LOCMAT_SQL_DSN          nom de la source ODBC
//   LOCMAT_SQL_DRIVER       nom du pilote, ex. « 4D ODBC Driver »
//   LOCMAT_SQL_HOST         défaut : 127.0.0.1
//   LOCMAT_SQL_PORT         défaut : 19812
//   LOCMAT_SQL_DATABASE     nom de la base 4D
//   LOCMAT_SQL_USER         compte de lecture
//   LOCMAT_SQL_PASSWORD     mot de passe du compte
//
// Exemple :
//   LOCMAT_SQL_DSN=LocMat LOCMAT_SQL_USER=lecture \
//   LOCMAT_SQL_PASSWORD=secret node scripts/locmat-read-test.mjs
//
// Sortie possible :
//   0  tout va bien
//   1  connexion refusée ou requête en échec
//   2  passerelle `odbc` absente
//
// Ce script ne modifie rien. Il ne lit que les métadonnées au départ.

const MAX_ROWS = 2000;
const WATCHDOG_MS = 60_000;

/** Refuse tout ce qui n'est pas un SELECT simple. */
function selectOnly(sql) {
  const one = String(sql).trim().replace(/;$/, '');
  if (!/^select\b/i.test(one) || one.includes(';')) {
    throw new Error(`Requête refusée, SELECT attendu : ${one.slice(0, 60)}`);
  }
  return one;
}

/** Chaîne ODBC, construite depuis les variables d'environnement. */
function connectionString() {
  if (process.env.LOCMAT_SQL_CONNECTION) return process.env.LOCMAT_SQL_CONNECTION;
  const parts = [];
  if (process.env.LOCMAT_SQL_DSN) {
    parts.push(`DSN=${process.env.LOCMAT_SQL_DSN}`);
  } else {
    if (process.env.LOCMAT_SQL_DRIVER) {
      parts.push(`DRIVER={${process.env.LOCMAT_SQL_DRIVER}}`);
    }
    parts.push(`SERVER=${process.env.LOCMAT_SQL_HOST || '127.0.0.1'}`);
    parts.push(`PORT=${process.env.LOCMAT_SQL_PORT || '19812'}`);
    if (process.env.LOCMAT_SQL_DATABASE) {
      parts.push(`DATABASE=${process.env.LOCMAT_SQL_DATABASE}`);
    }
  }
  parts.push(`UID=${process.env.LOCMAT_SQL_USER || ''}`);
  parts.push(`PWD=${process.env.LOCMAT_SQL_PASSWORD || ''}`);
  return parts.join(';');
}

/** Chaîne affichée : le mot de passe est masqué. */
function maskedConnection(text) {
  return text.replace(/PWD=[^;]*/gi, 'PWD=*****');
}

/** Nom de table trouvé dans une ligne de métadonnées. */
function tableName(row) {
  if (!row) return null;
  for (const [key, value] of Object.entries(row)) {
    if (/^table_?(name|sql_?name)$/i.test(key) && typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

async function main() {
  const connection = connectionString();
  if (!/UID=[^;\s]+/.test(connection)) {
    console.error('Compte SQL absent : renseignez LOCMAT_SQL_USER et LOCMAT_SQL_PASSWORD.');
    process.exit(1);
  }

  let odbc;
  try {
    odbc = (await import('odbc')).default;
  } catch {
    console.error('Passerelle `odbc` absente. Installez-la sans toucher package.json :');
    console.error('  npm install --no-save odbc');
    process.exit(2);
  }

  console.log('LocMat — essai de lecture seule');
  console.log(`Connexion : ${maskedConnection(connection)}`);
  console.log('Aucune écriture : chaque requête doit commencer par SELECT.');
  console.log('');

  const watchdog = setTimeout(() => {
    console.error('Délai dépassé (60 s). LocMat ne répond pas.');
    process.exit(1);
  }, WATCHDOG_MS);
  if (typeof watchdog.unref === 'function') watchdog.unref();

  let db;
  try {
    db = await odbc.connect(connection);
  } catch (error) {
    console.error('Connexion refusée :', error.message);
    console.error('Vérifiez le pilote, le port 19812 et le compte de lecture.');
    process.exit(1);
  }

  /** Lance un SELECT et rend ses lignes, ou null si la requête échoue. */
  const read = async (label, sql) => {
    try {
      const rows = await db.query(selectOnly(sql));
      const list = Array.isArray(rows) ? rows : [];
      console.log(`${label} : ${list.length} ligne(s)`);
      return list.slice(0, MAX_ROWS);
    } catch (error) {
      console.log(`${label} : échec — ${error.message}`);
      return null;
    }
  };

  try {
    // Certains serveurs refusent « SELECT 1 » : l'essai continue.
    const ping = await read('Ping (SELECT 1)', 'SELECT 1 AS ping');
    if (!ping) console.log('Le ping échoue. On passe aux tables.');

    const tables =
      (await read('Tables (_USER_TABLES)', 'SELECT * FROM _USER_TABLES')) ??
      (await read('Tables (USER_TABLES)', 'SELECT * FROM USER_TABLES'));

    if (tables && tables.length > 0) {
      const names = tables.map(tableName).filter(Boolean);
      console.log('');
      console.log(`Tables lisibles (${names.length}) :`);
      for (const name of names.slice(0, 200)) console.log(`  - ${name}`);
      if (names.length > 200) console.log(`  … ${names.length - 200} autre(s)`);
    }

    const columns = await read('Colonnes (_USER_COLUMNS)', 'SELECT * FROM _USER_COLUMNS');
    if (columns && columns.length > 0) {
      console.log('');
      console.log('Première colonne de chaque ligne (aperçu) :');
      for (const row of columns.slice(0, 20)) {
        console.log(`  ${Object.values(row).slice(0, 4).join(' | ')}`);
      }
    }

    if (!tables || tables.length === 0) {
      console.log('Aucune table lisible. Vérifiez les droits du compte.');
      process.exitCode = 1;
    }

    console.log('');
    console.log('Aucune écriture. Essai terminé.');
  } finally {
    await db.close().catch(() => {});
    clearTimeout(watchdog);
  }
}

main().catch((error) => {
  console.error('Erreur inattendue :', error.message);
  process.exit(1);
});
