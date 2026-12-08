/**
 * Navigation dans les dossiers du Mac mini (SSH) ou de la machine locale.
 *
 * Sert à renseigner `serverProjectDir` / `localProjectDir` sans taper de
 * chemin : la console liste les sous-dossiers, les volumes montés (disques
 * réseau compris) et signale les dossiers qui ressemblent au projet eM@g.
 *
 * Une seule commande shell est envoyée par dossier visité : elle affiche le
 * chemin réel, les raccourcis existants puis les sous-dossiers avec leur type.
 */

const MAX_ENTRIES = 400

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

/**
 * @param {string} startPath dossier demandé (vide = dossier du projet)
 * @param {{fallbackToHome?: boolean}} options repli sur $HOME si le dossier
 *   configuré n'existe pas (utile avant la migration sur le mini)
 */
export function buildBrowseCommand(startPath, { fallbackToHome = false } = {}) {
  const cd = startPath
    ? `cd ${quote(startPath)} 2>/dev/null${fallbackToHome ? ' || cd "$HOME"' : ''}`
    : 'cd "$HOME"'
  return [
    `{ ${cd}; } || { echo "__ERR__dossier introuvable"; exit 3; }`,
    'echo "__PWD__$PWD"',
    'for p in "$HOME" /Users /Volumes /opt /srv /var/www; do [ -d "$p" ] && echo "__PLACE__$p"; done',
    'for d in */; do',
    '  [ -d "$d" ] || continue',
    '  n="${d%/}"',
    '  if [ -f "$d/package.json" ] && [ -d "$d/apps/api" ]; then k=project',
    '  elif [ -d "$d/.git" ]; then k=git',
    '  else k=dir; fi',
    `  printf '__DIR__%s\\t%s\\n' "$k" "$n"`,
    'done',
  ].join('\n')
}

/** Analyse la sortie de buildBrowseCommand. */
export function parseBrowseOutput(stdout) {
  const parsed = { path: '', places: [], entries: [] }
  for (const line of String(stdout).split('\n')) {
    if (line.startsWith('__PWD__')) {
      parsed.path = line.slice('__PWD__'.length)
    } else if (line.startsWith('__PLACE__')) {
      parsed.places.push(line.slice('__PLACE__'.length))
    } else if (line.startsWith('__DIR__')) {
      const rest = line.slice('__DIR__'.length)
      const tab = rest.indexOf('\t')
      if (tab === -1) continue
      parsed.entries.push({ kind: rest.slice(0, tab), name: rest.slice(tab + 1) })
    }
  }
  return parsed
}

const PLACE_LABELS = {
  '/Users': 'Utilisateurs',
  '/Volumes': 'Volumes (disques, réseau)',
  '/opt': 'opt (Homebrew)',
  '/srv': 'srv',
  '/var/www': 'var/www',
}

export function placeLabel(place, home) {
  if (place === home) return 'Dossier personnel'
  return PLACE_LABELS[place] || place
}

export { MAX_ENTRIES }
