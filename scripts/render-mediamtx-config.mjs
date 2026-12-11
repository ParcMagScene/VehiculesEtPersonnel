// Écrit mediamtx.yml à partir du modèle, avec l'adresse du réseau local
// détectée et le mot de passe du backend. Idempotent.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getLanIPv4 } from '../apps/api/lanIp.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function readPassword() {
  if (process.env.MEDIAMTX_PASSWORD) return process.env.MEDIAMTX_PASSWORD;
  for (const f of ['apps/api/.env', 'apps/api/.env.development']) {
    try {
      const m = readFileSync(join(root, f), 'utf8').match(/^MEDIAMTX_PASSWORD=(.+)$/m);
      if (m) return m[1].trim();
    } catch {
      /* fichier absent : on continue */
    }
  }
  return null;
}

const lanIp = process.env.EMAG_LAN_IP || getLanIPv4();
if (!lanIp) {
  console.error('render-mediamtx-config : aucune adresse IPv4 locale trouvée');
  process.exit(1);
}
const password = readPassword();
if (!password) {
  console.error('render-mediamtx-config : MEDIAMTX_PASSWORD absent des .env');
  process.exit(1);
}

const tpl = readFileSync(join(root, 'mediamtx.yml.tpl'), 'utf8');
const out = tpl.replaceAll('{{LAN_IP}}', lanIp).replaceAll('{{MEDIAMTX_PASSWORD}}', password);
writeFileSync(join(root, 'mediamtx.yml'), out);
console.log(`mediamtx.yml généré pour ${lanIp}:8889 / ${lanIp}:8189`);
