// Détection de l'adresse IPv4 du réseau local (celle des postes clients).
// Aucune adresse n'est écrite en dur : si le serveur change de réseau,
// MediaMTX et le backend suivent au redémarrage.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

// Chemin absolu : `route` ne doit pas dependre du PATH (pm2, reboot).
const ROUTE_BIN = existsSync('/sbin/route') ? '/sbin/route' : 'route';

/** Interface réseau de la route par défaut (réseau des postes clients). */
function defaultInterface() {
  if (process.platform !== 'darwin') return null;
  try {
    const out = execSync(`${ROUTE_BIN} -n get default 2>/dev/null`, { encoding: 'utf8' });
    const m = out.match(/interface:\s*(\S+)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

function isUsableIPv4(n) {
  return n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.');
}

/** Adresse IPv4 du réseau local, ou null si aucune interface ne convient. */
export function getLanIPv4() {
  const nets = networkInterfaces();
  const iface = defaultInterface();
  if (iface && nets[iface]) {
    const found = nets[iface].find(isUsableIPv4);
    if (found) return found.address;
  }
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (isUsableIPv4(n)) return n.address;
    }
  }
  return null;
}
