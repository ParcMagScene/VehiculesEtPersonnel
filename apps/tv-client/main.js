// ===============================================
//  Dashboard TV — Client JavaScript
//  Fusionné dans eM@g depuis calendar-dashboard
//  Consomme les APIs /api/display/* du serveur eM@g
// ===============================================

// Horloge, état, météo, Sonos, alarmes et renouvellement du token passent tous
// par le scheduler partagé du front (servi ici par `apps/api/server.js`, même
// fichier que `apps/web/src/utils/pollScheduler.js`) : un seul minuteur et un
// seul écouteur de visibilité pour le kiosque, au lieu d'un `setInterval` par
// cadence.
import { registerPoll } from './pollScheduler.js';

// Base de l'application : `/` en PROD, `/dev/` en DEV. La page vit dans
// `<base>tv-client/`, donc l'API et les fichiers publics sont un niveau au-dessus.
const APP_BASE = new URL('../', window.location.href).pathname.replace(/\/$/, '');
const API_BASE = `${window.location.origin}${APP_BASE}`;

// Mode embed : iframe preview/direct du Dashboard admin. Force le rendu
// desktop TV meme sur iframes etroites (< 768px) qui declencheraient
// sinon la media query mobile (onglets Evenements/Recurrents).
(() => {
  const p = new URLSearchParams(window.location.search);
  if (p.has('preview') || p.has('tvScale')) {
    document.documentElement.classList.add('tv-embed');
  }
})();

// Token TV : lu depuis le paramètre URL ?token= ou depuis localStorage
const TV_TOKEN = (() => {
  const urlToken = new URLSearchParams(window.location.search).get('token');
  if (urlToken) {
    localStorage.setItem('tv-token', urlToken);
    return urlToken;
  }
  return localStorage.getItem('tv-token') || '';
})();

// Mode preview (iframe dans /admin/Dashboard Ecrans) — recoit les overrides
// via postMessage pour prevoir le rendu avant validation cote admin.
const IS_PREVIEW = new URLSearchParams(window.location.search).get('preview') === '1';
let previewOverrides = null;
let lastRawState = null;

/** Fetch wrapper qui inclut le header X-TV-Token */
function tvFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (TV_TOKEN) headers['X-TV-Token'] = TV_TOKEN;
  return fetch(url, { ...options, headers });
}

// État global
let colorRules = [];
let locationIconRules = [];
let completedEvents = [];
let tvConfig = {};
let allEvents = [];
let isOffline = false;

// ===============================================
//  CACHE OFFLINE — localStorage
// ===============================================
const CACHE_KEYS = {
  tvState: 'tv-cache-state',
  weather: 'tv-cache-weather',
  sonos:   'tv-cache-sonos',
};

function cacheSet(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch { /* quota exceeded — ignore */ }
}

function cacheGet(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

function setOnlineStatus(online) {
  const prev = isOffline;
  isOffline = !online;
  const indicator = document.getElementById('offline-indicator');
  if (indicator) {
    indicator.style.display = isOffline ? 'flex' : 'none';
  }
  if (prev !== isOffline) {
    console.log(isOffline ? '🔴 Mode offline — données en cache' : '🟢 Connexion rétablie');
  }
}

/** Échappe les caractères HTML pour prévenir les injections XSS */
function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ===============================================
//  ALARME SONORE — SNCF.wav à l'échéance
// ===============================================
const alarmTriggered = new Set();   // IDs des événements déjà signalés aujourd'hui
let lastAlarmDay = new Date().toDateString();
let lastAlarmTestTs = 0;            // Dernier timestamp d'alarme test reçu du serveur

// ===============================================
//  MOTEUR AUDIO + DÉVERROUILLAGE (kiosk)
// ===============================================
// Sur un écran kiosk personne ne clique : Chromium considère qu'il n'y a
// aucune activation utilisateur et refuse `audio.play()` (NotAllowedError),
// ce qui laissait l'écran totalement muet. Ici :
//   • chaque son refusé reste en attente et est rejoué automatiquement
//     (backoff 5 s / 15 s / 60 s) ;
//   • le premier geste réel (clic, toucher, touche clavier), le focus ou le
//     retour au premier plan rejoue immédiatement les sons en attente ;
//   • le lanceur `scripts/kiosk-dashboard-pi.sh` autorise l'autoplay à la
//     source (--autoplay-policy=no-user-gesture-required), seule solution
//     fiable sur un écran sans interaction.
const AUDIO_RETRY_DELAYS = [5000, 15000, 60000];
let lastUnlockFlush = 0;
const pendingSounds = new Map();   // clé -> { audio, label, attempts, timer, stopped }

function attemptSound(entry) {
  if (entry.stopped) {
    pendingSounds.delete(entry.key);
    return;
  }
  if (entry.done) return;

  try { entry.audio.currentTime = 0; } catch { /* flux non seekable */ }

  let playPromise;
  try {
    playPromise = entry.audio.play();
  } catch (e) {
    playPromise = Promise.reject(e);
  }

  // Anciens navigateurs : play() renvoie undefined quand la lecture démarre.
  if (!playPromise || typeof playPromise.then !== 'function') {
    pendingSounds.delete(entry.key);
    return;
  }

  playPromise
    .then(() => {
      // Succès : on garde l'entrée (mais plus de rejeu) pour pouvoir arrêter
      // l'audio à l'acquittement de l'alerte.
      entry.done = true;
      clearTimeout(entry.timer);
      entry.timer = null;
      console.log(`🔊 Son joué : ${entry.label}`);
    })
    .catch((err) => {
      const attemptIndex = entry.attempts;
      entry.attempts += 1;
      if (attemptIndex === 0) {
        console.warn(
          `⚠️ Son « ${entry.label} » refusé par le navigateur (${err.name}). ` +
          'Rejeu automatique et au premier geste ; lancer le kiosk avec ' +
          '--autoplay-policy=no-user-gesture-required.',
        );
      }
      if (attemptIndex < AUDIO_RETRY_DELAYS.length && !entry.stopped) {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => attemptSound(entry), AUDIO_RETRY_DELAYS[attemptIndex]);
      }
    });
}

/** Joue un son et le garde en attente tant que le navigateur le refuse. */
function playSound(key, src, label) {
  if (!src) return null;
  if (pendingSounds.has(key)) stopSound(key);

  const entry = {
    key,
    label,
    audio: new Audio(src),
    attempts: 0,
    timer: null,
    stopped: false,
    done: false,
  };
  entry.audio.volume = 1.0;
  pendingSounds.set(key, entry);
  attemptSound(entry);
  return entry;
}

/** Arrête et oublie un son (acquittement d'alerte, nouvelle alarme). */
function stopSound(key) {
  const entry = pendingSounds.get(key);
  if (!entry) return;
  entry.stopped = true;
  clearTimeout(entry.timer);
  try {
    entry.audio.pause();
    entry.audio.currentTime = 0;
  } catch { /* ignore */ }
  pendingSounds.delete(key);
}

/** Rejoue tout ce qui est en attente (geste utilisateur, focus, retour au premier plan). */
function flushPendingSounds() {
  const now = Date.now();
  if (now - lastUnlockFlush < 1000) return;   // évite le spam sur gestes répétés
  lastUnlockFlush = now;

  for (const entry of Array.from(pendingSounds.values())) {
    if (entry.done) continue;
    clearTimeout(entry.timer);
    entry.timer = null;
    attemptSound(entry);
  }
}

function installAudioUnlock() {
  const unlock = () => {
    const hasBlocked = Array.from(pendingSounds.values()).some((entry) => !entry.done);
    if (!hasBlocked) return;
    flushPendingSounds();
  };

  ['pointerdown', 'mousedown', 'touchstart', 'keydown'].forEach((evt) =>
    window.addEventListener(evt, unlock, { passive: true }),
  );
  window.addEventListener('focus', unlock);
  window.addEventListener('pageshow', unlock);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) unlock();
  });
}

/** Joue le signal SNCF */
function playAlarmSound() {
  playSound('alarm-sncf', '../SNCF.wav', 'alarme SNCF');
}

/** Vérifie toutes les secondes si une tâche arrive à échéance */
function checkAlarms() {
  const now = new Date();
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const today = now.toDateString();

  // Reset des alarmes si nouveau jour
  if (today !== lastAlarmDay) {
    alarmTriggered.clear();
    lastAlarmDay = today;
  }

  for (const event of allEvents) {
    if (!event.end_time || event.end_time === '') continue;
    const eventId = String(event.id);
    if (alarmTriggered.has(eventId)) continue;
    // Ne pas sonner pour les tâches déjà terminées
    if (completedEvents.includes(eventId)) continue;

    if (currentHHMM >= event.end_time) {
      console.log(`🔔 ALARME — Tâche "${event.title}" échue à ${event.end_time}`);
      alarmTriggered.add(eventId);
      playAlarmSound();
      showAlarmFlash(event);
    }
  }
}

/** Flash visuel quand une alarme se déclenche */
function showAlarmFlash(event) {
  // Flash rouge sur le body
  document.body.classList.add('alarm-flash');
  setTimeout(() => document.body.classList.remove('alarm-flash'), 3000);

  // Mettre en surbrillance l'événement concerné (sanitize l'ID pour éviter injection querySelector)
  const safeId = CSS.escape(String(event.id));
  const eventEl = document.querySelector(`[data-event-id="${safeId}"]`);
  if (eventEl) {
    eventEl.classList.add('alarm-active');
    setTimeout(() => eventEl.classList.remove('alarm-active'), 10000);
  }
}

// ===============================================
//  FONCTIONS UTILITAIRES
// ===============================================
function formatDate(date) {
  const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  return date.toLocaleDateString('fr-FR', options);
}

function formatTime(date) {
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

// ===============================================
//  AFFICHAGE DATE/HEURE
// ===============================================
function updateDateTime() {
  const now = new Date();
  const dateElement = document.getElementById('date');
  const heureElement = document.getElementById('heure');
  if (dateElement) dateElement.textContent = formatDate(now);
  if (heureElement) heureElement.textContent = formatTime(now);
}

// ===============================================
//  CHARGEMENT ÉTAT COMPLET TV
// ===============================================
async function loadTVState() {
  try {
    const response = await tvFetch(`${API_BASE}/api/display/tv-public-state`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const state = await response.json();

    // Cache la réponse pour le mode offline
    cacheSet(CACHE_KEYS.tvState, state);
    setOnlineStatus(true);

    lastRawState = state;
    applyTVState(mergePreviewOverrides(state));
  } catch (error) {
    console.error('Erreur chargement état TV:', error);
    setOnlineStatus(false);
    // Fallback : utiliser le cache
    const cached = cacheGet(CACHE_KEYS.tvState);
    if (cached && cached.data) {
      lastRawState = cached.data;
      applyTVState(mergePreviewOverrides(cached.data));
    }
  }
}

/**
 * En mode preview, fusionne le state serveur avec les overrides recus
 * du parent via postMessage (config, welcomeMessage, colorRules, iconRules,
 * logoUrl). Retourne le state tel quel en mode normal.
 */
function mergePreviewOverrides(state) {
  if (!IS_PREVIEW || !previewOverrides) return state;
  const o = previewOverrides;
  return {
    ...state,
    config: { ...(state.config || {}), ...(o.config || {}) },
    welcomeMessage: o.welcomeMessage !== undefined ? o.welcomeMessage : state.welcomeMessage,
    colorRules: o.colorRules !== undefined ? o.colorRules : state.colorRules,
    iconRules: o.iconRules !== undefined ? o.iconRules : state.iconRules,
    logoUrl: o.logoUrl !== undefined ? o.logoUrl : state.logoUrl,
  };
}

// ===============================================
//  ALERTES SUR TACHES (Phase 2 — synchro avec activeAlerts du backend)
// ===============================================
// Cle : taskId, valeur : { audio, soundPath }.
// Sync a chaque tick loadTVState : les alertes du server pilotent le state.
const activeTaskAlerts = new Map();

function findTaskElement(taskId) {
  return document.querySelector(`.event-item[data-event-id="${CSS.escape(String(taskId))}"]`);
}

function applyTaskAlertUI(taskId) {
  const el = findTaskElement(taskId);
  if (!el) return;
  el.classList.add('task-alert-active');
  // Pas de bouton Acquitter cote TV kiosk (ecran non-tactile, pas de souris).
  // L'acquittement se fait depuis le dashboard admin (TaskAlertBanner web).
}

function removeTaskAlertUI(taskId) {
  const el = findTaskElement(taskId);
  if (!el) return;
  el.classList.remove('task-alert-active');
  // Compat retro : purger un eventuel bouton legacy encore present dans le DOM.
  const btn = el.querySelector('.task-alert-ack-btn');
  if (btn) btn.remove();
}

function taskAlertSoundKey(taskId) {
  return `task-alert-${taskId}`;
}

function startTaskAlert(alert) {
  const taskId = String(alert.taskId);
  if (activeTaskAlerts.has(taskId)) return;

  // Les chemins de son viennent de la base en absolu (`/alert-sounds/...`) :
  // on les ramene sous la base de l'application pour le DEV.
  const rawSound = alert.soundPath || '/alert-sounds/bell.wav';
  const soundPath = rawSound.startsWith('/') ? `${APP_BASE}${rawSound}` : rawSound;
  // Son joué une fois ; s'il est refusé (kiosk sans geste) il reste en attente
  // et est rejoué automatiquement par le moteur audio.
  playSound(taskAlertSoundKey(taskId), soundPath, `alerte tâche ${taskId}`);

  // Le réglage de durée ne désactive pas l'alerte visuelle : elle reste rouge
  // et clignotante jusqu'à ce que le serveur confirme l'acquittement.
  const state = { soundPath };

  activeTaskAlerts.set(taskId, state);
  applyTaskAlertUI(taskId);
  console.log(`\u{1F514} Alerte demarree : tache ${taskId} (son=${soundPath})`);
}

function stopTaskAlert(taskId) {
  const state = activeTaskAlerts.get(taskId);
  if (!state) return;
  stopSound(taskAlertSoundKey(taskId));
  removeTaskAlertUI(taskId);
  activeTaskAlerts.delete(taskId);
}

function syncTaskAlerts(activeAlerts) {
  const serverIds = new Set((activeAlerts || []).map((a) => String(a.taskId)));

  for (const id of Array.from(activeTaskAlerts.keys())) {
    if (!serverIds.has(id)) stopTaskAlert(id);
  }

  for (const alert of activeAlerts || []) {
    const id = String(alert.taskId);
    if (!activeTaskAlerts.has(id)) {
      startTaskAlert(alert);
    } else {
      applyTaskAlertUI(id);
    }
  }
}

/** Applique l'état TV (live ou cache) */
function applyTVState(state) {
    // Appliquer la config (variables CSS)
    tvConfig = state.config || {};
    applyConfig(tvConfig);

    // Message d'accueil
    const welcomeEl = document.getElementById('welcome');
    if (welcomeEl && state.welcomeMessage) {
      welcomeEl.innerHTML = `<span>${escapeHtml(state.welcomeMessage)}</span>`;
    }

    // Stocker les règles
    colorRules = state.colorRules || [];
    locationIconRules = (state.iconRules || []).map(r => ({
      keyword: r.keyword,
      icon: r.gif_filename
    }));

    // Completed events
    completedEvents = state.completedEvents || [];

    // Logo
    if (state.logoUrl) {
      const logoEl = document.getElementById('logo');
      // Le logo vient de la base en absolu (`/display-logo/...`).
      if (logoEl) {
        logoEl.src = state.logoUrl.startsWith('/') ? `${APP_BASE}${state.logoUrl}` : state.logoUrl;
      }
    }

    // Sneaky photos (flux : toutes les photos défilent l'une après l'autre)
    if (state.sneakyPhoto && state.sneakyPhoto.active) {
      const photos =
        Array.isArray(state.sneakyPhoto.photos) && state.sneakyPhoto.photos.length > 0
          ? state.sneakyPhoto.photos
          : [state.sneakyPhoto.path];
      showSneakyPhotos(photos);
    } else {
      hideSneakyPhoto();
    }

    // Sonos
    updateSonosWidget(state.sonos);

    // Événements (tâches planifiées)
    allEvents = state.events || [];
    renderEvents(allEvents);

    // Alertes par section (Phase 2) — synchro apres re-render pour que le DOM existe.
    syncTaskAlerts(state.activeAlerts || []);

    // Alarme test déclenchée depuis l'admin
    if (state.alarmTest && state.alarmTest > lastAlarmTestTs) {
      lastAlarmTestTs = state.alarmTest;
      console.log('🔔 Alarme test reçue depuis l\'admin');
      playAlarmSound();
      showAlarmFlash({ id: 'test', title: 'Test alarme admin' });
    }
}

// ===============================================
//  APPLIQUER LA CONFIGURATION VISUELLE
// ===============================================
/** Valide qu'une valeur est un token CSS sûr (couleur hex, rgb, hsl, mot-clé simple) */
function isSafeCSSValue(value) {
  if (!value || typeof value !== 'string') return false;
  return /^(#[0-9a-fA-F]{3,8}|rgb\([^)]+\)|rgba\([^)]+\)|hsl\([^)]+\)|hsla\([^)]+\)|[a-zA-Z\- ]{1,50})$/.test(value.trim());
}

function applyConfig(config) {
  const root = document.documentElement;
  if (isSafeCSSValue(config.primaryColor)) root.style.setProperty('--primary-color', config.primaryColor);
  if (isSafeCSSValue(config.secondaryColor)) root.style.setProperty('--secondary-color', config.secondaryColor);
  if (isSafeCSSValue(config.eventBgColor)) root.style.setProperty('--event-bg-color', config.eventBgColor);
  if (isSafeCSSValue(config.eventTextColor)) root.style.setProperty('--event-text-color', config.eventTextColor);
  if (config.fontFamily && isSafeCSSValue(config.fontFamily)) root.style.setProperty('--font-family', config.fontFamily);

  // ── Scaling global TV (cf. docs/tv-client-scaling.md) ──
  // Priorite : query string ?tvScale=X > config serveur > default 1.0 (taille native).
  // La query string permet a chaque ecran d'ajuster localement sans SQL,
  // utile pour des Pi de resolutions differentes derriere le meme backend.
  const params = new URLSearchParams(window.location.search);
  const overrideScale = params.get('tvScale');
  applyTvScale(overrideScale !== null ? overrideScale : config.tvScale);

  // Overscan TV : ?overscan=XX dans l'URL (en px), ou auto-détection Raspberry Pi
  let overscan = parseInt(params.get('overscan'), 10);
  if (isNaN(overscan)) {
    // Auto-détection : appliquer une marge par défaut sur les navigateurs embarqués (Pi, etc.)
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('raspbian') || ua.includes('raspberry') || (ua.includes('chromium') && ua.includes('linux armv'))) {
      overscan = 24;
    }
  }
  if (overscan > 0) {
    root.style.setProperty('--tv-overscan', overscan + 'px');
  }
}

/**
 * Applique le facteur d'agrandissement global au container .tv-scale.
 * Valeur par defaut : 1.0 (taille native, aucun zoom). Passer a 1.6-1.8 pour TV 65" a 4-5 m
 * via ?tvScale=X ou display_config.tvScale.
 * Bornes de securite : [0.5, 3] pour eviter tout facteur aberrant.
 * Sans effet sur mobile (media query @media (max-width: 768px)
 * force .tv-scale { transform: none } dans styles.css).
 */
function applyTvScale(raw) {
  const el = document.querySelector('.tv-scale');
  if (!el) return;
  const parsed = Number(raw);
  const scale = Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 3 ? parsed : 1.0;
  // On ecrit uniquement la variable CSS pour ne pas ecraser la media
  // query mobile (transform:none) via des styles inline.
  el.style.setProperty('--tv-scale', String(scale));
}

import { getEventBadges, getPersonnelBadge } from './eventBadges.js?v=20261203a';
import { orderEventsByAffairePhase } from './eventOrdering.js?v=20261203a';

// ===============================================
//  RENDU DES ÉVÉNEMENTS
// ===============================================
/**
 * Marque les taches consecutives d'une meme affaire pour dessiner une accolade.
 * Les classes sont posees sur les <li> : aucune structure HTML ne change.
 */
function applyAffaireGroups(events, items) {
  let i = 0;
  while (i < events.length) {
    const num = events[i].affaire_num || '';
    let j = i;
    while (num && j + 1 < events.length && (events[j + 1].affaire_num || '') === num) j++;
    if (num && j > i) {
      for (let k = i; k <= j; k++) {
        const li = items[k];
        if (!li) continue;
        li.classList.add('affaire-group');
        if (k === i) li.classList.add('affaire-group-start');
        if (k === j) li.classList.add('affaire-group-end');
      }
    }
    i = j + 1;
  }
}

function renderEvents(events) {
  // Filtrer les événements terminés
  const activeEvents = events.filter(e => {
    const eventId = String(e.id);
    return e.status !== 'done' && !completedEvents.includes(eventId);
  });

  // Séparer événements réguliers et récurrents
  const regular = orderEventsByAffairePhase(activeEvents.filter(e => !e.is_recurrent));
  const recurrent = orderEventsByAffairePhase(activeEvents.filter(e => e.is_recurrent));

  const regularList = document.getElementById('regular-events-list');
  const recurrentList = document.getElementById('recurrent-events-list');

  if (regularList) {
    const regularSection = regularList.closest('.events-section') || regularList.parentElement;
    if (regular.length === 0) {
      regularList.innerHTML = '';
      if (regularSection) regularSection.style.display = 'none';
    } else {
      if (regularSection) regularSection.style.display = '';
      regularList.innerHTML = '';
      const regularItems = regular.map(event => {
        const li = createEventElement(event);
        regularList.appendChild(li);
        return li;
      });
      applyAffaireGroups(regular, regularItems);
    }
  }

  if (recurrentList) {
    const recurrentSection = recurrentList.closest('.events-section') || recurrentList.parentElement;
    if (recurrent.length === 0) {
      recurrentList.innerHTML = '';
      if (recurrentSection) recurrentSection.style.display = 'none';
    } else {
      if (recurrentSection) recurrentSection.style.display = '';
      recurrentList.innerHTML = '';
      const recurrentItems = recurrent.map(event => {
        const li = createEventElement(event);
        recurrentList.appendChild(li);
        return li;
      });
      applyAffaireGroups(recurrent, recurrentItems);
    }
  }
}

// ===============================================
//  CRÉATION D'UN ÉLÉMENT ÉVÉNEMENT
// ===============================================
function createEventElement(event) {
  const li = document.createElement('li');
  li.className = 'event-item';

  const eventId = String(event.id);
  li.dataset.eventId = eventId;

  // Détecter événement "toute la journée" (pas d'heure)
  const isAllDay = !event.time || event.time === '';
  if (isAllDay) li.classList.add('all-day-event');

  const timeStr = escapeHtml(event.time || '');
  const endTimeStr = escapeHtml(event.end_time || '');
  const periodStr = escapeHtml(event.period || '');
  const timeDisplay = timeStr
    ? (endTimeStr ? `${timeStr} → ${endTimeStr}` : timeStr)
    : (periodStr || '');
  const eventTitle = escapeHtml(event.title || 'Sans titre');
  const eventLocation = escapeHtml(event.location || '');
  const assignedPersonnel = event.assigned_personnel || '';
  const affaireNum = event.affaire_num || '';
  const affaireType = event.affaire_type || '';
  const { vehicleBadge, affaireBadge } = getEventBadges({
    section: event.section || '',
    affaireNum,
    affaireType,
    reservationVehicles: event.reservation_vehicles,
    reservationVehicleReg: event.reservation_vehicle_reg || '',
  });

  // Vérifier si terminé (status 'done' dans la planification OU marqué manuellement sur l'écran)
  const isCompleted = event.status === 'done' || completedEvents.includes(eventId);

  // Rechercher icône de lieu (sur titre + sectionLabel + location — texte brut pour le matching)
  const rawTitle = event.title || '';
  const rawLocation = event.location || '';
  const searchTextForIcon = `${rawTitle} ${event.section || ''} ${event.sectionLabel || ''} ${rawLocation}`;
  const locationIcon = getLocationIcon(searchTextForIcon);

  // Garder l'icône du type de tâche et afficher aussi l'adresse si elle existe.
  let taskTypeContent;
  if (locationIcon) {
    taskTypeContent = `<div class="location-icon"><img src="../api/display/gifs/${encodeURIComponent(locationIcon)}" alt="${escapeHtml(event.sectionLabel || '')}"></div>`;
  } else {
    taskTypeContent = event.sectionLabel
      ? `<span class="location-section-label">${escapeHtml(event.sectionLabel)}</span>`
      : '';
  }
  const personnelColumn = getPersonnelBadge(assignedPersonnel);
  const vehicleColumn = vehicleBadge ? `<div class="col-vehicles">${vehicleBadge}</div>` : '';
  const locationColumn = eventLocation
    ? `<div class="col-address" title="${eventLocation}">${eventLocation}</div>`
    : '';
  const affaireColumn = affaireBadge ? `<div class="col-affaire">${affaireBadge}</div>` : '';
  const taskTypeColumn = taskTypeContent ? `<div class="col-location">${taskTypeContent}</div>` : '';
  const eventMeta = `${personnelColumn}${vehicleColumn}${locationColumn}${affaireColumn}${taskTypeColumn}`;

  li.innerHTML = `
    <div class="event-columns">
      ${timeDisplay ? `<div class="col-time">${timeDisplay}</div>` : ''}
      <div class="col-title">${isCompleted ? '<span class="completed-icon">✅</span>' : ''}${eventTitle}</div>
      ${eventMeta ? `<div class="event-meta">${eventMeta}</div>` : ''}
    </div>
  `;

  // Marquer comme terminé si c'est le cas
  if (isCompleted) li.classList.add('event-completed');

  // Application des couleurs personnalisées (mot-clé dans titre + section + location — texte brut)
  const searchText = `${rawTitle} ${event.section || ''} ${event.sectionLabel || ''} ${rawLocation}`.toLowerCase();
  for (const rule of colorRules) {
    if (searchText.includes(rule.keyword.toLowerCase())) {
      li.style.setProperty('--event-color', rule.color);
      if (!isCompleted) {
        li.style.color = rule.color;
      }
      break;
    }
  }

  // Clignotement pour les événements urgents (contenant !)
  if (eventTitle.includes('!') && !isCompleted) {
    li.classList.add('event-urgent');
  }

  return li;
}

// ===============================================
//  TOGGLE ÉVÉNEMENT TERMINÉ
// ===============================================
async function toggleEventComplete(eventId, li) {
  const strEventId = String(eventId);
  const isCompleted = completedEvents.includes(strEventId);
  const endpoint = isCompleted
    ? '../api/display/tv/uncomplete-event'
    : '../api/display/tv/complete-event';

  try {
    const response = await tvFetch(`${API_BASE}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: strEventId })
    });

    if (response.ok) {
      if (isCompleted) {
        completedEvents = completedEvents.filter(id => id !== strEventId);
        li.classList.remove('event-completed');
      } else {
        completedEvents.push(strEventId);
        li.classList.add('event-completed');
      }
      // Mettre à jour l'icône dans le titre
      const titleDiv = li.querySelector('.col-title');
      if (titleDiv) {
        const hasIcon = titleDiv.querySelector('.completed-icon');
        if (li.classList.contains('event-completed')) {
          if (!hasIcon) titleDiv.insertAdjacentHTML('afterbegin', '<span class="completed-icon">✅</span>');
        } else {
          if (hasIcon) hasIcon.remove();
        }
      }
    }
  } catch (error) {
    console.error('Erreur toggle événement:', error);
  }
}

// ===============================================
//  ICÔNES DE LIEUX
// ===============================================
function getLocationIcon(text) {
  if (!text || locationIconRules.length === 0) return null;
  const textLower = text.toLowerCase();
  for (const rule of locationIconRules) {
    if (rule.keyword && rule.icon && textLower.includes(rule.keyword.toLowerCase())) {
      return rule.icon;
    }
  }
  return null;
}

// ===============================================
//  MÉTÉO
// ===============================================
async function loadWeather() {
  try {
    if (!tvConfig.showWeather) {
      const weatherEl = document.getElementById('weather');
      if (weatherEl) weatherEl.style.display = 'none';
      return;
    }

    const response = await tvFetch(`${API_BASE}/api/display/weather`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    cacheSet(CACHE_KEYS.weather, data);
    renderWeather(data);
  } catch (error) {
    console.error('Erreur météo:', error);
    const cached = cacheGet(CACHE_KEYS.weather);
    if (cached && cached.data) {
      renderWeather(cached.data);
    }
  }
}

function renderWeather(data) {
  const weatherEl = document.getElementById('weather');
  if (weatherEl && data && !data.error && data.main) {
    const temp = Math.round(data.main.temp);
    const icon = getWeatherIcon(data.weather?.[0]?.icon);
    weatherEl.innerHTML = `<div class="weather-line1">${icon} ${temp}°C</div>`;
    weatherEl.style.display = 'flex';
  } else if (weatherEl) {
    weatherEl.textContent = '';
  }
}

function getWeatherIcon(iconCode) {
  const iconMap = {
    '01d': '&#9728;', '01n': '&#9790;', '02d': '&#9925;', '02n': '&#9729;',
    '03d': '&#9729;', '03n': '&#9729;', '04d': '&#9729;', '04n': '&#9729;',
    '09d': '&#9748;', '09n': '&#9748;', '10d': '&#9926;', '10n': '&#9748;',
    '11d': '&#9736;', '11n': '&#9736;', '13d': '&#10052;', '13n': '&#10052;',
    '50d': '&#9729;', '50n': '&#9729;'
  };
  return iconMap[iconCode] || '&#9729;';
}

// ===============================================
//  SONOS
// ===============================================

// Une indisponibilité passagère (API en redémarrage, réseau qui saute) n'est
// pas une panne Sonos : on garde le dernier état affiché et on ne signale
// l'incident qu'une fois, puis son retour — plutôt qu'une erreur console à
// chaque tick de 5 s pendant tout un déploiement.
let sonosUnavailable = false;

function isTransientFailure(error) {
  return (
    error instanceof TypeError ||
    /failed to fetch|networkerror|load failed/i.test(error?.message || '')
  );
}

function noteSonosUnavailable(reason) {
  if (sonosUnavailable) return;
  sonosUnavailable = true;
  console.warn(`Sonos momentanément indisponible (${reason}) — dernier état conservé`);
}

async function loadSonosNowPlaying() {
  try {
    const response = await tvFetch(`${API_BASE}/api/sonos/now-playing`);
    if (!response.ok) {
      // 503 est servi par le proxy du front quand l'API est injoignable ;
      // 5xx/504 relèvent du même cas transitoire côté kiosque.
      if (response.status >= 500) {
        noteSonosUnavailable(`HTTP ${response.status}`);
        return;
      }
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();

    cacheSet(CACHE_KEYS.sonos, data);
    updateSonosWidget(data);
    if (sonosUnavailable) {
      sonosUnavailable = false;
      console.info('Sonos de nouveau disponible');
    }
  } catch (error) {
    if (isTransientFailure(error)) {
      noteSonosUnavailable(error.message || 'réseau');
      return;
    }
    console.error('Erreur Sonos:', error);
    const cached = cacheGet(CACHE_KEYS.sonos);
    if (cached && cached.data) {
      updateSonosWidget(cached.data);
    } else {
      const widget = document.getElementById('sonos-widget');
      if (widget) widget.style.display = 'none';
    }
  }
}

function updateSonosWidget(data) {
  const widget = document.getElementById('sonos-widget');
  const albumArt = document.getElementById('sonos-album-art');
  const titleEl = document.getElementById('sonos-title');
  const artistEl = document.getElementById('sonos-artist');

  if (!widget) return;

  // URLs externes http/https -> proxy meme-origine pour eviter le mixed content
  // et beneficier de la CSP img-src alors que le rendu passe par 'self'.
  function toProxyIfExternal(url) {
    if (!url) return url;
    if (/^https?:\/\//i.test(url))
      return `${APP_BASE}/api/sonos/logo?url=${encodeURIComponent(url)}`;
    return url;
  }

  // Afficher le widget dès qu'il y a un titre (même en pause)
  if (data && data.title) {
    widget.style.display = 'flex';
    widget.style.opacity = data.playing ? '1' : '0.6';
    if (albumArt) {
      // Meme rendu que l'app Sonos "En lecture" : le backend renvoie deja le vrai
      // artwork (logo officiel de la station via GetMediaInfo, pochette album,
      // favicon ICY, ...) dans albumArtURI. service.logo n'est qu'un ultime fallback.
      const rawArtUrl =
        data.albumArtURI || data.albumArt || data.service?.logo || '../display-logo/logo.png';
      const artUrl = toProxyIfExternal(rawArtUrl);
      if (albumArt._failedUrls && albumArt._failedUrls.has(artUrl)) {
        albumArt.src = '../display-logo/logo.png';
      } else if (albumArt.src !== artUrl) {
        albumArt.onerror = () => {
          albumArt.onerror = null;
          if (!albumArt._failedUrls) albumArt._failedUrls = new Set();
          albumArt._failedUrls.add(artUrl);
          albumArt.src = '../display-logo/logo.png';
        };
        albumArt.src = artUrl;
      }
    }

    // Artiste / titre : fournis directement par le backend (parsing radio centralisé)
    if (titleEl) titleEl.textContent = data.title || '';
    if (artistEl) artistEl.textContent = data.artist || '';


  } else {
    widget.style.display = 'none';
    if (titleEl) titleEl.textContent = '';
    if (artistEl) artistEl.textContent = '';
  }
}

// ===============================================
//  PHOTO FURTIVE
// ===============================================
let sneakyPhotoContainer = null;
let sneakyPhotoList = [];
let sneakyPhotoIndex = 0;
let sneakyPhotoCurrentPath = null;

function isValidSneakyPath(photoPath) {
  // Valider que le path est une URL relative sûre (pas de protocol injection)
  return !!photoPath && typeof photoPath === 'string' && !/^[a-z]+:/i.test(photoPath);
}

function setSneakyPhotoImage(img, photoPath) {
  sneakyPhotoCurrentPath = photoPath;
  img.src = `${photoPath}?t=${Date.now()}`;
  // Chaque photo repart de la gauche : relancer l'animation de glissement.
  img.style.animation = 'none';
  void img.offsetWidth;
  img.style.animation = '';
}

function advanceSneakyPhoto() {
  if (!sneakyPhotoContainer || sneakyPhotoList.length <= 1) return;
  sneakyPhotoIndex = (sneakyPhotoIndex + 1) % sneakyPhotoList.length;
  const img = sneakyPhotoContainer.querySelector('img.sneaky-photo');
  if (!img) return;
  setSneakyPhotoImage(img, sneakyPhotoList[sneakyPhotoIndex]);
}

function showSneakyPhotos(photoPaths) {
  const photos = photoPaths.filter(isValidSneakyPath);
  if (photos.length === 0) {
    hideSneakyPhoto();
    return;
  }

  const sameList =
    photos.length === sneakyPhotoList.length &&
    photos.every((photoPath, index) => photoPath === sneakyPhotoList[index]);
  if (sameList && sneakyPhotoContainer) return;

  if (!sneakyPhotoContainer) {
    sneakyPhotoContainer = document.createElement('div');
    sneakyPhotoContainer.className = 'sneaky-photo-container';
    sneakyPhotoContainer.id = 'sneaky-photo-container';

    const img = document.createElement('img');
    img.className = 'sneaky-photo';
    img.alt = 'Photo furtive';
    img.onerror = () => hideSneakyPhoto();
    // Une photo passe à la suivante à la fin de son glissement (20 s).
    img.addEventListener('animationiteration', advanceSneakyPhoto);

    sneakyPhotoContainer.appendChild(img);
    document.body.appendChild(sneakyPhotoContainer);
  }

  const img = sneakyPhotoContainer.querySelector('img.sneaky-photo');
  if (!img) return;
  sneakyPhotoList = photos;
  const currentIndex = sneakyPhotoCurrentPath
    ? photos.indexOf(sneakyPhotoCurrentPath)
    : -1;
  if (currentIndex >= 0) {
    // Ajout à un flux en cours : garder la photo affichée, la suivante prend le relais.
    sneakyPhotoIndex = currentIndex;
  } else {
    sneakyPhotoIndex = 0;
    setSneakyPhotoImage(img, photos[0]);
  }
}

function hideSneakyPhoto() {
  if (sneakyPhotoContainer) {
    sneakyPhotoContainer.remove();
    sneakyPhotoContainer = null;
  }
  sneakyPhotoList = [];
  sneakyPhotoIndex = 0;
  sneakyPhotoCurrentPath = null;
}

// ===============================================
//  DÉFILEMENT AUTOMATIQUE
// ===============================================
function startAutoScroll() {
  const mainElement = document.querySelector('main');
  if (!mainElement) return;

  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  // Wrapper GPU-composited : transform au lieu de scrollTop → pas de reflow par frame
  const wrapper = document.createElement('div');
  wrapper.style.willChange = 'transform';
  while (mainElement.firstChild) {
    wrapper.appendChild(mainElement.firstChild);
  }
  mainElement.appendChild(wrapper);

  let scrollPosition = 0;
  const scrollSpeedPxPerSec = 30;
  const pauseAtBottom = 3000;
  const pauseAtTop = 2000;
  let pauseUntil = 0;
  let lastTs = null;
  let rafId = null;

  function step(ts) {
    const maxScroll = Math.max(0, wrapper.scrollHeight - mainElement.clientHeight);

    if (lastTs == null) lastTs = ts;
    const dtMs = ts - lastTs;
    lastTs = ts;

    if (maxScroll <= 0) {
      wrapper.style.transform = 'translate3d(0, 0, 0)';
      rafId = requestAnimationFrame(step);
      return;
    }

    if (ts < pauseUntil) {
      rafId = requestAnimationFrame(step);
      return;
    }

    scrollPosition += (scrollSpeedPxPerSec * dtMs) / 1000;

    if (scrollPosition >= maxScroll) {
      scrollPosition = maxScroll;
      wrapper.style.transform = `translate3d(0, -${scrollPosition}px, 0)`;
      pauseUntil = ts + pauseAtBottom;
      setTimeout(() => {
        scrollPosition = 0;
        wrapper.style.transform = 'translate3d(0, 0, 0)';
        pauseUntil = performance.now() + pauseAtTop;
      }, pauseAtBottom);
    } else {
      wrapper.style.transform = `translate3d(0, -${scrollPosition}px, 0)`;
    }

    rafId = requestAnimationFrame(step);
  }

  rafId = requestAnimationFrame(step);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!rafId) {
      lastTs = null;
      rafId = requestAnimationFrame(step);
    }
  });
}



// ===============================================
//  SILENT TOKEN REFRESH (toutes les 6h)
// ===============================================
async function refreshTokenSilently() {
  try {
    await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include'
    });
  } catch { /* silencieux */ }
}


// ===============================================
//  CURSEUR : masque quand la souris ne bouge pas
// ===============================================
// Le compositeur Cage affiche le pointeur en permanence. On le masque
// apres un delai sans mouvement, et on le montre des que la souris bouge.
// Desactive en preview admin (iframe du Dashboard).
const CURSOR_IDLE_MS = 3000;

function installCursorAutoHide() {
  if (IS_PREVIEW) return;
  const root = document.documentElement;
  let hideTimer = null;
  const hide = () => {
    hideTimer = null;
    root.classList.add('cursor-hidden');
  };
  const show = () => {
    root.classList.remove('cursor-hidden');
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, CURSOR_IDLE_MS);
  };
  window.addEventListener('mousemove', show, { passive: true });
  window.addEventListener('mousedown', show, { passive: true });
  window.addEventListener('wheel', show, { passive: true });
  hide(); // masque au chargement, avant le premier mouvement
}

// ===============================================
//  INITIALISATION
// ===============================================
async function init() {
  console.log('🚀 Dashboard TV (eM@g) — Initialisation...');
  if (IS_PREVIEW) {
    console.log('👁 Mode preview actif — attente des overrides via postMessage');
    window.addEventListener('message', (evt) => {
      // Best-effort : accepter n'importe quelle origine (iframe admin locale).
      // Ne traite que les payloads structures explicitement pour preview.
      const data = evt.data;
      if (data && typeof data === 'object' && data.type === 'tv-preview:overrides') {
        previewOverrides = data.overrides || {};
        if (lastRawState) applyTVState(mergePreviewOverrides(lastRawState));
      }
    });
  }

  // Déverrouillage audio : à installer avant le premier play() (kiosk sans geste).
  installAudioUnlock();

  // Curseur masque apres 3 s sans mouvement (kiosque Cage).
  installCursorAutoHide();

  // Charger l'état complet (config, events, rules, sonos, sneaky, welcome)
  await loadTVState();

  // Mise à jour immédiate
  updateDateTime();
  loadWeather();

  // Intervalles de mise à jour, portés par le scheduler partagé : une seule
  // échéance armée à la fois, et les rappels dus au même instant partent
  // groupés. Le kiosque est toujours visible, donc le rattrapage au retour ne
  // joue qu'en cas de mise en veille ou de prévisualisation masquée.
  registerPoll({ callback: updateDateTime, delayMs: 1000 }); // Horloge : chaque seconde
  registerPoll({ callback: loadTVState, delayMs: 30000 }); // État complet : toutes les 30s
  registerPoll({ callback: loadWeather, delayMs: 600000 }); // Météo : toutes les 10 min
  registerPoll({ callback: loadSonosNowPlaying, delayMs: 5000 }); // Sonos : toutes les 5s
  if (!IS_PREVIEW) {
    // Pas d'alarme sonore en preview admin.
    registerPoll({ callback: checkAlarms, delayMs: 1000 });
  }

  // Token refresh : toutes les 6h
  registerPoll({ callback: refreshTokenSilently, delayMs: 6 * 60 * 60 * 1000 });

  // Démarrer le défilement automatique
  startAutoScroll();

  console.log('✅ Dashboard TV initialisé');
}

// ===============================================
//  DÉMARRAGE
// ===============================================
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
