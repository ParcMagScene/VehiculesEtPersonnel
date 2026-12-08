/**
 * Vérifie que les requêtes mutantes de la console n'acceptent que sa propre
 * origine (127.0.0.1:<port> ou localhost:<port>), et pas une page servie sur
 * un autre port local. Lance un vrai serveur sur un port éphémère et un HOME
 * temporaire : aucune écriture hors du bac à sable.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SERVER = fileURLToPath(new URL('../tools/emag-console/server.js', import.meta.url))

function freePort() {
  return new Promise((resolve, reject) => {
    const server = http.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function startConsole(t) {
  const port = await freePort()
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'emag-console-origin-'))
  let stderr = ''
  const child = spawn(process.execPath, [SERVER, '--no-open'], {
    env: { ...process.env, HOME: home, EMAG_CONSOLE_PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
      await once(child, 'exit')
    }
    fs.rmSync(home, { recursive: true, force: true })
  })

  const base = `http://127.0.0.1:${port}`
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`console arrêtée : ${stderr}`)
    try {
      const response = await fetch(`${base}/api/config`)
      if (response.ok) return { base, port, home }
    } catch {
      /* pas encore prête */
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`console non démarrée : ${stderr}`)
}

function mutate(base, origin, pathname = '/api/config', body = { serverUser: 'origin-test' }) {
  const headers = { 'Content-Type': 'application/json' }
  if (origin) headers.Origin = origin
  return fetch(`${base}${pathname}`, {
    method: pathname === '/api/config' ? 'PUT' : 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

test('requêtes mutantes : origine exacte de la console uniquement', async (t) => {
  const { base, port, home } = await startConsole(t)
  const configPath = path.join(home, '.emag-console', 'config.json')
  const otherPort = port === 65535 ? port - 1 : port + 1

  for (const origin of [
    `http://127.0.0.1:${otherPort}`,
    `http://localhost:${otherPort}`,
    `https://127.0.0.1:${port}`,
    `http://example.test:${port}`,
    `http://[::1]:${port}`,
  ]) {
    const response = await mutate(base, origin)
    assert.equal(response.status, 403, `origine refusée attendue : ${origin}`)
  }
  assert.ok(!fs.existsSync(configPath), 'une origine étrangère ne doit rien écrire')

  for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`]) {
    const response = await mutate(base, origin)
    assert.equal(response.status, 200, `origine acceptée attendue : ${origin}`)
  }
  assert.ok(fs.existsSync(configPath))

  // curl / scripts locaux sans en-tête Origin restent autorisés.
  assert.equal((await mutate(base, '')).status, 200)

  // Une action mutante est bloquée avant même d'être validée.
  const action = await mutate(
    base,
    `http://127.0.0.1:${otherPort}`,
    '/api/action',
    { target: 'local', action: 'unknown' },
  )
  assert.equal(action.status, 403)
})
