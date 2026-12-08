const $ = (selector) => document.querySelector(selector)
const targetSelect = $('#target')
const statusMeta = $('#status-meta')
const probesEl = $('#probes')
const appsEl = $('#pm2')
const linksEl = $('#links')
const outputEl = $('#action-output')
const logsEl = $('#logs')

let currentTarget = 'local'

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

function fmtUptime(ms) {
  if (ms == null) return '—'
  const seconds = Math.floor(ms / 1000)
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days) return `${days}j ${hours}h`
  if (hours) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

function fmtMemory(bytes) {
  if (!bytes) return '—'
  return `${Math.round(bytes / 1024 / 1024)} Mo`
}

function dotClass(ok) {
  return ok ? 'ok' : 'ko'
}

function renderProbes(probes) {
  probesEl.innerHTML = probes
    .map((probe) => {
      const value = probe.ok ? `${probe.status} · ${probe.ms} ms` : probe.error || `${probe.status}`
      return `<div class="chip" title="${probe.url}">
        <span class="dot ${dotClass(probe.ok)}"></span>
        <span>${probe.label}</span>
        <span class="value">${value}</span>
      </div>`
    })
    .join('')
}

function renderApps(status) {
  if (!status.apps.length) {
    appsEl.innerHTML = `<div class="app"><span class="name">pm2</span><span class="facts">${
      status.ssh.error ? status.ssh.error.split('\n')[0] : 'aucun processus'
    }</span></div>`
    return
  }
  appsEl.innerHTML = status.apps
    .map(
      (app) => `<div class="app">
        <span class="name">${app.name}</span>
        <span class="facts">
          ${app.status} · ${fmtUptime(app.uptimeMs)} · ↺ ${app.restarts ?? '—'} · ${fmtMemory(app.memory)}
        </span>
      </div>`,
    )
    .join('')
}

function renderLinks(links) {
  linksEl.innerHTML = links
    .map(
      (link) => `<div class="link">
        <span class="label">${link.label}</span>
        <span class="url">${link.url}</span>
        <span class="hint">${link.hint}</span>
        <span class="actions">
          ${
            link.command
              ? `<button class="btn" data-copy="${link.url}">Copier</button>`
              : `<button class="btn primary" data-open="${link.url}">Ouvrir</button>
                 <button class="btn" data-copy="${link.url}">Copier</button>`
          }
        </span>
      </div>`,
    )
    .join('')
}

function fillForm(config) {
  const form = $('#config-form')
  for (const field of form.elements) {
    if (!field.name) continue
    const path = field.name.split('.')
    let value = path.reduce((acc, key) => (acc == null ? acc : acc[key]), config)
    if (value != null) field.value = value
  }
}

function readForm() {
  const form = $('#config-form')
  const next = structuredClone(config ?? {})
  for (const field of form.elements) {
    if (!field.name) continue
    const path = field.name.split('.')
    const keys = path.slice(0, -1)
    let node = next
    for (const key of keys) {
      node[key] ??= {}
      node = node[key]
    }
    const last = path.at(-1)
    node[last] = field.type === 'number' ? Number(field.value) : field.value
  }
  return next
}

async function loadConfig() {
  const data = await api('/api/config')
  window.__config = data.config
  renderLinks(data.links)
  fillForm(data.config)
  return data.config
}

async function refreshStatus({ quiet = false } = {}) {
  if (!quiet) statusMeta.textContent = 'interrogation…'
  const buttons = document.querySelectorAll('[data-action]')
  buttons.forEach((button) => (button.disabled = true))
  try {
    const status = await api(`/api/status?target=${currentTarget}`)
    renderProbes(status.probes)
    renderApps(status)
    const when = new Date(status.checkedAt).toLocaleTimeString('fr-FR')
    statusMeta.textContent = status.ssh.ok
      ? `${status.ssh.host} · ${status.ssh.durationMs} ms · ${when}`
      : `${status.ssh.host} injoignable · ${status.ssh.error?.split('\n')[0] || 'erreur'}`
  } catch (error) {
    statusMeta.textContent = `erreur : ${error.message}`
  } finally {
    buttons.forEach((button) => (button.disabled = false))
  }
}

async function runAction(action, confirmText) {
  if (confirmText && !window.confirm(confirmText)) return
  outputEl.hidden = false
  outputEl.classList.remove('error')
  outputEl.textContent = `▶ ${action} sur ${currentTarget}…`
  document.querySelectorAll('[data-action]').forEach((button) => (button.disabled = true))
  try {
    const result = await api('/api/action', {
      method: 'POST',
      body: JSON.stringify({ target: currentTarget, action }),
    })
    outputEl.classList.toggle('error', !result.ok)
    outputEl.textContent = [
      `${result.ok ? '✅' : '❌'} ${action} (${Math.round(result.durationMs / 1000)} s)`,
      `$ ${result.command}`,
      result.output,
      result.error,
    ]
      .filter(Boolean)
      .join('\n')
  } catch (error) {
    outputEl.classList.add('error')
    outputEl.textContent = `❌ ${action}\n${error.message}`
  } finally {
    document.querySelectorAll('[data-action]').forEach((button) => (button.disabled = false))
    refreshStatus({ quiet: true })
  }
}

async function loadLogs() {
  const which = $('#logs-which').value
  logsEl.textContent = 'chargement…'
  try {
    const data = await api(`/api/logs?target=${currentTarget}&which=${which}&lines=80`)
    logsEl.textContent = data.output || '(vide)'
  } catch (error) {
    logsEl.textContent = `❌ ${error.message}`
  }
}

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button')
  if (!button) return

  if (button.dataset.action) {
    runAction(button.dataset.action, button.dataset.confirm)
    return
  }
  if (button.dataset.open) {
    window.open(button.dataset.open, '_blank', 'noopener')
    return
  }
  if (button.dataset.copy) {
    await navigator.clipboard.writeText(button.dataset.copy)
    const previous = button.textContent
    button.textContent = 'Copié'
    setTimeout(() => (button.textContent = previous), 1200)
  }
})

targetSelect.addEventListener('change', () => {
  currentTarget = targetSelect.value
  refreshStatus()
})

$('#refresh').addEventListener('click', () => refreshStatus())
$('#logs-load').addEventListener('click', loadLogs)

$('#config-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const message = $('#config-message')
  message.textContent = 'enregistrement…'
  try {
    const data = await api('/api/config', {
      method: 'PUT',
      body: JSON.stringify({ config: readForm() }),
    })
    window.__config = data.config
    renderLinks(data.links)
    message.textContent = '✅ enregistré'
    refreshStatus({ quiet: true })
  } catch (error) {
    message.textContent = `❌ ${error.message}`
  }
})

$('#ssh-test').addEventListener('click', async () => {
  const message = $('#config-message')
  message.textContent = 'test SSH…'
  try {
    const result = await api('/api/ssh-test', { method: 'POST', body: '{}' })
    message.textContent = result.ok
      ? `✅ ${result.host} répond en ${result.durationMs} ms (${result.output.replace(/\n/g, ' ')})`
      : `❌ ${result.host} : ${result.output}`
  } catch (error) {
    message.textContent = `❌ ${error.message}`
  }
})

;(async () => {
  const config = await loadConfig().catch(() => null)
  if (config) {
    // Tant que PROD tourne sur ce Mac, la cible locale est la plus utile.
    currentTarget = config.serverHost === config.lanHost ? 'local' : 'server'
    targetSelect.value = currentTarget
  }
  refreshStatus()
  loadLogs()
})()
