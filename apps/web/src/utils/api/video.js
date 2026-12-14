// API Client — Module Vidéo Surveillance
import { API_URL, toCamelCase, toSnakeCase } from './base.js';

export function registerVideoMethods(ApiClient) {
  // ── Caméras CRUD ──

  ApiClient.prototype.getVideoCameras = async function () {
    const data = await this.request('/video/cameras');
    return toCamelCase(data);
  };

  ApiClient.prototype.getVideoCamera = async function (id) {
    const data = await this.request(`/video/cameras/${id}`);
    return toCamelCase(data);
  };

  // ── Réglages de surveillance (section dédiée des paramètres) ──

  // Une ligne par caméra avec ses quatre interrupteurs, plus les alertes.
  ApiClient.prototype.getSurveillance = async function () {
    const data = await this.request('/video/surveillance');
    return toCamelCase(data);
  };

  // Change un ou plusieurs interrupteurs d'une caméra, sans redémarrage.
  // `patch` : recordEnabled, personDetectEnabled, plateDetectEnabled,
  // alertNotifyEnabled.
  ApiClient.prototype.setCameraSurveillance = async function (id, patch = {}) {
    const data = await this.request(`/video/cameras/${id}/surveillance`, {
      method: 'PUT',
      body: JSON.stringify(toSnakeCase(patch)),
    });
    return toCamelCase(data.camera || data);
  };

  ApiClient.prototype.createVideoCamera = async function (cameraData) {
    const data = await this.request('/video/cameras', {
      method: 'POST',
      body: JSON.stringify(toSnakeCase(cameraData)),
    });
    return toCamelCase(data);
  };

  ApiClient.prototype.updateVideoCamera = async function (id, cameraData) {
    const data = await this.request(`/video/cameras/${id}`, {
      method: 'PUT',
      body: JSON.stringify(toSnakeCase(cameraData)),
    });
    return toCamelCase(data);
  };

  ApiClient.prototype.deleteVideoCamera = async function (id) {
    return this.request(`/video/cameras/${id}`, { method: 'DELETE' });
  };

  // Mot de passe commun à toutes les caméras (compte unique du NVR).
  ApiClient.prototype.setVideoCamerasPassword = async function (password) {
    return this.request('/video/cameras/password', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  };

  // ── Archive du serveur ──

  // Segments archivés sur le disque du serveur pour une date.
  ApiClient.prototype.getArchiveSegments = async function (cameraId, date) {
    const data = await this.request(
      `/video/cameras/${cameraId}/archive?date=${encodeURIComponent(date)}`,
    );
    return toCamelCase(data);
  };

  // URL du flux d'un segment archivé (fMP4, lisible par un <video>).
  ApiClient.prototype.getArchiveSegmentUrl = function (cameraId, start, duration) {
    const params = new URLSearchParams({ start, duration: String(duration) });
    return `${API_URL}/video/cameras/${cameraId}/archive/segment?${params.toString()}`;
  };

  // ── Détections locales (IA) ──

  // Analyse une fenêtre d'enregistrement : personnes détectées et suivies.
  // Lance l'analyse en fond : la route rend une tâche à suivre.
  ApiClient.prototype.analyzeRecording = async function (cameraId, start, duration = 120) {
    const data = await this.request(`/video/cameras/${cameraId}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ start, duration }),
    });
    return toCamelCase(data.job);
  };

  // État d'une analyse : `en_cours`, `termine` ou `echec`.
  ApiClient.prototype.getAnalysisJob = async function (cameraId, jobId) {
    const data = await this.request(`/video/cameras/${cameraId}/analyze/${jobId}`);
    return toCamelCase(data.job);
  };

  // Détections enregistrées pour une caméra et une date.
  ApiClient.prototype.getVideoDetections = async function (cameraId, date) {
    const data = await this.request(
      `/video/cameras/${cameraId}/detections?date=${encodeURIComponent(date)}`,
    );
    return toCamelCase(data);
  };

  ApiClient.prototype.getDetectionThumbnailUrl = function (id) {
    return `${API_URL}/video/detections/${id}/thumbnail`;
  };

  ApiClient.prototype.getDetectionZoomUrl = function (id, scale = 3) {
    return `${API_URL}/video/detections/${id}/zoom?scale=${scale}`;
  };

  ApiClient.prototype.getDetectionClipUrl = function (id, seconds = 10) {
    return `${API_URL}/video/detections/${id}/clip?seconds=${seconds}`;
  };

  // Détection sur une image : point d'entrée pour les autres modules d'eM@g.
  ApiClient.prototype.detectPersonsInImage = async function (dataUrl) {
    return this.request('/video/ai/detect', {
      method: 'POST',
      body: JSON.stringify({ image: dataUrl }),
    });
  };

  // ── WebRTC ──

  ApiClient.prototype.whepNegotiate = async function (cameraId, offerSdp) {
    return this.request(`/video/cameras/${cameraId}/whep`, {
      method: 'POST',
      body: JSON.stringify({ sdp: offerSdp }),
    });
  };

  ApiClient.prototype.closeVideoSession = async function (token) {
    return this.request(`/video/sessions/${token}/close`, { method: 'POST' });
  };

  // ── PTZ ──

  ApiClient.prototype.sendPTZCommand = async function (cameraId, command, speed = 1) {
    return this.request(`/video/cameras/${cameraId}/ptz`, {
      method: 'POST',
      body: JSON.stringify({ command, speed }),
    });
  };

  // ── Snapshot ──

  ApiClient.prototype.getSnapshotUrl = function (cameraId) {
    return `${API_URL}/video/cameras/${cameraId}/snapshot`;
  };

  ApiClient.prototype.getSnapshot = async function (cameraId) {
    const blob = await this.requestBlob(`/video/cameras/${cameraId}/snapshot`);
    return URL.createObjectURL(blob);
  };

  ApiClient.prototype.getCameraFrameUrl = function (cameraId) {
    return `${API_URL}/video/cameras/${cameraId}/frame`;
  };

  // Image 1080p du flux principal : plus nette que la capture de la caméra.
  ApiClient.prototype.getCameraFrame = async function (cameraId) {
    const blob = await this.requestBlob(`/video/cameras/${cameraId}/frame`);
    return URL.createObjectURL(blob);
  };

  // ── Plaques lues (étape 4) ──

  // Lectures de plaques. Une date vide rend toutes les dates.
  ApiClient.prototype.getVideoPlates = async function ({
    date = '',
    plate = '',
    cameraId = '',
  } = {}) {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (plate) params.set('plate', plate);
    if (cameraId) params.set('cameraId', String(cameraId));
    const query = params.toString();
    const data = await this.request(`/video/plates${query ? `?${query}` : ''}`);
    return data.plates || [];
  };

  // Image fixe d'une lecture : JPEG renvoyé en adresse locale.
  ApiClient.prototype.getVideoPlateImage = async function (id) {
    const blob = await this.requestBlob(`/video/plates/${id}/image`);
    return URL.createObjectURL(blob);
  };

  // Enregistre le véhicule de la plaque et l'attribue à un utilisateur.
  ApiClient.prototype.savePlateVehicle = async function (id, body = {}) {
    const data = await this.request(`/video/plates/${id}/vehicle`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return data;
  };

  // Attribue une fiche à la plaque.
  ApiClient.prototype.setPlateLabel = async function (id, body = {}) {
    const data = await this.request(`/video/plates/${id}/label`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return data.mark;
  };

  // Plages horaires des alertes de plaques.
  ApiClient.prototype.getPlateAlertWindows = async function (kind = 'watch') {
    const data = await this.request(`/video/plate-alert-windows?kind=${kind}`);
    return { windows: data.windows || [], defaults: data.defaults || [] };
  };

  // Délai de conservation des lectures et alertes de plaques.
  ApiClient.prototype.getPlateRetention = async function (days) {
    const query = days === undefined ? '' : `?days=${Number(days)}`;
    const data = await this.request(`/video/plate-retention${query}`);
    return {
      days: Number(data.days) || 30,
      // Heure de la prochaine purge automatique, ou `null`.
      nextPurgeAt: data.nextPurgeAt || null,
      // Lignes qu'une purge de ce délai effacerait.
      pending: {
        readings: Number(data.pending?.readings) || 0,
        alerts: Number(data.pending?.alerts) || 0,
      },
    };
  };

  // `confirm: false` ne purge rien : la route répond 409 avec le décompte.
  ApiClient.prototype.savePlateRetention = async function (days, confirm = false) {
    return this.request('/video/plate-retention', {
      method: 'PUT',
      body: JSON.stringify({ days: Number(days), confirm: confirm === true }),
    });
  };

  // Plafond horaire et délai des alertes de plaques inconnues.
  ApiClient.prototype.getPlateUnknownRules = async function () {
    const data = await this.request('/video/plate-unknown-rules');
    return data.rules || {};
  };

  ApiClient.prototype.savePlateUnknownRules = async function (rules) {
    return this.request('/video/plate-unknown-rules', {
      method: 'PUT',
      body: JSON.stringify(rules),
    });
  };

  ApiClient.prototype.savePlateAlertWindows = async function (windows, kind = 'watch') {
    return this.request(`/video/plate-alert-windows?kind=${kind}`, {
      method: 'PUT',
      body: JSON.stringify({ windows }),
    });
  };

  // Plaques suivies vues récemment : liste et nombre pas encore vus.
  ApiClient.prototype.getPlateAlerts = async function () {
    const data = await this.request('/video/plate-alerts');
    return {
      alerts: data.alerts || [],
      unread: data.unread || 0,
      // Plaques inconnues arrêtées par le plafond horaire.
      blocked: Number(data.blocked) || 0,
    };
  };

  // Image fixe d'une alerte de suivi.
  ApiClient.prototype.getPlateAlertImage = async function (id) {
    const blob = await this.requestBlob(`/video/plate-alerts/${id}/image`);
    return URL.createObjectURL(blob);
  };

  // Marque une alerte comme vue.
  ApiClient.prototype.ackPlateAlert = async function (id) {
    return this.request(`/video/plate-alerts/${id}/ack`, { method: 'POST' });
  };

  // Marque toutes les alertes comme vues.
  ApiClient.prototype.ackAllPlateAlerts = async function () {
    return this.request('/video/plate-alerts/ack-all', { method: 'POST' });
  };

  // Active ou arrête l'alerte de suivi d'une plaque.
  ApiClient.prototype.setPlateAlert = async function (id, active) {
    const data = await this.request(`/video/plates/${id}/alert`, {
      method: 'POST',
      body: JSON.stringify({ active }),
    });
    return data.mark;
  };

  // ── Événements du direct (IA) ──

  ApiClient.prototype.getLiveEvents = async function ({ date = '' } = {}) {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    const data = await this.request(`/video/live-events${query}`);
    return data.events || [];
  };

  ApiClient.prototype.getLiveEventStillUrl = function (id) {
    return `${API_URL}/video/live-events/${id}/still`;
  };

  ApiClient.prototype.getLiveEventClipUrl = function (id) {
    return `${API_URL}/video/live-events/${id}/clip`;
  };

  // ── Caméras surveillées par l'IA ──

  ApiClient.prototype.getLiveWatch = async function () {
    const data = await this.request('/video/live-watch');
    return toCamelCase(data);
  };

  ApiClient.prototype.setLiveWatch = async function (cameraIds) {
    const data = await this.request('/video/live-watch', {
      method: 'PUT',
      body: JSON.stringify({ camera_ids: cameraIds }),
    });
    return toCamelCase(data);
  };

  // ── Zones de détection ──

  ApiClient.prototype.getCameraZones = async function (cameraId) {
    const data = await this.request(`/video/cameras/${cameraId}/zones`);
    return data.zones || [];
  };

  ApiClient.prototype.updateCameraZones = async function (cameraId, zones) {
    const data = await this.request(`/video/cameras/${cameraId}/zones`, {
      method: 'PUT',
      body: JSON.stringify({ zones }),
    });
    return data.zones || [];
  };

  // ── Admin ──

  ApiClient.prototype.getVideoLogs = async function (params = {}) {
    const qs = new URLSearchParams(params).toString();
    const data = await this.request(`/video/logs${qs ? '?' + qs : ''}`);
    return toCamelCase(data);
  };

  ApiClient.prototype.getVideoSessions = async function () {
    const data = await this.request('/video/sessions');
    return toCamelCase(data);
  };

  ApiClient.prototype.getVideoProxyStatus = async function () {
    return this.request('/video/proxy-status');
  };

  // État de l'archive du serveur : espace libre, chemins attendus, chemins
  // arrêtés. Route réservée aux admins.
  ApiClient.prototype.getArchiveStatus = async function () {
    const data = await this.request('/video/archive/status');
    return toCamelCase(data);
  };

  // `values` : valeurs du formulaire (non enregistrées). Sans elles, le
  // backend teste la fiche en base.
  ApiClient.prototype.testVideoCamera = async function (id, values) {
    return this.request(`/video/cameras/${id}/test`, {
      method: 'POST',
      body: JSON.stringify(values ? toSnakeCase(values) : {}),
    });
  };

  ApiClient.prototype.testAllVideoCameras = async function () {
    return this.request('/video/cameras/test-all', { method: 'POST' });
  };

  // ── Enregistrements / Playback ──

  ApiClient.prototype.getRecordings = async function (cameraId, date) {
    const data = await this.request(`/video/cameras/${cameraId}/recordings?date=${date}`);
    return toCamelCase(data);
  };

  ApiClient.prototype.startPlayback = async function (cameraId, offerSdp, startTime, endTime) {
    return this.request(`/video/cameras/${cameraId}/playback`, {
      method: 'POST',
      body: JSON.stringify({ sdp: offerSdp, startTime, endTime }),
    });
  };

  // ── Presets (vues multi-caméras) ──

  ApiClient.prototype.getVideoPresets = async function () {
    const data = await this.request('/video/presets');
    return toCamelCase(data);
  };

  ApiClient.prototype.createVideoPreset = async function (presetData) {
    const data = await this.request('/video/presets', {
      method: 'POST',
      body: JSON.stringify(toSnakeCase(presetData)),
    });
    return toCamelCase(data);
  };

  ApiClient.prototype.updateVideoPreset = async function (id, presetData) {
    const data = await this.request(`/video/presets/${id}`, {
      method: 'PUT',
      body: JSON.stringify(toSnakeCase(presetData)),
    });
    return toCamelCase(data);
  };

  ApiClient.prototype.deleteVideoPreset = async function (id) {
    return this.request(`/video/presets/${id}`, { method: 'DELETE' });
  };
}
