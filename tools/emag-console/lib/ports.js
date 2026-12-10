/**
 * Mode guidé « ports PROD/infrastructure ».
 *
 * Trois sources de vérité sont modifiées ensemble :
 *   - apps/api/ecosystem.config.cjs (API PORT/HTTPS_PORT, preview --port,
 *     ALLOWED_ORIGINS, URLs MediaMTX) ;
 *   - Caddyfile (http_port/https_port globaux, port alternatif du site,
 *     reverse_proxy vers le preview) ;
 *   - mediamtx.yml (addresses RTSP/WebRTC/API).
 *
 * `scripts/safe-deploy.sh` est aussi mis à jour (ses smoke tests utilisent les
 * ports API en dur), sinon `npm run deploy` échouerait après un changement.
 *
 * Le plan est calculé sans écrire ; l'application écrit des fichiers temporaires,
 * valide la configuration Caddy, sauvegarde puis bascule, redémarre les services
 * et revient en arrière si une étape échoue.
 */
import path from 'node:path'
import { runOnTarget } from './remote.js'

export const GUIDED_PORTS = [
  { key: 'prodHttps', label: 'Caddy HTTPS', where: 'Caddyfile (https_port)' },
  { key: 'caddyHttp', label: 'Caddy HTTP / ACME', where: 'Caddyfile (http_port)' },
  { key: 'caddy', label: 'Caddy port alternatif', where: 'Caddyfile (site :4173)' },
  { key: 'prodFront', label: 'PROD front (preview)', where: 'ecosystem + Caddyfile' },
  { key: 'prodHttpApi', label: 'PROD API HTTP', where: 'ecosystem (PORT)' },
  { key: 'prodHttpsApi', label: 'PROD API HTTPS', where: 'ecosystem (HTTPS_PORT)' },
  { key: 'mediaRtsp', label: 'MediaMTX RTSP', where: 'mediamtx.yml' },
  { key: 'mediaWebrtc', label: 'MediaMTX WebRTC', where: 'mediamtx.yml' },
  { key: 'mediaApi', label: 'MediaMTX API', where: 'mediamtx.yml' },
]

export const FIXED_PORTS = [
  { key: 'tvLegacy', label: 'PROD TV (kiosque)', where: 'apps/api/server.js (TV_PORT)' },
  { key: 'ssh', label: 'SSH', where: 'macOS → Partage → Connexion à distance' },
]

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

function record(edits, label, from, to, extra = {}) {
  if (String(from) === String(to)) return
  edits.push({ label, from: String(from), to: String(to), ...extra })
}

/* ───────────────────────── ecosystem.config.cjs ───────────────────────── */

function updateVitePort(content, port, edits) {
  const re = /("--port",\s*")(\d+)(")/
  const match = content.match(re)
  if (!match) {
    edits.push({ label: 'vite preview --port', from: '(introuvable)', to: String(port), missing: true })
    return content
  }
  record(edits, 'vite preview --port', match[2], port)
  return content.replace(re, `$1${port}$3`)
}

function ensureEnvValue(content, key, value, edits) {
  // `PORT` ne matche pas `HTTPS_PORT` : le nom doit suivre l'indentation.
  const existing = new RegExp(`(^|\\n)([ \\t]*)${key}:\\s*"([^"]*)"`)
  const match = content.match(existing)
  if (match) {
    record(edits, `env ${key}`, match[3], value)
    if (match[3] === String(value)) return content
    return content.replace(existing, (all, lead, indent) => `${lead}${indent}${key}: "${value}"`)
  }
  const anchor = /(env:\s*\{\s*\n\s*NODE_ENV:\s*"production",\n)/
  if (!anchor.test(content)) {
    edits.push({ label: `env ${key}`, from: '(absent)', to: String(value), missing: true })
    return content
  }
  edits.push({ label: `env ${key}`, from: '(absent)', to: String(value) })
  return content.replace(anchor, (all) => `${all}        ${key}: "${value}",\n`)
}

function remapOriginPort(url, config, ports) {
  const explicitPort = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  const pairs = local
    ? [
        [config.ports.prodFront, ports.prodFront],
        [config.ports.caddy, ports.caddy],
        [config.ports.prodHttpApi, ports.prodHttpApi],
        [config.ports.prodHttpsApi, ports.prodHttpsApi],
      ]
    : url.hostname === config.publicHost
      ? [
          [config.ports.caddy, ports.caddy],
          [config.ports.prodHttps, ports.prodHttps],
          [config.ports.prodHttpsApi, ports.prodHttpsApi],
          [config.ports.prodHttpApi, ports.prodHttpApi],
          [config.ports.caddyHttp, ports.caddyHttp],
        ]
      : []
  const match = pairs.find(([from]) => from === explicitPort)
  return match ? match[1] : explicitPort
}

function rewriteOrigins(originsString, config, ports, edits) {
  return originsString
    .split(',')
    .map((raw) => {
      const origin = raw.trim()
      if (!origin) return origin
      let url
      try {
        url = new URL(origin)
      } catch {
        return origin
      }
      const explicitPort = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
      const nextPort = remapOriginPort(url, config, ports)
      if (nextPort === explicitPort) return origin
      const defaultPort = url.protocol === 'https:' ? 443 : 80
      const value = `${url.protocol}//${url.hostname}${nextPort === defaultPort ? '' : `:${nextPort}`}`
      record(edits, 'ALLOWED_ORIGINS', origin, value)
      return value
    })
    .join(',')
}

export function transformEcosystem(content, config, ports) {
  const edits = []
  let next = content

  next = updateVitePort(next, ports.prodFront, edits)
  next = ensureEnvValue(next, 'PORT', ports.prodHttpApi, edits)
  next = ensureEnvValue(next, 'HTTPS_PORT', ports.prodHttpsApi, edits)
  next = ensureEnvValue(next, 'MEDIAMTX_API_URL', `http://127.0.0.1:${ports.mediaApi}`, edits)
  next = ensureEnvValue(next, 'MEDIAMTX_WEBRTC_URL', `http://127.0.0.1:${ports.mediaWebrtc}`, edits)

  const origins = next.match(/ALLOWED_ORIGINS:\s*\n?\s*"([^"]*)"/)
  if (origins) {
    const updated = rewriteOrigins(origins[1], config, ports, edits)
    if (updated !== origins[1]) next = next.replace(origins[1], updated)
  }

  return { content: next, edits }
}

/* ─────────────────────────────── Caddyfile ─────────────────────────────── */

function ensureGlobalOption(content, name, value, edits) {
  const re = new RegExp(`(^|\\n)([ \\t]*)${name}[ \\t]+(\\d+)`)
  const match = content.match(re)
  if (match) {
    record(edits, `Caddyfile ${name}`, match[3], value)
    if (Number(match[3]) === value) return content
    return content.replace(re, (all, lead, indent) => `${lead}${indent}${name} ${value}`)
  }
  // Bloc global : première ligne réduite à « { ». Les commentaires et lignes
  // vides avant lui sont normaux (en-tête du Caddyfile) et ne doivent pas
  // faire croire que le bloc manque.
  const anchor = /^([ \t]*\{[ \t]*\r?\n)/m
  if (!anchor.test(content)) {
    edits.push({ label: `Caddyfile ${name}`, from: '(bloc global absent)', to: String(value), missing: true })
    return content
  }
  edits.push({ label: `Caddyfile ${name}`, from: '(absent)', to: String(value) })
  return content.replace(anchor, (all, block) => `${block}        ${name} ${value}\n`)
}

export function transformCaddyfile(content, config, ports) {
  const edits = []
  let next = ensureGlobalOption(content, 'http_port', ports.caddyHttp, edits)
  next = ensureGlobalOption(next, 'https_port', ports.prodHttps, edits)

  const lines = next.split('\n')
  const isSite = (line) => line.includes(config.publicHost) && line.includes('{') && !line.includes('#')
  // Un bloc `http://… { redir }` en tête de fichier ne doit pas être pris pour
  // le site : on garde le bloc HTTPS (ou, à défaut, un bloc sans schéma).
  const plain = lines.findIndex((line) => isSite(line) && !line.trim().startsWith('http://'))
  const index = plain !== -1 ? plain : lines.findIndex(isSite)
  if (index === -1) {
    edits.push({
      label: `site ${config.publicHost}`,
      from: '(introuvable)',
      to: String(ports.caddy),
      missing: true,
    })
  } else {
    const indent = lines[index].match(/^[ \t]*/)[0]
    const raw = lines[index].trim()
    const scheme = (raw.match(/^https?:\/\//) || [''])[0]
    // Un port déjà écrit sur la ligne est conservé (et remappé). Les noms public
    // et LAN sont ajoutés s'ils manquent : aucune adresse ne disparaît, et aucun
    // port n'est inventé (une adresse en double ferait refuser le Caddyfile).
    const hosts = []
    for (const token of raw.replace(/\{.*/, '').split(',')) {
      // trim avant le motif « fin de chaîne » : le dernier nom garde l'espace
      // qui précède « { ».
      const item = token.trim().replace(/^https?:\/\//, '')
      const match = item.match(/:(\d+)$/)
      const value = match ? Number(match[1]) : null
      const host = item.replace(/:\d+$/, '')
      const port = value === config.ports.caddy ? ports.caddy : value
      // Une ligne peut déclarer le même nom sur deux ports : le doublon se juge
      // sur le couple nom + port.
      if (host && !hosts.some((entry) => entry.host === host && entry.port === port)) {
        hosts.push({ host, port })
      }
    }
    // Les noms absents (public, LAN) reprennent le port déjà écrit sur la ligne.
    // Aucun port nouveau n'est inventé : le fichier DEV sur :8443 reste sur
    // :8443, et le nom public n'y ouvre pas un site sur 443.
    for (const name of [config.publicHost || '', config.lanHost || '']) {
      const host = name.trim().replace(/^https?:\/\//, '')
      if (host && !hosts.some((entry) => entry.host === host)) {
        hosts.push({ host, port: hosts.length > 0 ? hosts[0].port : null })
      }
    }
    const addresses = hosts.map(({ host, port }) => `${scheme}${host}${port === null ? '' : `:${port}`}`)
    const updated = `${indent}${addresses.join(', ')} {`
    record(edits, `site ${config.publicHost}`, raw, updated.trim())
    lines[index] = updated
    next = lines.join('\n')
  }

  // Le port alternatif peut aussi être porté par un second bloc de site : on le
  // renomme pour ne pas laisser un bloc sur l'ancien port.
  if (Number.isInteger(config.ports.caddy) && ports.caddy !== config.ports.caddy) {
    const stale = new RegExp(`:${config.ports.caddy}\\b`, 'g')
    next = next
      .split('\n')
      .map((line) => (isSite(line) ? line.replace(stale, `:${ports.caddy}`) : line))
      .join('\n')
    record(edits, 'site port alternatif', `:${config.ports.caddy}`, `:${ports.caddy}`)
  }

  const oldFront = config.ports.prodFront
  const proxy = new RegExp(`(reverse_proxy\\s+localhost:)${oldFront}\\b`, 'g')
  const matches = next.match(proxy)
  if (matches?.length) {
    record(edits, 'reverse_proxy front', `localhost:${oldFront}`, `localhost:${ports.prodFront}`)
    next = next.replace(proxy, `$1${ports.prodFront}`)
  }

  return { content: next, edits }
}

/* ────────────────────────────── mediamtx.yml ────────────────────────────── */

function updateAddress(content, key, port, edits) {
  const re = new RegExp(`(^[ \\t]*${key}:[ \\t]*)([^\\s#]+)`, 'm')
  const match = content.match(re)
  if (!match) {
    edits.push({ label: key, from: '(introuvable)', to: String(port), missing: true })
    return content
  }
  const value = match[2]
  const updated = /:\d+$/.test(value) ? value.replace(/:(\d+)$/, `:${port}`) : `${value}:${port}`
  record(edits, key, value, updated)
  if (updated === value) return content
  return content.replace(re, `$1${updated}`)
}

export function transformMediamtx(content, _config, ports) {
  const edits = []
  let next = updateAddress(content, 'rtspAddress', ports.mediaRtsp, edits)
  next = updateAddress(next, 'webrtcAddress', ports.mediaWebrtc, edits)
  next = updateAddress(next, 'apiAddress', ports.mediaApi, edits)
  return { content: next, edits }
}

/* ───────────────────────────── safe-deploy.sh ───────────────────────────── */

export function transformDeployScript(content, config, ports) {
  const edits = []
  let next = content
  const pairs = [
    [`localhost:${config.ports.prodHttpApi}`, `localhost:${ports.prodHttpApi}`],
    [`localhost:${config.ports.prodHttpsApi}`, `localhost:${ports.prodHttpsApi}`],
  ]
  for (const [from, to] of pairs) {
    if (from === to || !next.includes(from)) continue
    const count = next.split(from).length - 1
    record(edits, 'smoke test', from, to)
    next = next.split(from).join(to)
    if (count > 1) edits.at(-1).count = count
  }
  return { content: next, edits }
}

/* ───────────────────────────── planification ───────────────────────────── */

function projectDir(config, target) {
  return target === 'local' ? config.localProjectDir : config.serverProjectDir
}

/** Binaire et Caddyfile à utiliser : les chemins dépendent de la cible. */
function caddyPaths(config, target) {
  return target === 'server'
    ? { bin: config.serverCaddyBin, file: config.serverCaddyfilePath }
    : { bin: config.caddyBin, file: config.caddyfilePath }
}

function fileList(config, target) {
  const dir = projectDir(config, target)
  return [
    {
      id: 'ecosystem',
      label: 'apps/api/ecosystem.config.cjs',
      path: path.posix.join(dir, 'apps/api/ecosystem.config.cjs'),
      transform: transformEcosystem,
      required: true,
    },
    {
      id: 'caddy',
      label: 'Caddyfile',
      path: caddyPaths(config, target).file,
      transform: transformCaddyfile,
      required: true,
    },
    {
      id: 'mediamtx',
      label: 'mediamtx.yml',
      path: path.posix.join(dir, 'mediamtx.yml'),
      transform: transformMediamtx,
      required: false,
    },
    {
      id: 'deploy',
      label: 'scripts/safe-deploy.sh',
      path: path.posix.join(dir, 'scripts/safe-deploy.sh'),
      transform: transformDeployScript,
      required: false,
    },
  ]
}

export function validateGuidedValues(values, config) {
  const port = {}
  for (const { key } of GUIDED_PORTS) {
    const value = Number(values?.[key])
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      return { ok: false, error: `port ${key} invalide (1–65535)` }
    }
    port[key] = value
  }
  // Vérifie chaque port guidé contre *tous* les autres (fixes, DEV, console) :
  // sinon un port PROD pouvait être réglé sur celui de la TV, du SSH ou du DEV.
  const all = { ...config.ports, ...port, consolePort: config.consolePort }
  for (const { key } of GUIDED_PORTS) {
    const value = port[key]
    for (const [otherKey, otherValue] of Object.entries(all)) {
      if (otherKey === key || otherValue !== value) continue
      return { ok: false, error: `port ${value} utilisé deux fois (${otherKey} et ${key})` }
    }
  }
  return { ok: true, values: port }
}

/** Vérifie, sur la cible, que le binaire Caddy et le Caddyfile existent. */
async function checkCaddyPaths(config, target) {
  const caddy = caddyPaths(config, target)
  const command =
    `[ -x ${quote(caddy.bin)} ] && echo bin-ok || echo bin-absent; ` +
    `[ -f ${quote(caddy.file)} ] && echo file-ok || echo file-absent`
  const result = await runOnTarget(config, target, command, { timeoutMs: 15_000, cwd: '/' })
  const output = `${result.stdout}${result.stderr}`
  return { bin: output.includes('bin-ok'), caddyfile: output.includes('file-ok') }
}

async function computePlan(config, target, rawValues) {
  const validated = validateGuidedValues(rawValues, config)
  if (!validated.ok) return validated
  const ports = validated.values
  const files = fileList(config, target)
  const [reads, found] = await Promise.all([
    Promise.all(
      files.map((file) =>
        runOnTarget(config, target, `cat ${quote(file.path)}`, { timeoutMs: 15_000, cwd: '/' }),
      ),
    ),
    checkCaddyPaths(config, target),
  ])

  // Le fichier peut avoir dérivé de la config (bascule serveur/local, édition
  // manuelle) : on réécrit les anciennes valeurs du front depuis le fichier,
  // sinon le reverse_proxy Caddy garderait l'ancien port.
  const ecosystemIndex = files.findIndex((file) => file.id === 'ecosystem')
  const ecosystemRead = ecosystemIndex >= 0 ? reads[ecosystemIndex] : null
  const preview = ecosystemRead?.code === 0 ? ecosystemRead.stdout.match(/("--port",\s*")(\d+)(")/) : null
  const sourceFront = preview ? Number(preview[2]) : config.ports.prodFront
  const transformConfig =
    sourceFront === config.ports.prodFront
      ? config
      : { ...config, ports: { ...config.ports, prodFront: sourceFront } }

  const totalEdits = []
  const warnings = []
  const results = files.map((file, index) => {
    const read = reads[index]
    const base = { id: file.id, label: file.label, path: file.path }
    if (read.code !== 0) {
      const error = (read.stderr || read.stdout || 'fichier illisible').trim().slice(-300)
      if (file.required) return { ...base, changed: false, edits: [], error, required: true }
      return { ...base, changed: false, edits: [], error, required: false }
    }
    const transformed = file.transform(read.stdout, transformConfig, ports)
    for (const edit of transformed.edits) totalEdits.push(edit)
    return {
      ...base,
      changed: transformed.edits.some((edit) => !edit.missing) || transformed.content !== read.stdout,
      edits: transformed.edits,
      content: transformed.content,
      original: read.stdout,
      error: null,
      required: file.required,
    }
  })

  // Un fichier optionnel illisible ne bloque que si ses ports changent.
  const mediaChanged =
    ports.mediaRtsp !== config.ports.mediaRtsp ||
    ports.mediaWebrtc !== config.ports.mediaWebrtc ||
    ports.mediaApi !== config.ports.mediaApi
  const missing = results.filter(
    (file) => file.error && (file.required || (file.id === 'mediamtx' && mediaChanged)),
  )
  const missingFields = totalEdits.filter((edit) => edit.missing)

  if (ports.caddy !== config.ports.caddy) {
    warnings.push(
      'Le port alternatif est utilisé par des QR codes gravés (documents) : vérifiez-les après le changement.',
    )
  }
  if (ports.prodHttps !== config.ports.prodHttps || ports.caddyHttp !== config.ports.caddyHttp) {
    warnings.push('La redirection NAT du routeur (80/443) doit être mise à jour pour les nouveaux ports.')
  }
  if (ports.caddyHttp !== config.ports.caddyHttp) {
    warnings.push(
      'Le port 80 sert au challenge ACME de Let’s Encrypt : le changer peut empêcher le renouvellement du certificat.',
    )
  }
  if (ports.prodFront !== sourceFront) {
    warnings.push('Le front preview est redémarré : quelques secondes d’indisponibilité du site.')
  }
  if (results.find((file) => file.id === 'mediamtx' && file.changed)) {
    warnings.push('MediaMTX est redémarré : les flux vidéo sont coupés quelques secondes.')
  }

  // Les chemins Caddy viennent de la config de la console : s'ils sont faux pour
  // cette cible, l'application échouerait au milieu du script. On bloque donc
  // dès le plan, avant toute écriture.
  const caddy = caddyPaths(config, target)
  const caddyPathsErrors = []
  if (!found.bin) {
    caddyPathsErrors.push(`binaire Caddy introuvable ou non exécutable : ${caddy.bin}`)
  }
  if (!found.caddyfile) {
    caddyPathsErrors.push(`Caddyfile introuvable : ${caddy.file}`)
  }

  // Une instance secondaire (DEV) coupe la redirection automatique pour ne pas
  // prendre le port 80 : lui écrire http_port/https_port volerait les ports de
  // l'instance PROD du même Mac.
  const caddyFile = results.find((file) => file.id === 'caddy')
  const secondaryInstance =
    /auto_https\s+disable_redirects|admin\s+off/.test(caddyFile?.original || '') &&
    (caddyFile?.edits || []).some(
      (edit) => edit.label === 'Caddyfile http_port' || edit.label === 'Caddyfile https_port',
    )
  const caddyScopeErrors = secondaryInstance
    ? [
        `Caddyfile d'instance secondaire (${caddy.file}) : il désactive la redirection ` +
          `automatique pour laisser les ports 80 et 443 à l'instance PROD de ce Mac. ` +
          `Le plan ne peut pas y écrire http_port/https_port : utilisez le Caddyfile de la PROD.`,
      ]
    : []

  const usable = results.filter((file) => !file.error)
  const changed = usable.some((file) => file.changed)

  return {
    ok:
      missing.length === 0 &&
      missingFields.length === 0 &&
      caddyPathsErrors.length === 0 &&
      caddyScopeErrors.length === 0,
    target,
    projectDir: projectDir(config, target),
    values: ports,
    // `content`/`original` restent internes (utilisés par l'application) et
    // sont retirés de la réponse HTTP par `publicPlan`.
    files: results,
    warnings,
    changed,
    error:
      caddyPathsErrors.length > 0
        ? `${caddyPathsErrors.join(' ; ')}. Vérifiez caddyBin/caddyfilePath (local) et serverCaddyBin/serverCaddyfilePath (serveur).`
        : caddyScopeErrors.length > 0
          ? caddyScopeErrors.join(' ; ')
          : missing.length > 0
            ? missing.map((file) => `${file.label} : ${file.error}`).join(' ; ')
            : missingFields.length > 0
              ? `Motifs introuvables : ${missingFields.map((edit) => edit.label).join(', ')}`
              : null,
  }
}

function publicPlan(plan) {
  return {
    ...plan,
    files: (plan.files || []).map(({ content, original, ...rest }) => rest),
  }
}

export async function planPortChanges(config, target, rawValues) {
  return publicPlan(await computePlan(config, target, rawValues))
}

/* ─────────────────────────────── application ───────────────────────────── */

function restartNeeds(plan, changedIds) {
  // Le fichier fait foi : si la config et les fichiers ont dérivé, le port
  // peut être identique à la config alors que le fichier change quand même.
  const front = Boolean(
    plan.files
      .find((file) => file.id === 'ecosystem')
      ?.edits.some((edit) => edit.label === 'vite preview --port'),
  )
  return {
    // Le front n'a pas de proxy en production : inutile de le redémarrer si
    // seul un port API/Caddy change (moins de coupure, moins d'échecs).
    front,
    media: changedIds.has('mediamtx'),
    caddy: changedIds.has('caddy'),
  }
}

function restartCommands(config, ports, needs, caddy) {
  const { bin } = config.pm2
  const lines = [
    `PORT=${ports.prodHttpApi} HTTPS_PORT=${ports.prodHttpsApi} ` +
      `MEDIAMTX_API_URL=http://127.0.0.1:${ports.mediaApi} ` +
      `MEDIAMTX_WEBRTC_URL=http://127.0.0.1:${ports.mediaWebrtc} ` +
      `${bin} restart ${quote(config.pm2.api)} --update-env`,
  ]
  if (needs.front) {
    lines.push(
      `${bin} delete ${quote(config.pm2.web)} >/dev/null 2>&1 || true`,
      `${bin} start apps/api/ecosystem.config.cjs --only ${quote(config.pm2.web)} --update-env`,
    )
  }
  if (needs.media) {
    lines.push(`${bin} restart ${quote(config.pm2.media)} --update-env`)
  }
  if (needs.caddy) {
    lines.push(`${quote(caddy.bin)} reload --config "$caddy" --adapter caddyfile`)
  }
  return lines.join('\n')
}

function rollbackCommands(config, needs, caddy) {
  const { bin, api, web, media } = config.pm2
  const lines = [
    `  ${bin} delete ${needs.front ? `${quote(web)} ${quote(api)}` : quote(api)} >/dev/null 2>&1`,
    `  ${bin} start apps/api/ecosystem.config.cjs --only ${quote(api)} --update-env >/dev/null 2>&1`,
  ]
  if (needs.front) {
    lines.push(
      `  ${bin} start apps/api/ecosystem.config.cjs --only ${quote(web)} --update-env >/dev/null 2>&1`,
    )
  }
  if (needs.media) {
    lines.push(`  ${bin} restart ${quote(media)} --update-env >/dev/null 2>&1`)
  }
  if (needs.caddy) {
    lines.push(`  ${quote(caddy.bin)} reload --config "$caddy" --adapter caddyfile >/dev/null 2>&1`)
  }
  return lines
}

function buildApplyScript(config, target, plan, { healthAttempts = 30, frontAttempts = 20 } = {}) {
  const dir = projectDir(config, target)
  const caddy = caddyPaths(config, target)
  const usable = plan.files.filter((file) => !file.error && file.changed)
  const paths = usable.map((file) => file.path)
  const needs = restartNeeds(plan, new Set(usable.map((file) => file.id)))
  const lines = [
    'set -e',
    `cd ${quote(dir)}`,
    `caddy=${quote(caddy.file)}`,
    'swapped=0',
    'success=0',
    'rollback() {',
    '  set +e',
    '  echo "↩︎ Échec — restauration…"',
    '  if [ "$swapped" != 1 ]; then',
  ]
  for (const filePath of paths) {
    lines.push(`    rm -f ${quote(filePath)}.emag-new`)
  }
  lines.push('    return 0', '  fi')
  for (const filePath of paths) {
    lines.push(
      `  [ -f ${quote(filePath)}.emag-bak ] && cp ${quote(filePath)}.emag-bak ${quote(filePath)}`,
    )
  }
  lines.push(...rollbackCommands(config, needs, caddy))
  for (const filePath of paths) {
    lines.push(`  rm -f ${quote(filePath)}.emag-new`)
  }
  lines.push(
    '  echo "↩︎ Configuration précédente restaurée (vérifiez pm2 list et Caddy)."',
    '}',
    // EXIT (et non ERR) : les échecs de santé utilisent `exit 4/5`.
    'trap \'if [ "$success" != 1 ]; then rollback; fi\' EXIT',
  )

  for (const file of usable) {
    const encoded = Buffer.from(file.content, 'utf8').toString('base64')
    lines.push(`f=${quote(file.path)}`)
    lines.push(`printf '%s' '${encoded}' | openssl base64 -d -A > "$f.emag-new"`)
  }

  if (needs.caddy) {
    lines.push(`${quote(caddy.bin)} validate --config "$caddy.emag-new" --adapter caddyfile`)
  }

  for (const filePath of paths) {
    lines.push(`[ ! -f ${quote(filePath)} ] || cp ${quote(filePath)} ${quote(filePath)}.emag-bak`)
  }
  // `swapped` est posé avant les `mv` : si une bascule échoue à mi-chemin, le
  // trap restaure toutes les sauvegardes au lieu de laisser un mélange.
  lines.push('swapped=1')
  for (const filePath of paths) {
    lines.push(`mv ${quote(filePath)}.emag-new ${quote(filePath)}`)
  }
  lines.push(restartCommands(config, plan.values, needs, caddy))

  // Vérifications post-redémarrage (échec => rollback via trap).
  lines.push(
    'ok=0',
    `for i in $(seq 1 ${healthAttempts}); do`,
    `  curl -fsSk -o /dev/null "https://127.0.0.1:${plan.values.prodHttpsApi}/api/health" && ok=1 && break`,
    `  curl -fsS -o /dev/null "http://127.0.0.1:${plan.values.prodHttpApi}/api/health" && ok=1 && break`,
    '  sleep 1',
    'done',
    '[ "$ok" = 1 ] || { echo "❌ API PROD ne répond pas sur le nouveau port"; exit 4; }',
  )
  if (needs.front) {
    lines.push(
      'front_ok=0',
      `for i in $(seq 1 ${frontAttempts}); do`,
      `  curl -fsS -o /dev/null "http://127.0.0.1:${plan.values.prodFront}/" && front_ok=1 && break`,
      '  sleep 1',
      'done',
      '[ "$front_ok" = 1 ] || { echo "❌ Front preview ne répond pas"; exit 5; }',
    )
  }
  lines.push(
    'success=1',
    'trap - EXIT',
    'echo "✅ Fichiers écrits et services redémarrés."',
    'echo "Sauvegardes : *.emag-bak"',
  )

  return lines.join('\n')
}

export async function applyPortChanges(
  config,
  target,
  rawValues,
  { timeoutMs = 240_000, healthAttempts = 30, frontAttempts = 20 } = {},
) {
  const plan = await computePlan(config, target, rawValues)
  if (!plan.ok) return { ...publicPlan(plan), applied: false }
  if (!plan.changed) {
    return {
      ...publicPlan(plan),
      applied: false,
      message: 'Aucun changement : les fichiers sont déjà à jour.',
    }
  }
  const result = await runOnTarget(
    config,
    target,
    buildApplyScript(config, target, plan, { healthAttempts, frontAttempts }),
    { timeoutMs, cwd: '/' },
  )
  return {
    ...publicPlan(plan),
    applied: result.code === 0,
    ok: result.code === 0,
    code: result.code,
    durationMs: result.durationMs,
    output: (result.stdout || '').trim(),
    error:
      result.code === 0
        ? ''
        : (result.stderr || result.stdout || 'échec de l’application').trim().slice(-800),
  }
}
