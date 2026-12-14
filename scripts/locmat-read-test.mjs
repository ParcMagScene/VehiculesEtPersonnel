#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════
// locmat-read-test.mjs — Essai de lecture seule de LocMat
// ═══════════════════════════════════════════════════════════════
// Deux essais, au choix ou ensemble :
//   1. SQL 4D, par ODBC (port 19812) : SELECT seulement.
//   2. REST 4D (port 8080) : des GET seulement pour les données.
//
// Garanties de lecture seule :
//   - Chaque requête SQL passe par `selectOnly()`, qui refuse tout ce
//     qui ne commence pas par SELECT.
//   - Chaque lecture REST est un GET. Seule la connexion de session est
//     un POST (`$catalog/authentify`, mode forceLogin), avec la
//     déconnexion (`logout`) : ces deux appels ne touchent aucune donnée.
//   - Les valeurs des champs ne sont jamais affichées : seulement les
//     noms des champs. Aucune donnée client ne sort.
//
// Essai SQL — passerelle ODBC, à installer une fois (ne touche pas package.json) :
//   npm install --no-save odbc
// Le pilote « 4D ODBC Driver », fourni par 4D, doit être installé sur le Mac.
//
// Réglages SQL :
//   LOCMAT_SQL_CONNECTION   chaîne ODBC complète (prioritaire)
//   LOCMAT_SQL_DSN          nom de la source ODBC
//   LOCMAT_SQL_DRIVER       nom du pilote, ex. « 4D ODBC Driver »
//   LOCMAT_SQL_HOST         défaut : 127.0.0.1
//   LOCMAT_SQL_PORT         défaut : 19812
//   LOCMAT_SQL_DATABASE     nom de la base 4D
//   LOCMAT_SQL_USER         compte de lecture
//   LOCMAT_SQL_PASSWORD     mot de passe du compte
//
// Réglages REST :
//   LOCMAT_REST_URL         défaut : http://127.0.0.1:8080
//   LOCMAT_REST_USER        identifiant LocMat (le nom affiché ne suffit pas)
//   LOCMAT_REST_PASSWORD    mot de passe déjà exporté (pas en argument de commande)
//   LOCMAT_REST_PASSWORD_FILE  fichier qui contient le mot de passe, mode 600
//                           conseillé. Ce fichier est prioritaire.
//   LOCMAT_REST_COOKIE      cookie de session déjà ouvert (pas de connexion)
//   LOCMAT_REST_CLASSES     classes à essayer, séparées par des virgules
//
// Exemples :
//   printf '%s' 'motdepasse' > ~/.locmat.pw && chmod 600 ~/.locmat.pw
//   LOCMAT_REST_USER=identifiant LOCMAT_REST_PASSWORD_FILE=~/.locmat.pw \
//     node scripts/locmat-read-test.mjs
//   LOCMAT_SQL_DSN=LocMat LOCMAT_SQL_USER=lecture LOCMAT_SQL_PASSWORD=secret \
//     node scripts/locmat-read-test.mjs
//
// Codes de sortie : 0 tout va bien, 1 un essai échoue, 2 rien à tester.

import { readFileSync, statSync } from 'node:fs';

const MAX_ROWS = 2000;
const SQL_WATCHDOG_MS = 60_000;
const REST_TIMEOUT_MS = 10_000;
const REST_DEFAULT_URL = 'http://127.0.0.1:8080';
const REST_DEFAULT_CLASSES = ['Affaires', 'Articles', 'Vehicules', 'Interventions'];

/**
 * Mot de passe REST. Lu dans un fichier (LOCMAT_REST_PASSWORD_FILE), ou dans
 * une variable d'environnement déjà exportée (LOCMAT_REST_PASSWORD).
 * Jamais en argument de commande : la valeur resterait dans l'historique du
 * shell et dans la liste des processus. La valeur n'est jamais affichée.
 */
function restPassword() {
  const file = process.env.LOCMAT_REST_PASSWORD_FILE;
  if (!file) return process.env.LOCMAT_REST_PASSWORD || '';

  let mode;
  try {
    mode = statSync(file).mode;
  } catch {
    throw new Error(`Fichier de mot de passe illisible : ${file}`);
  }
  if ((mode & 0o077) !== 0) {
    console.log(`Attention : ${file} est lisible par d'autres comptes. chmod 600 conseillé.`);
  }
  return readFileSync(file, 'utf8').replace(/\r?\n$/, '');
}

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

/** Adresse REST, sans barre finale. */
function restUrl() {
  return (process.env.LOCMAT_REST_URL || REST_DEFAULT_URL).replace(/\/+$/, '');
}

/** Classes REST à essayer. */
function restClasses() {
  const raw = process.env.LOCMAT_REST_CLASSES;
  if (!raw) return REST_DEFAULT_CLASSES;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Cookie de session tiré des en-têtes de réponse. */
function sessionCookie(headers) {
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const raw = list.length > 0 ? list : [headers.get('set-cookie') || ''];
  for (const item of raw) {
    const match = /^(4DSID[^=]*=[^;]+)/.exec(item);
    if (match) return match[1];
  }
  return null;
}

/** Lecture REST avec le cookie de session. Un GET, rien d'autre. */
async function restGet(base, path, cookie) {
  const response = await fetch(`${base}${path}`, {
    method: 'GET',
    headers: cookie ? { Cookie: cookie } : {},
    signal: AbortSignal.timeout(REST_TIMEOUT_MS),
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { __TEXT: text.slice(0, 200) };
  }
  return { status: response.status, body };
}

/** Message d'erreur 4D, ou null. */
function restError(body) {
  const first = Array.isArray(body?.__ERROR) ? body.__ERROR[0] : null;
  return first?.message || null;
}

/** Essai SQL : connexion, ping, tables, colonnes. Rend true si tout va bien. */
async function runSql() {
  const connection = connectionString();
  console.log('LocMat — essai SQL en lecture seule');
  console.log(`Connexion : ${maskedConnection(connection)}`);
  console.log('Aucune écriture : chaque requête doit commencer par SELECT.');
  console.log('');

  let odbc;
  try {
    odbc = (await import('odbc')).default;
  } catch {
    console.error('Passerelle `odbc` absente. Installez-la sans toucher package.json :');
    console.error('  npm install --no-save odbc');
    return false;
  }

  const watchdog = setTimeout(() => {
    console.error('Délai dépassé (60 s). LocMat ne répond pas.');
    process.exit(1);
  }, SQL_WATCHDOG_MS);
  if (typeof watchdog.unref === 'function') watchdog.unref();

  let db;
  try {
    db = await odbc.connect(connection);
  } catch (error) {
    console.error('Connexion refusée :', error.message);
    console.error('Vérifiez le pilote, le port 19812 et le compte de lecture.');
    clearTimeout(watchdog);
    return false;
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

  let ok = true;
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
      ok = false;
    }

    console.log('');
    console.log('Aucune écriture. Essai SQL terminé.');
    return ok;
  } finally {
    await db.close().catch(() => {});
    clearTimeout(watchdog);
  }
}

/**
 * Essai REST : session, catalogue, puis un GET par classe.
 * Rend true si toutes les lectures passent.
 */
async function runRest() {
  const base = restUrl();
  console.log('LocMat — essai REST en lecture seule');
  console.log(`Adresse : ${base}/rest`);
  console.log('Les données sont lues par GET seulement.');
  console.log('');

  let cookie = process.env.LOCMAT_REST_COOKIE || null;
  let openedHere = false;

  if (!cookie) {
    // Seul POST du script : ouvrir la session. Aucune donnée touchée.
    // Mode forceLogin : la connexion passe par ds.authentify, avec
    // [identifiant, mot de passe] dans le corps. `$directory/login` ne
    // donne qu'une session invitée : ne pas l'utiliser.
    let password;
    try {
      password = restPassword();
    } catch (error) {
      console.log(error.message);
      return false;
    }
    try {
      const response = await fetch(`${base}/rest/$catalog/authentify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([process.env.LOCMAT_REST_USER || '', password]),
        signal: AbortSignal.timeout(REST_TIMEOUT_MS),
      });
      cookie = sessionCookie(response.headers);
      const text = (await response.text()).trim();
      console.log(`Connexion REST : HTTP ${response.status} ${text}`);
      if (/incorrect|invalide|invalid|refus|i[ée]chec|wrong/i.test(text)) {
        console.log("Identifiant refusé par LocMat. Le nom affiché n'est pas l'identifiant.");
        console.log("Demandez l'identifiant de connexion exact, puis relancez.");
        return false;
      }
      if (!response.ok || !cookie) {
        console.log('Connexion refusée. Vérifiez le compte et le mot de passe.');
        return false;
      }
      openedHere = true;
    } catch (error) {
      console.log(`LocMat ne répond pas : ${error.message}`);
      return false;
    }
  } else {
    console.log('Session fournie : pas de connexion.');
  }

  let ok = true;
  try {
    const catalog = await restGet(base, '/rest/$catalog', cookie);
    if (catalog.status !== 200) {
      console.log(`Catalogue : HTTP ${catalog.status} — ${restError(catalog.body) || 'refusé'}`);
      return false;
    }
    const classes = Array.isArray(catalog.body?.dataClasses) ? catalog.body.dataClasses : [];
    console.log(`Catalogue : ${classes.length} classe(s) de données`);
    console.log(
      `  ${classes
        .slice(0, 12)
        .map((item) => item.name)
        .join(', ')}`,
    );

    console.log('');
    let refused = 0;
    for (const name of restClasses()) {
      const one = await restGet(base, `/rest/${encodeURIComponent(name)}?$top=1`, cookie);
      if (one.status === 200) {
        const rows = Array.isArray(one.body?.[name]) ? one.body[name] : [];
        const fields =
          rows.length > 0
            ? Object.keys(rows[0])
                .filter((key) => !key.startsWith('__'))
                .slice(0, 25)
            : [];
        console.log(`${name} : HTTP 200, ${rows.length} ligne(s) lue(s)`);
        if (fields.length > 0) console.log(`  champs : ${fields.join(', ')}`);
      } else {
        refused += 1;
        console.log(`${name} : HTTP ${one.status} — ${restError(one.body) || 'refusé'}`);
      }
    }

    if (refused > 0) {
      console.log('');
      console.log(
        `${refused} classe(s) refusée(s). Le compte se connecte mais n'a pas le droit de lire.`,
      );
      console.log(
        "Demandez à l'administrateur LocMat le droit de lecture REST, sans droit d'écriture.",
      );
      ok = false;
    }

    console.log('');
    console.log('Aucune écriture. Essai REST terminé.');
    return ok;
  } finally {
    if (openedHere && cookie) {
      // Seul autre POST : fermer la session. Aucune donnée touchée.
      await fetch(`${base}/rest/$directory/logout`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: '',
        signal: AbortSignal.timeout(REST_TIMEOUT_MS),
      }).catch(() => {});
    }
  }
}

async function main() {
  const hasSql = Boolean(process.env.LOCMAT_SQL_USER);
  const hasRest = Boolean(process.env.LOCMAT_REST_USER || process.env.LOCMAT_REST_COOKIE);

  if (!hasSql && !hasRest) {
    console.error('Rien à tester. Donnez un compte SQL (LOCMAT_SQL_USER)');
    console.error("ou un compte REST (LOCMAT_REST_USER). Voir l'en-tête du script.");
    process.exit(2);
  }

  const results = [];
  if (hasSql) results.push(await runSql());
  if (hasRest) results.push(await runRest());

  if (results.some((ok) => !ok)) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Erreur inattendue :', error.message);
  process.exit(1);
});
