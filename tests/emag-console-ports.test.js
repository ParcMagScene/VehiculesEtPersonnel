/**
 * Tests de régression du mode guidé « ports » de la console eM@g.
 *
 * Couvre les transformations de fichiers, la validation des ports et le
 * rollback réel (fichiers restaurés, services relancés, temporaires nettoyés)
 * avec des binaires pm2/Caddy factices et des ports libres.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  applyPortChanges,
  planPortChanges,
  transformCaddyfile,
  transformDeployScript,
  transformEcosystem,
  transformMediamtx,
  validateGuidedValues,
} from '../tools/emag-console/lib/ports.js'
import { defaultConfig } from '../tools/emag-console/lib/config.js'

const ECOSYSTEM = `module.exports = {
  apps: [
    {
      name: "vehicules-backend",
      env: {
        NODE_ENV: "production",
        ALLOWED_ORIGINS:
          "http://localhost:4173,http://localhost:4273,http://127.0.0.1:3002,http://magsav.duckdns.org:3002,https://magsav.duckdns.org:3443,https://magsav.duckdns.org",
      },
    },
    {
      name: "vehicules",
      args: ["vite", "preview", "--host", "127.0.0.1", "--port", "4273", "--strictPort"],
    },
  ],
}
`

const CADDY = `{
    servers {
        protocols h1 h2
    }
}

magsav.duckdns.org, magsav.duckdns.org:4173 {
    reverse_proxy localhost:4273
}
`

const MEDIAMTX = `apiAddress: :9997
webrtcAddress: :8889
rtspAddress: :8554
`

const DEPLOY = `#!/bin/bash
curl -fsS http://localhost:3002/api/health
curl -fsSk https://localhost:3443/api/health
`

function values(patch = {}) {
  return { ...defaultConfig().ports, ...patch }
}

// Les fixtures de ce fichier décrivent magsav.duckdns.org, alors que la config
// par défaut vise le serveur local : on fixe le nom public pour les tests.
function fixtureConfig() {
  return { ...defaultConfig(), publicHost: 'magsav.duckdns.org', lanHost: 'magsav.duckdns.org' }
}

function makeSandbox({ caddyFails = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emag-console-test-'))
  const files = {
    ecosystem: path.join(dir, 'apps/api/ecosystem.config.cjs'),
    caddy: path.join(dir, 'Caddyfile'),
    mediamtx: path.join(dir, 'mediamtx.yml'),
    deploy: path.join(dir, 'scripts/safe-deploy.sh'),
  }
  fs.mkdirSync(path.dirname(files.ecosystem), { recursive: true })
  fs.mkdirSync(path.dirname(files.deploy), { recursive: true })
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true })
  fs.writeFileSync(files.ecosystem, ECOSYSTEM)
  fs.writeFileSync(files.caddy, CADDY)
  fs.writeFileSync(files.mediamtx, MEDIAMTX)
  fs.writeFileSync(files.deploy, DEPLOY)

  const log = path.join(dir, 'commands.log')
  const pm2 = path.join(dir, 'bin/pm2')
  const caddy = path.join(dir, 'bin/caddy')
  fs.writeFileSync(pm2, `#!/bin/bash\necho "pm2 $*" >> ${JSON.stringify(log)}\nexit 0\n`, {
    mode: 0o755,
  })
  fs.writeFileSync(
    caddy,
    caddyFails
      ? `#!/bin/bash\necho "caddy $*" >> ${JSON.stringify(log)}\necho "Caddyfile invalide (test)" >&2\nexit 1\n`
      : `#!/bin/bash\necho "caddy $*" >> ${JSON.stringify(log)}\nexit 0\n`,
    { mode: 0o755 },
  )
  fs.chmodSync(pm2, 0o755)
  fs.chmodSync(caddy, 0o755)

  const base = fixtureConfig()
  const config = {
    ...base,
    localProjectDir: dir,
    caddyfilePath: files.caddy,
    caddyBin: caddy,
    pm2: { ...base.pm2, bin: pm2 },
  }

  return {
    dir,
    files,
    config,
    log,
    read(key) {
      return fs.readFileSync(files[key], 'utf8')
    },
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

function startHttpServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200)
      res.end('ok')
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

async function freePort() {
  const { server, port } = await startHttpServer()
  await new Promise((resolve) => server.close(resolve))
  return port
}

test('ecosystem : preview, env, origines locales et publiques', () => {
  const ports = values({
    prodFront: 5000,
    prodHttpApi: 5001,
    prodHttpsApi: 5002,
    prodHttps: 8443,
  })
  const { content } = transformEcosystem(ECOSYSTEM, fixtureConfig(), ports)

  assert.match(content, /"--port", "5000"/)
  assert.match(content, /PORT: "5001"/)
  assert.match(content, /HTTPS_PORT: "5002"/)
  assert.match(content, /MEDIAMTX_API_URL: "http:\/\/127\.0\.0\.1:9997"/)
  assert.match(content, /MEDIAMTX_WEBRTC_URL: "http:\/\/127\.0\.0\.1:8889"/)

  const origins = content.match(/ALLOWED_ORIGINS:\s*\n?\s*"([^"]*)"/)[1].split(',')
  for (const origin of [
    'http://localhost:5000',
    'http://localhost:4173',
    'http://127.0.0.1:5001',
    'http://magsav.duckdns.org:5001',
    'https://magsav.duckdns.org:5002',
    'https://magsav.duckdns.org:8443',
  ]) {
    assert.ok(origins.includes(origin), `origine absente : ${origin}`)
  }
  assert.ok(!origins.includes('http://localhost:4273'))
  assert.ok(!origins.includes('http://127.0.0.1:3002'))

  // Une seconde passe ne doit pas dupliquer les variables d’environnement.
  assert.equal(transformEcosystem(content, fixtureConfig(), ports).content, content)
})

test('Caddyfile : ports globaux, site et reverse_proxy', () => {
  const ports = values({ prodHttps: 8443, caddyHttp: 8080, caddy: 5000, prodFront: 5000 })
  const { content } = transformCaddyfile(CADDY, fixtureConfig(), ports)

  assert.match(content, /https_port 8443/)
  assert.match(content, /http_port 8080/)
  assert.match(content, /magsav\.duckdns\.org, magsav\.duckdns\.org:5000 \{/)
  assert.match(content, /reverse_proxy localhost:5000/)
})

test('Caddyfile réel : en-tête commenté, redirection et second bloc de site', () => {
  // Forme du Caddyfile de production : commentaires en tête (le bloc global
  // n'est pas sur la première ligne), bloc de redirection du port 80, site
  // HTTPS, puis un second bloc pour le port 4173 des QR déjà imprimés.
  const content = [
    '# Caddy — PROD avec HTTPS local',
    '# commentaires de garde',
    '{',
    '\tservers {',
    '\t\tprotocols h1 h2',
    '\t}',
    '}',
    '',
    'http://srv-locmat.local, http://192.168.30.250 {',
    '\tredir https://{host}{uri} permanent',
    '}',
    '',
    'https://srv-locmat.local, https://192.168.30.250 {',
    '\ttls internal',
    '\treverse_proxy localhost:4273',
    '}',
    '',
    'https://srv-locmat.local:4173, https://192.168.30.250:4173 {',
    '\ttls internal',
    '\treverse_proxy localhost:4273',
    '}',
    '',
  ].join('\n')
  const config = { ...fixtureConfig(), publicHost: 'srv-locmat.local', lanHost: 'srv-locmat.local' }
  const { content: out, edits } = transformCaddyfile(
    content,
    config,
    values({ caddyHttp: 8080, prodHttps: 8443, caddy: 5000, prodFront: 5000 }),
  )

  assert.match(out, /http_port 8080/)
  assert.match(out, /https_port 8443/)
  // La redirection du port 80 reste intacte.
  assert.match(out, /http:\/\/srv-locmat\.local, http:\/\/192\.168\.30\.250 \{\n\tredir /)
  // Le site HTTPS ne bouge pas et ne reçoit aucune adresse en double.
  assert.match(out, /^https:\/\/srv-locmat\.local, https:\/\/192\.168\.30\.250 \{$/m)
  // Le port alternatif est renommé sur son propre bloc.
  assert.match(out, /https:\/\/srv-locmat\.local:5000, https:\/\/192\.168\.30\.250:5000 \{/)
  assert.ok(!out.includes(':4173'), 'aucun bloc ne reste sur 4173')
  assert.ok(!edits.some((edit) => edit.missing), 'aucun motif ne doit manquer')
})

test('plan : binaire Caddy absent signalé avant toute écriture', async () => {
  const sandbox = makeSandbox()
  try {
    const config = { ...sandbox.config, caddyBin: path.join(sandbox.dir, 'bin/caddy-absent') }
    const plan = await planPortChanges(config, 'local', values())

    assert.equal(plan.ok, false)
    assert.match(plan.error, /binaire Caddy introuvable/)
    assert.ok(!fs.existsSync(`${sandbox.files.ecosystem}.emag-new`), 'aucune écriture temporaire')
  } finally {
    sandbox.cleanup()
  }
})

test('plan : Caddyfile absent signalé avant toute écriture', async () => {
  const sandbox = makeSandbox()
  try {
    const config = { ...sandbox.config, caddyfilePath: path.join(sandbox.dir, 'absent.Caddyfile') }
    const plan = await planPortChanges(config, 'local', values())

    assert.equal(plan.ok, false)
    assert.match(plan.error, /Caddyfile introuvable/)
    assert.ok(!fs.existsSync(`${sandbox.files.ecosystem}.emag-new`), 'aucune écriture temporaire')
  } finally {
    sandbox.cleanup()
  }
})

test('plan : refuse les ports PROD sur un Caddyfile d’instance secondaire', async () => {
  const sandbox = makeSandbox()
  try {
    // Forme du Caddyfile DEV : redirection automatique coupée pour laisser les
    // ports 80/443 à l’instance PROD du même poste.
    fs.writeFileSync(
      sandbox.files.caddy,
      [
        '# Caddy — instance DEV',
        '{',
        '\tadmin off',
        '\tauto_https disable_redirects',
        '}',
        '',
        'https://magsav.duckdns.org:8443 {',
        '\ttls internal',
        '\treverse_proxy 127.0.0.1:5174',
        '}',
        '',
      ].join('\n'),
    )
    const plan = await planPortChanges(sandbox.config, 'local', values())

    assert.equal(plan.ok, false)
    assert.match(plan.error, /instance secondaire/)
    assert.match(plan.error, /80 et 443/)
  } finally {
    sandbox.cleanup()
  }
})

test('mediamtx et smoke tests du script de déploiement', () => {
  const media = transformMediamtx(
    MEDIAMTX,
    defaultConfig(),
    values({ mediaRtsp: 9554, mediaWebrtc: 9889, mediaApi: 9998 }),
  ).content
  assert.match(media, /rtspAddress: :9554/)
  assert.match(media, /webrtcAddress: :9889/)
  assert.match(media, /apiAddress: :9998/)

  const deploy = transformDeployScript(
    DEPLOY,
    defaultConfig(),
    values({ prodHttpApi: 4001, prodHttpsApi: 4002 }),
  ).content
  assert.match(deploy, /http:\/\/localhost:4001\/api\/health/)
  assert.match(deploy, /https:\/\/localhost:4002\/api\/health/)
  assert.ok(!deploy.includes('localhost:3002'))
})

test('validation : ports invalides et doublons avec les ports fixes', () => {
  const config = defaultConfig()
  assert.equal(validateGuidedValues(values(), config).ok, true)

  const tv = validateGuidedValues(values({ prodHttpApi: 3001 }), config)
  assert.equal(tv.ok, false)
  assert.match(tv.error, /tvLegacy et prodHttpApi/)

  const dev = validateGuidedValues(values({ prodHttpApi: 3003 }), config)
  assert.equal(dev.ok, false)
  assert.match(dev.error, /devApi et prodHttpApi/)

  const consolePort = validateGuidedValues(values({ mediaApi: 4319 }), config)
  assert.equal(consolePort.ok, false)
  assert.match(consolePort.error, /consolePort et mediaApi/)

  const guided = validateGuidedValues(values({ prodFront: 3002 }), config)
  assert.equal(guided.ok, false)
  assert.match(guided.error, /prodHttpApi et prodFront/)

  assert.equal(validateGuidedValues(values({ prodHttps: 70000 }), config).ok, false)
})

test('application réussie : seuls les services utiles sont redémarrés', async (t) => {
  const sandbox = makeSandbox()
  const { server, port: httpPort } = await startHttpServer()
  t.after(() => {
    sandbox.cleanup()
    return new Promise((resolve) => server.close(resolve))
  })
  let httpsPort = await freePort()
  while (httpsPort === httpPort) httpsPort = await freePort()

  const result = await applyPortChanges(
    sandbox.config,
    'local',
    values({ prodHttpApi: httpPort, prodHttpsApi: httpsPort }),
    { timeoutMs: 30_000, healthAttempts: 1 },
  )

  assert.equal(result.applied, true)
  assert.equal(result.code, 0)
  assert.match(sandbox.read('ecosystem'), new RegExp(`PORT: "${httpPort}"`))
  assert.match(sandbox.read('caddy'), /https_port 443/)
  assert.ok(fs.existsSync(`${sandbox.files.ecosystem}.emag-bak`))
  assert.ok(!fs.existsSync(`${sandbox.files.ecosystem}.emag-new`))

  const log = fs.readFileSync(sandbox.log, 'utf8')
  assert.match(log, /pm2 restart vehicules-backend/)
  assert.match(log, /caddy reload/)
  assert.ok(!log.includes('pm2 delete vehicules'), 'le front ne devait pas être redémarré')
  assert.ok(!log.includes('restart mediamtx'), 'MediaMTX ne devait pas être redémarré')
})

test('dérive config/fichier : le front et Caddy suivent le fichier', async (t) => {
  const sandbox = makeSandbox()
  const api = await startHttpServer()
  const front = await startHttpServer()
  t.after(async () => {
    await new Promise((resolve) => api.server.close(resolve))
    await new Promise((resolve) => front.server.close(resolve))
    sandbox.cleanup()
  })

  const frontPort = front.port
  let httpsPort = await freePort()
  while (httpsPort === api.port || httpsPort === frontPort) httpsPort = await freePort()

  // La config annonce déjà le nouveau port, mais le fichier est resté à 4273.
  const config = {
    ...sandbox.config,
    ports: { ...sandbox.config.ports, prodFront: frontPort },
  }
  assert.notEqual(config.ports.prodFront, 4273)

  const result = await applyPortChanges(
    config,
    'local',
    values({ prodFront: frontPort, prodHttpApi: api.port, prodHttpsApi: httpsPort }),
    { timeoutMs: 30_000, healthAttempts: 1 },
  )

  assert.equal(result.applied, true)
  const ecosystem = sandbox.read('ecosystem')
  assert.match(ecosystem, new RegExp(`"--port", "${frontPort}"`))
  assert.match(ecosystem, new RegExp(`http://localhost:${frontPort}`))
  assert.ok(!ecosystem.includes('localhost:4273'), 'l’ancienne origine du front doit disparaître')
  assert.match(sandbox.read('caddy'), new RegExp(`reverse_proxy localhost:${frontPort}`))

  const log = fs.readFileSync(sandbox.log, 'utf8')
  assert.match(log, /pm2 delete vehicules/)
  assert.match(log, /pm2 start .*--only vehicules/)
  assert.ok(!log.includes('restart mediamtx'), 'MediaMTX ne devait pas être redémarré')
})

test('échec de santé : rollback complet et services restaurés', async (t) => {
  const sandbox = makeSandbox()
  t.after(() => sandbox.cleanup())
  const httpPort = await freePort()
  let httpsPort = await freePort()
  let frontPort = await freePort()
  while (httpsPort === httpPort) httpsPort = await freePort()
  while (frontPort === httpPort || frontPort === httpsPort) frontPort = await freePort()

  const result = await applyPortChanges(
    sandbox.config,
    'local',
    values({ prodHttpApi: httpPort, prodHttpsApi: httpsPort, prodFront: frontPort }),
    { timeoutMs: 30_000, healthAttempts: 1 },
  )

  assert.equal(result.applied, false)
  assert.equal(result.code, 4)
  assert.match(result.output, /Configuration précédente restaurée/)

  assert.equal(sandbox.read('ecosystem'), ECOSYSTEM)
  assert.equal(sandbox.read('caddy'), CADDY)
  assert.equal(sandbox.read('deploy'), DEPLOY)
  assert.ok(!fs.existsSync(`${sandbox.files.ecosystem}.emag-new`))
  assert.ok(!fs.existsSync(`${sandbox.files.caddy}.emag-new`))
  assert.ok(!fs.existsSync(`${sandbox.files.deploy}.emag-new`))
  assert.ok(fs.existsSync(`${sandbox.files.ecosystem}.emag-bak`))
  assert.ok(fs.existsSync(`${sandbox.files.caddy}.emag-bak`))
  assert.ok(fs.existsSync(`${sandbox.files.deploy}.emag-bak`))

  const log = fs.readFileSync(sandbox.log, 'utf8')
  assert.match(log, /pm2 delete vehicules vehicules-backend/)
  assert.match(log, /pm2 start .*--only vehicules-backend/)
  assert.match(log, /pm2 start .*--only vehicules/)
  assert.ok(!log.includes('restart mediamtx'), 'MediaMTX ne devait pas être relancé')
})

test('validation Caddy en échec : aucun fichier remplacé ni service touché', async (t) => {
  const sandbox = makeSandbox({ caddyFails: true })
  t.after(() => sandbox.cleanup())

  const result = await applyPortChanges(
    sandbox.config,
    'local',
    values({ prodHttps: 8443 }),
    { timeoutMs: 30_000, healthAttempts: 1 },
  )

  assert.equal(result.applied, false)
  assert.equal(result.code, 1)
  assert.match(result.error, /Caddyfile invalide/)
  assert.equal(sandbox.read('ecosystem'), ECOSYSTEM)
  assert.equal(sandbox.read('caddy'), CADDY)
  assert.ok(!fs.existsSync(`${sandbox.files.ecosystem}.emag-bak`))
  assert.ok(!fs.existsSync(`${sandbox.files.caddy}.emag-bak`))
  const log = fs.existsSync(sandbox.log) ? fs.readFileSync(sandbox.log, 'utf8') : ''
  assert.ok(!log.includes('pm2'), 'aucune commande pm2 ne devait être lancée')
})
