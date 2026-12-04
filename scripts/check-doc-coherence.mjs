import { spawnSync } from 'node:child_process';

import fs from 'fs';
import path from 'path';
import process from 'process';

const rootDir = process.cwd();

const requiredApiModules = [
  { setup: 'setupAuthRoutes', doc: 'auth.md', label: 'Auth & Accès' },
  { setup: 'setupVehicleRoutes', doc: 'vehicles.md', label: 'Véhicules & Réservations' },
  { setup: 'setupPersonsRoutes', doc: 'personnel.md', label: 'Personnel & Planning' },
  { setup: 'setupEquipmentRoutes', doc: 'equipment.md', label: 'Matériel & SAV' },
  { setup: 'setupAffairesRoutes', doc: 'affaires.md', label: 'Affaires' },
  { setup: 'setupOrdersRoutes', doc: 'orders.md', label: 'Commandes & Fournisseurs' },
  { setup: 'setupStockItemsRoutes', doc: 'stock.md', label: 'Stock' },
  { setup: 'setupPlanningRoutes', doc: 'planning.md', label: 'Planning & Tâches' },
  { setup: 'setupSuiviRoutes', doc: 'suivi.md', label: 'Suivi personnel' },
  { setup: 'setupMessagingRoutes', doc: 'messaging.md', label: 'Messagerie' },
  { setup: 'setupLeaveRoutes', doc: 'leaves.md', label: 'Congés' },
  { setup: 'setupAnnuaireClientsRoutes', doc: 'annuaire.md', label: 'Annuaire' },
  { setup: 'setupVideoRoutes', doc: 'video.md', label: 'Vidéo' },
  { setup: 'setupDisplayRoutes', doc: 'display.md', label: 'Affichage TV' },
  { setup: 'setupSonosRoutes', doc: 'sonos.md', label: 'Sonos' },
  { setup: 'setupAttachmentsRoutes', doc: 'attachments.md', label: 'Pièces jointes' },
  { setup: 'setupSupplierCatalogRoutes', doc: 'supplier-catalog.md', label: 'Catalogue fournisseurs' },
  { setup: 'setupInventoryRoutes', doc: 'inventory.md', label: 'Inventaire' },
  { setup: 'setupGoogleRoutes', doc: 'google.md', label: 'Google OAuth2' },
  { setup: 'setupTOTPRoutes', doc: 'totp.md', label: '2FA TOTP' },
  { setup: 'setupProfileRoutes', doc: 'auth.md', label: 'Profil utilisateur' },
];

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

function listMarkdownFiles(relativeDir) {
  const baseDir = path.join(rootDir, relativeDir);
  const results = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        results.push(path.relative(rootDir, absolute).replace(/\\/g, '/'));
      }
    }
  }

  walk(baseDir);
  return results.sort();
}

function fail(errors) {
  console.error('Documentation coherence check failed:\n');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

function getApiRouteCount() {
  const result = spawnSync(process.execPath, ['scripts/audit-routes.mjs', '--count-only'], {
    cwd: rootDir,
    encoding: 'utf8',
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Impossible de compter les routes API: ${result.stderr.trim()}`);
  }

  const count = Number(result.stdout.trim());
  if (!Number.isInteger(count)) {
    throw new Error(`Nombre de routes API invalide: ${result.stdout.trim()}`);
  }
  return count;
}

function isSetupMounted(serverContent, setupName) {
  const escapedName = setupName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escapedName}\\s*\\(\\s*app\\b`);
  return pattern.test(serverContent);
}

function main() {
  const errors = [];
  const fixMode = process.argv.includes('--fix');
  let docsIndexChanged = false;

  const serverContent = read('apps/api/server.js');
  const apiReadme = read('docs/api/README.md');
  let apiIndex = read('docs/API-INDEX.md');
  const apiIndexPath = path.join(rootDir, 'docs/API-INDEX.md');
  const docsIndexPath = path.join(rootDir, 'docs/docs-index.json');
  const docsIndexRaw = read('docs/docs-index.json');
  const docsIndex = JSON.parse(docsIndexRaw);
  const apiRouteCount = getApiRouteCount();

  const docsMarkdownFiles = listMarkdownFiles('docs');
  const apiMarkdownFiles = listMarkdownFiles('docs/api').map((file) => file.replace('docs/api/', ''));

  if (docsIndex.totalFiles !== docsMarkdownFiles.length) {
    if (fixMode) {
      docsIndex.totalFiles = docsMarkdownFiles.length;
      docsIndex.generated = new Date().toISOString().slice(0, 10);
      docsIndexChanged = true;
      console.log(`✏️  docs-index.json totalFiles régénéré: ${docsMarkdownFiles.length}`);
    } else {
      errors.push(
        `docs/docs-index.json totalFiles=${docsIndex.totalFiles} mais ${docsMarkdownFiles.length} fichiers .md ont été trouvés dans docs/ (lancer: npm run docs:fix)`,
      );
    }
  }

  if (docsIndex.totalEndpoints !== apiRouteCount) {
    if (fixMode) {
      docsIndex.totalEndpoints = apiRouteCount;
      docsIndex.generated = new Date().toISOString().slice(0, 10);
      docsIndexChanged = true;
      console.log(`✏️  docs-index.json totalEndpoints régénéré: ${apiRouteCount}`);
    } else {
      errors.push(
        `docs/docs-index.json totalEndpoints=${docsIndex.totalEndpoints} mais ${apiRouteCount} routes API ont été détectées (lancer: npm run docs:fix)`,
      );
    }
  }

  const apiIndexRouteCount = apiIndex.match(
    /^(\*\*Total détecté\*\* : )(\d+)( routes? par `npm run audit:routes`)/m,
  );
  if (!apiIndexRouteCount) {
    errors.push('docs/API-INDEX.md ne contient pas le compteur attendu des routes API');
  } else if (Number(apiIndexRouteCount[2]) !== apiRouteCount) {
    if (fixMode) {
      apiIndex = apiIndex.replace(
        apiIndexRouteCount[0],
        `${apiIndexRouteCount[1]}${apiRouteCount}${apiIndexRouteCount[3]}`,
      );
      fs.writeFileSync(apiIndexPath, apiIndex, 'utf8');
      console.log(`✏️  API-INDEX.md compteur de routes régénéré: ${apiRouteCount}`);
    } else {
      errors.push(
        `docs/API-INDEX.md indique ${apiIndexRouteCount[2]} routes mais ${apiRouteCount} ont été détectées (lancer: npm run docs:fix)`,
      );
    }
  }

  const linkPattern = /\]\((?:<([^>]+)>|([^\s)]+))(?:\s+[^)]*)?\)/g;
  for (const markdownFile of docsMarkdownFiles) {
    const markdown = read(markdownFile)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '')
      .replace(/`+[^`]*`+/g, '');

    for (const match of markdown.matchAll(linkPattern)) {
      const href = (match[1] || match[2]).trim();
      if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href) || href.startsWith('#')) continue;

      const encodedPath = href.split(/[?#]/, 1)[0];
      if (!encodedPath) continue;

      let targetPath;
      try {
        targetPath = decodeURIComponent(encodedPath);
      } catch {
        errors.push(`${markdownFile} contient un lien local mal encodé: ${href}`);
        continue;
      }

      const resolvedPath = path.resolve(rootDir, path.dirname(markdownFile), targetPath);
      if (!fs.existsSync(resolvedPath)) {
        errors.push(`${markdownFile} référence un chemin local absent: ${href}`);
      }
    }
  }

  const indexedApiFiles = (docsIndex.sections?.api?.files || []).map((file) =>
    file.replace('docs/api/', ''),
  );

  for (const apiFile of indexedApiFiles) {
    if (!apiMarkdownFiles.includes(apiFile)) {
      errors.push(`docs/docs-index.json référence un fichier API absent: docs/api/${apiFile}`);
    }
  }

  for (const apiFile of apiMarkdownFiles) {
    if (apiFile === 'README.md') continue;
    if (!indexedApiFiles.includes(apiFile)) {
      errors.push(`docs/api/${apiFile} existe mais n'est pas indexé dans docs/docs-index.json`);
    }
  }

  const linkedDocFiles = Array.from(apiReadme.matchAll(/\[[^\]]+\]\(([^)]+\.md)(?:#[^)]+)?\)/g))
    .map((match) => match[1])
    .filter((file) => file !== 'README.md');

  for (const module of requiredApiModules) {
    if (!isSetupMounted(serverContent, module.setup)) {
      errors.push(`Module actif attendu non détecté dans apps/api/server.js: ${module.setup}`);
    }

    if (!fs.existsSync(path.join(rootDir, 'docs/api', module.doc))) {
      errors.push(`Documentation API manquante pour ${module.label}: docs/api/${module.doc}`);
    }

    if (!linkedDocFiles.includes(module.doc)) {
      errors.push(`docs/api/README.md ne référence pas docs/api/${module.doc} pour ${module.label}`);
    }
  }

  if (docsIndexChanged) {
    fs.writeFileSync(docsIndexPath, JSON.stringify(docsIndex, null, 2) + '\n', 'utf8');
  }

  if (errors.length > 0) {
    fail(errors);
  }

  console.log('Documentation coherence check passed');
  console.log(`- docs/: ${docsMarkdownFiles.length} fichiers Markdown`);
  console.log(`- docs/api/: ${apiMarkdownFiles.length} fichiers Markdown`);
  console.log(`- modules API vérifiés: ${requiredApiModules.length}`);
}

main();
