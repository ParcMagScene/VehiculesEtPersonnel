const $ = (selector) => document.querySelector(selector)
const targetSelect = $('#target')
const statusMeta = $('#status-meta')
const probesEl = $('#probes')
const appsEl = $('#pm2')
const linksEl = $('#links')
const accessBody = $('#access-body')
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

function esc(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  )
}

function renderAccess(access = []) {
  const badge = { Internet: 'wan', LAN: 'lan', Local: 'local' }
  accessBody.innerHTML = access
    .map(
      (row) => `<tr>
        <td>${esc(row.service)}</td>
        <td class="mono">${esc(row.address)}</td>
        <td class="port">${esc(row.port)}</td>
        <td>${esc(row.protocol)}</td>
        <td>${esc(row.bind)}</td>
        <td><span class="badge ${badge[row.exposure] || ''}">${esc(row.exposure)}</span></td>
        <td>${esc(row.rule)}</td>
      </tr>`,
    )
    .join('')
}

let browserState = null
let portsPlan = null

function renderPortFields() {
  const ports = window.__config?.ports || {}
  const list = window.__guidedPorts || []
  $('#ports-fields').innerHTML = list
    .map(
      (port) => `<label>${esc(port.label)}
        <input type="number" min="1" max="65535" data-port="${esc(port.key)}" value="${esc(ports[port.key])}" />
        <span class="meta">${esc(port.where)}</span>
      </label>`,
    )
    .join('')
  $('#ports-target').textContent = `Cible : ${
    currentTarget === 'server' ? 'Mac mini (SSH)' : 'cette machine'
  }`
  $('#ports-diff').hidden = true
  $('#ports-result').hidden = true
  $('#ports-warnings').innerHTML = ''
  $('#ports-status').textContent = ''
  $('#ports-apply').disabled = true
  portsPlan = null
}

function readPortFields() {
  const ports = {}
  for (const input of document.querySelectorAll('#ports-fields input[data-port]')) {
    ports[input.dataset.port] = Number(input.value)
  }
  return ports
}

async function planPorts() {
  const status = $('#ports-status')
  status.textContent = 'lecture des fichiers…'
  $('#ports-apply').disabled = true
  try {
    const plan = await api('/api/ports/plan', {
      method: 'POST',
      body: JSON.stringify({ target: currentTarget, ports: readPortFields() }),
    })
    portsPlan = plan
    const diff = $('#ports-diff')
    diff.hidden = false
    diff.textContent = plan.files
      .map((file) => {
        const head = `${file.label} — ${file.path}`
        if (file.error) return `${head}\n  ⚠️ ${file.error}`
        if (!file.edits.length) return `${head}\n  (inchangé)`
        return `${head}\n${file.edits
          .map(
            (edit) =>
              `  • ${edit.label} : ${edit.from} → ${edit.to}${edit.missing ? ' (motif introuvable)' : ''}`,
          )
          .join('\n')}`
      })
      .join('\n\n')
    $('#ports-warnings').innerHTML = (plan.warnings || [])
      .map((warning) => `<div class="warn">⚠️ ${esc(warning)}</div>`)
      .join('')
    status.textContent = !plan.ok
      ? `❌ ${plan.error || 'plan invalide'}`
      : plan.changed
        ? `${plan.files.reduce((total, file) => total + file.edits.length, 0)} modification(s) à appliquer`
        : 'Aucun changement : fichiers déjà à jour.'
    $('#ports-apply').disabled = !(plan.ok && plan.changed)
  } catch (error) {
    status.textContent = `❌ ${error.message}`
  }
}

async function applyPorts() {
  if (!portsPlan?.ok || !portsPlan.changed) return
  const files = portsPlan.files.filter((file) => file.changed).map((file) => file.label)
  const confirmed = window.confirm(
    `Écrire les fichiers et redémarrer les services PROD ?\n\n${files.join('\n')}\n\n` +
      'Le site, l’API et les flux vidéo seront brièvement indisponibles. Un rollback est tenté en cas d’échec.',
  )
  if (!confirmed) return

  const status = $('#ports-status')
  const result = $('#ports-result')
  status.textContent = 'application en cours…'
  $('#ports-apply').disabled = true
  result.hidden = false
  result.classList.remove('error')
  result.textContent = ''
  try {
    const data = await api('/api/ports/apply', {
      method: 'POST',
      body: JSON.stringify({ target: currentTarget, ports: readPortFields(), confirm: true }),
    })
    result.textContent = [data.applied ? '✅ appliqué' : '❌ échec', data.output, data.error]
      .filter(Boolean)
      .join('\n')
    result.classList.toggle('error', !data.applied)
    status.textContent = data.applied
      ? '✅ ports appliqués — tableau et PDF mis à jour'
      : `❌ ${data.error || 'échec'}`
    if (data.applied) {
      const config = await loadConfig()
      for (const input of document.querySelectorAll('#ports-fields input[data-port]')) {
        input.value = config.ports[input.dataset.port]
      }
      $('#ports-apply').disabled = true
      portsPlan = null
    }
  } catch (error) {
    result.classList.add('error')
    result.textContent = error.message
    status.textContent = `❌ ${error.message}`
  }
}

/* ─── Migration guidée ─── */
let migrationPlan = null

/** Destination mémorisée dans la configuration (sans le mot de passe). */
function fillMigrationForm(migration = {}) {
  const form = $('#migration-form')
  for (const name of ['host', 'dir', 'db']) {
    const field = form.elements.namedItem(name)
    if (field && migration[name]) field.value = migration[name]
  }
}

function readMigrationForm() {
  const form = $('#migration-form')
  const dbRel = form.elements.namedItem('db').value.trim() || 'apps/api/vehicules.db'
  return {
    destination: {
      host: form.elements.namedItem('host').value.trim(),
      dir: form.elements.namedItem('dir').value.trim(),
    },
    dbRel,
  }
}

function renderMigrationPlan(plan) {
  $('#migration-checks').innerHTML = (plan.checks || [])
    .map(
      (check) => `<div class="chip">
        <span class="dot ${check.ok ? 'ok' : 'ko'}"></span>
        <span>${esc(check.label)}</span>
        <span class="value">${esc(check.detail)}</span>
      </div>`,
    )
    .join('')
  $('#migration-warnings').innerHTML = (plan.warnings || [])
    .map((warning) => `<div class="warn">⚠️ ${esc(warning)}</div>`)
    .join('')
  $('#migration-steps').innerHTML = (plan.steps || [])
    .map(
      (step) => `<div class="group">
        <h3>${esc(step.label)}${step.satisfied ? ' <span class="badge lan">déjà copié</span>' : ''}</h3>
        <p class="meta">${esc(step.detail)} — arrêt : ${esc(step.downtime)}</p>
        ${step.satisfied ? '<p class="meta">Le dossier existe déjà sur le nouveau poste au même commit : cette étape ne sert à rien, passez à la suivante.</p>' : ''}
        <pre class="output">${esc(step.commands.join('\n'))}</pre>
        <div class="row">
          <button class="btn ${step.destructive ? 'danger' : 'primary'}" data-migrate-step="${esc(step.id)}" data-satisfied="${step.satisfied ? 'true' : 'false'}" ${plan.ok && !step.satisfied ? '' : 'disabled'}>
            ${step.satisfied ? 'Déjà copié — inutile' : step.destructive ? 'Appliquer (arrêt de la PROD)' : 'Appliquer'}
          </button>
        </div>
      </div>`,
    )
    .join('')
}

async function planMigration() {
  const status = $('#migration-status')
  const output = $('#migration-output')
  output.hidden = true
  migrationPlan = null
  $('#migration-checks').innerHTML = ''
  $('#migration-warnings').innerHTML = ''
  $('#migration-steps').innerHTML = ''
  status.textContent = 'contrôles en lecture seule…'
  try {
    const { destination, dbRel } = readMigrationForm()
    const plan = await api('/api/migration/plan', {
      method: 'POST',
      body: JSON.stringify({ target: currentTarget, destination, dbRel }),
    })
    migrationPlan = plan
    renderMigrationPlan(plan)
    status.textContent = plan.ok
      ? `✅ pré-vol OK — ${Math.round((plan.needKb || 0) / 1024)} Mo nécessaires, ${plan.source?.DB_BYTES ? Math.round(Number(plan.source.DB_BYTES) / 1024 / 1024) : 0} Mo de base${plan.projectPresent ? ', code déjà présent sur le nouveau poste' : ''}`
      : `❌ ${plan.errors?.join(' · ') || 'pré-vol incomplet'}`
  } catch (error) {
    status.textContent = `❌ ${error.message}`
  }
}

async function runMigrationStep(step) {
  if (!migrationPlan?.ok) return
  const meta = migrationPlan.steps?.find((entry) => entry.id === step)
  const target = `${migrationPlan.destination.host}:${migrationPlan.destination.dir}`
  const confirmed = window.confirm(
    step === 'final'
      ? `Arrêter la PROD et copier la base vers ${target} ?\n\nL'ancien serveur restera arrêté mais intact. Le nouveau poste prend le relais après l'étape 3.`
      : `Lancer « ${meta?.label || step} » vers ${target} ?`,
  )
  if (!confirmed) return

  const output = $('#migration-output')
  output.hidden = false
  output.classList.remove('error')
  output.textContent = `▶ ${meta?.label || step}…`
  document.querySelectorAll('[data-migrate-step]').forEach((button) => (button.disabled = true))
  try {
    const data = await api('/api/migration/apply', {
      method: 'POST',
      body: JSON.stringify({
        target: currentTarget,
        destination: migrationPlan.destination,
        step,
        confirm: true,
      }),
    })
    output.classList.toggle('error', !data.ok)
    output.textContent = [
      `${data.ok ? '✅' : '❌'} ${meta?.label || step} (${Math.round((data.durationMs || 0) / 1000)} s)`,
      data.output,
      data.error,
    ]
      .filter(Boolean)
      .join('\n')
  } catch (error) {
    output.classList.add('error')
    output.textContent = `❌ ${error.message}`
  } finally {
    document
      .querySelectorAll('[data-migrate-step]')
      .forEach((button) => {
        button.disabled = !migrationPlan?.ok || button.dataset.satisfied === 'true'
      })
    refreshStatus({ quiet: true })
  }
}

function setFieldValue(name, value) {
  const field = $('#config-form').elements.namedItem(name)
  if (field) field.value = value
}

function renderBrowserPlaces(places = []) {
  $('#browser-places').innerHTML = places
    .map(
      (place) => `<button type="button" class="browser-entry" data-place="${esc(place.path)}">
        <span>${esc(place.label)}</span>
      </button>`,
    )
    .join('')
}

function renderBrowserEntries(entries = []) {
  $('#browser-list').innerHTML = entries
    .map(
      (entry) => `<button type="button" class="browser-entry" data-dir="${esc(entry.path)}">
        <span>${esc(entry.name)}</span>
        ${entry.kind === 'project' ? '<span class="badge lan">projet eM@g</span>' : ''}
        ${entry.kind === 'git' ? '<span class="badge">git</span>' : ''}
      </button>`,
    )
    .join('')
}

async function loadBrowser(dir = '') {
  if (!browserState) return
  const status = $('#browser-status')
  status.textContent = 'chargement…'
  $('#browser-list').innerHTML = ''
  try {
    const data = await api(
      `/api/browse?target=${browserState.target}&path=${encodeURIComponent(dir)}`,
    )
    if (!data.ok) {
      status.textContent = `❌ ${data.error}`
      return
    }
    browserState.path = data.path
    browserState.parent = data.parent
    $('#browser-title').textContent =
      browserState.target === 'server' ? 'Dossier sur le Mac mini (SSH)' : 'Dossier sur cette machine'
    $('#browser-path').textContent = data.path
    $('#browser-up').disabled = !data.parent
    renderBrowserPlaces(data.places)
    renderBrowserEntries(data.entries)
    status.textContent = `${data.entries.length} dossier(s)`
  } catch (error) {
    status.textContent = `❌ ${error.message}`
  }
}

function openBrowser(target, fieldName) {
  browserState = { target, fieldName, path: '', parent: null }
  const dialog = $('#browser')
  if (!dialog.open) dialog.showModal()
  loadBrowser('')
}

function renderFixedPorts(access = []) {
  const fixed = access.filter((row) => row.editable === false)
  $('#fixed-ports').innerHTML = fixed
    .map(
      (row) => `<div class="fixed-port">
        <span class="svc">${esc(row.service)}</span>
        <span class="port">${esc(row.port)}</span>
        <span class="where">${esc(row.where)}</span>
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

/** Lien de l'onglet Accès → clé d'adresse de service modifiable. */
const LINK_SERVICE_KEYS = {
  prod: 'prod',
  'prod-health': 'prodApi',
  'prod-lan': 'prodLan',
  dev: 'dev',
  'dev-api': 'devApi',
  mobile: 'mobile',
  tv: 'tv',
}

/** Affiche l'adresse calculée en filigrane des champs vides. */
function renderServicePlaceholders(links = []) {
  const form = $('#config-form')
  for (const [linkId, key] of Object.entries(LINK_SERVICE_KEYS)) {
    const input = form.elements.namedItem(`serviceUrls.${key}`)
    const link = links.find((entry) => entry.id === linkId)
    if (input && link) input.placeholder = link.url
  }
}

/* Aperçu sans écriture : taper l'utilisateur ou l'hôte SSH recalcule les
   adresses en filigrane (le serveur applique les mêmes règles). */
let previewTimer = null
let previousServerHost = ''

/** L'hôte LAN suit l'hôte SSH tant que l'utilisateur ne l'a pas changé. */
function syncLanHostFromServerHost() {
  const form = $('#config-form')
  const host = form.elements.namedItem('serverHost')
  const lan = form.elements.namedItem('lanHost')
  const value = host.value.trim()
  if (value && lan.value.trim() === previousServerHost) lan.value = value
  previousServerHost = value
}

async function refreshAddressPreview() {
  const form = $('#config-form')
  const status = $('#addresses-preview')
  try {
    const data = await api('/api/config/preview', {
      method: 'POST',
      body: JSON.stringify({ config: readForm() }),
    })
    renderServicePlaceholders(data.links)
    const ssh = `${form.elements.namedItem('serverUser').value.trim()}@${form.elements.namedItem('serverHost').value.trim()}`
    status.textContent = `Adresses calculées pour ${ssh} — « Enregistrer » les applique.`
  } catch (error) {
    status.textContent = `❌ ${error.message}`
  }
}

/** Champs qui changent les adresses calculées : utilisateur et hôtes. */
const ADDRESS_INPUTS = new Set(['serverUser', 'serverHost', 'lanHost', 'publicHost'])

function onConfigInput(event) {
  const name = event.target?.name
  if (!ADDRESS_INPUTS.has(name)) return
  if (name === 'serverHost') syncLanHostFromServerHost()
  clearTimeout(previewTimer)
  previewTimer = setTimeout(refreshAddressPreview, 250)
}

function fillForm(config) {
  fillMigrationForm(config.migration)
  const form = $('#config-form')
  for (const field of form.elements) {
    // Les champs `data-secret` (mot de passe SSH) ne viennent jamais du fichier.
    if (!field.name || field.dataset.secret) continue
    const path = field.name.split('.')
    let value = path.reduce((acc, key) => (acc == null ? acc : acc[key]), config)
    if (value != null) field.value = value
  }
}

function readForm() {
  const form = $('#config-form')
  const next = structuredClone(window.__config ?? {})
  for (const field of form.elements) {
    if (!field.name || field.dataset.secret) continue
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
  window.__guidedPorts = data.guidedPorts || []
  renderLinks(data.links)
  renderAccess(data.access)
  renderFixedPorts(data.access)
  fillForm(data.config)
  renderServicePlaceholders(data.links)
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
    // Le mot de passe du champ Configuration part avec l'action : un seul clic
    // suffit après la saisie (la console le garde en mémoire seulement).
    const password = document.querySelector('#config-form [name="sshPassword"]')?.value ?? ''
    const result = await api('/api/action', {
      method: 'POST',
      body: JSON.stringify({ target: currentTarget, action, password }),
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
  if (button.dataset.browse) {
    openBrowser(button.dataset.browse, button.dataset.field)
    return
  }
  if (button.dataset.dir) {
    loadBrowser(button.dataset.dir)
    return
  }
  if (button.dataset.place) {
    loadBrowser(button.dataset.place)
    return
  }
  if (button.dataset.migrateStep) {
    runMigrationStep(button.dataset.migrateStep)
    return
  }
  if (button.dataset.copy) {
    await navigator.clipboard.writeText(button.dataset.copy)
    const previous = button.textContent
    button.textContent = 'Copié'
    setTimeout(() => (button.textContent = previous), 1200)
  }
})

const TABS = ['services', 'acces', 'reseau', 'journaux', 'migration', 'config']
const TAB_KEY = 'emag.console.tab'

function selectTab(name) {
  const active = TABS.includes(name) ? name : 'services'
  for (const button of document.querySelectorAll('[data-tab]')) {
    const selected = button.dataset.tab === active
    button.setAttribute('aria-selected', String(selected))
    button.tabIndex = selected ? 0 : -1
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    panel.hidden = panel.id !== `tab-${active}`
  }
  // La configuration est un onglet : on l'ouvre à la sélection (repliable).
  if (active === 'config') $('#config-card').open = true
  try {
    sessionStorage.setItem(TAB_KEY, active)
  } catch {
    /* stockage indisponible */
  }
}

document.querySelector('.tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-tab]')
  if (button) selectTab(button.dataset.tab)
})

document.querySelector('.tabs').addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const current = TABS.indexOf(document.querySelector('[data-tab][aria-selected="true"]')?.dataset.tab)
  const next = (Math.max(current, 0) + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length
  selectTab(TABS[next])
  document.querySelector(`[data-tab="${TABS[next]}"]`)?.focus()
})

let savedTab = 'services'
try {
  savedTab = sessionStorage.getItem(TAB_KEY) || 'services'
} catch {
  /* stockage indisponible */
}
selectTab(savedTab)

targetSelect.addEventListener('change', () => {
  currentTarget = targetSelect.value
  refreshStatus()
})

$('#ports-open').addEventListener('click', () => {
  renderPortFields()
  $('#ports-dialog').showModal()
})
$('#ports-close').addEventListener('click', () => $('#ports-dialog').close())
$('#ports-plan').addEventListener('click', planPorts)
$('#ports-apply').addEventListener('click', applyPorts)

$('#browser-close').addEventListener('click', () => $('#browser').close())
$('#browser-up').addEventListener('click', () => {
  if (browserState?.parent) loadBrowser(browserState.parent)
})
$('#browser-pick').addEventListener('click', () => {
  if (!browserState?.path) return
  setFieldValue(browserState.fieldName, browserState.path)
  $('#browser').close()
})

$('#migration-form').addEventListener('submit', (event) => {
  event.preventDefault()
  planMigration()
})

$('#migration-save').addEventListener('click', async () => {
  const status = $('#migration-status')
  const { destination, dbRel } = readMigrationForm()
  status.textContent = 'enregistrement…'
  try {
    const data = await api('/api/migration/destination', {
      method: 'POST',
      body: JSON.stringify({ destination, dbRel }),
    })
    fillMigrationForm(data.migration)
    status.textContent = `✅ mémorisé : ${data.migration.host} → ${data.migration.dir} (${data.migration.db})`
  } catch (error) {
    status.textContent = `❌ ${error.message}`
  }
})

$('#refresh').addEventListener('click', () => refreshStatus())
$('#logs-load').addEventListener('click', loadLogs)
$('#config-form').addEventListener('input', onConfigInput)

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
    previousServerHost = data.config.serverHost
    renderLinks(data.links)
    renderAccess(data.access)
    renderFixedPorts(data.access)
    fillForm(data.config)
    renderServicePlaceholders(data.links)
    message.textContent = '✅ enregistré'
    refreshStatus({ quiet: true })
  } catch (error) {
    message.textContent = `❌ ${error.message}`
  }
})

// Efface le mot de passe gardé en mémoire, sans redémarrer la console.
$('#ssh-forget').addEventListener('click', async () => {
  const form = $('#config-form')
  const message = $('#config-message')
  try {
    await api('/api/ssh/forget', { method: 'POST', body: '{}' })
    const field = form.elements.namedItem('sshPassword')
    if (field) field.value = ''
    message.textContent = '✅ mot de passe SSH oublié'
  } catch (error) {
    message.textContent = `❌ ${error.message}`
  }
})

/** Texte court : le projet est-il là, et à quelle version. */
function describeProject(values = {}) {
  if (values.PROJECT_PRESENT !== '1') return 'absent'
  if (values.REMOTE_HEAD) {
    return `présent (${values.REMOTE_HEAD}${values.REMOTE_BRANCH ? ` · ${values.REMOTE_BRANCH}` : ''})`
  }
  return values.GIT_DIR_PRESENT === '1' ? 'présent (.git sans commit)' : 'présent (pas de .git)'
}

$('#ssh-test').addEventListener('click', async () => {
  const form = $('#config-form')
  const message = $('#config-message')
  const value = (name) => form.elements.namedItem(name)?.value.trim() ?? ''
  message.textContent = 'test SSH…'
  try {
    const result = await api('/api/ssh-test', {
      method: 'POST',
      body: JSON.stringify({
        user: value('serverUser'),
        host: value('serverHost'),
        dir: value('serverProjectDir'),
        identity: value('sshIdentity'),
        password: form.elements.namedItem('sshPassword')?.value ?? '',
      }),
    })
    const values = result.values || {}
    const saved = window.__config || {}
    // Les champs tapés servent au test ; le reste lit la config enregistrée.
    const changed =
      value('serverUser') !== saved.serverUser ||
      value('serverHost') !== saved.serverHost ||
      value('serverProjectDir') !== saved.serverProjectDir
    const note = changed ? ' → « Enregistrer » pour appliquer au statut et aux commandes.' : ''
    const hint = result.suggestion ? ` · dossier eM@g trouvé dans ${result.suggestion}` : ''
    message.textContent = result.ok
      ? `✅ ${result.host} (${values.REMOTE_HOST || '?'}) — ${result.durationMs} ms · ${result.auth} · ${result.dir} · Node ${values.NODE || '?'} · projet ${describeProject(values)} · base ${Math.round(Number(values.REMOTE_DB_BYTES || 0) / 1024 / 1024)} Mo${hint}${note}`
      : `❌ ${result.host} · ${result.auth} · ${result.dir} : ${result.error}`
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
    previousServerHost = config.serverHost
  }
  refreshStatus()
  loadLogs()
})()
