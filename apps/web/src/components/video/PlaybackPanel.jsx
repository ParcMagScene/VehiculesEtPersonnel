// ═══════════════════════════════════════════════════════════════
// PlaybackPanel.jsx — Relecture des enregistrements NVR
// ═══════════════════════════════════════════════════════════════

import './PlaybackPanel.css';

import {
  AlertCircle,
  Archive,
  Calendar,
  Clock,
  Download,
  Film,
  Loader,
  Pause,
  Play,
  Sparkles,
  Square,
  X,
  ZoomIn,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button, DateField, Tooltip } from '@/design-system';

import { useVideoGridFit } from '../../hooks/useVideoGridFit';
import { useWhepSession } from '../../hooks/useWhepSession';
import api from '../../utils/api';
import PlaybackCameraPicker from './PlaybackCameraPicker';

const PlaybackPanel = ({ cameras, initialCameraId }) => {
  const [selectedCameraId, setSelectedCameraId] = useState(() => Number(initialCameraId) || null);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [recordings, setRecordings] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);

  // Playback state
  const [playing, setPlaying] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [playbackError, setPlaybackError] = useState(null);
  const [currentSegment, setCurrentSegment] = useState(null);

  // Archive du serveur : utilisée quand le NVR ne garde plus la date demandée.
  const [archiveSegments, setArchiveSegments] = useState([]);
  const [archiveUrl, setArchiveUrl] = useState(null);

  // Détections locales (IA) : personnes trouvées dans les segments archivés.
  const [detections, setDetections] = useState([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeFrames, setAnalyzeFrames] = useState(0);
  const [detectionError, setDetectionError] = useState(null);
  const [detectionRefresh, setDetectionRefresh] = useState(0);
  const [activeDetection, setActiveDetection] = useState(null);
  const [zoomScale, setZoomScale] = useState(3);
  const [clipSeconds, setClipSeconds] = useState(10);

  // Commandes du lecteur : pause et position dans le segment.
  const [paused, setPaused] = useState(false);
  const [positionSec, setPositionSec] = useState(0);

  // Le lecteur suit la forme de l image, comme la grille : plus grande zone
  // 16/9 qui tient dans la place disponible.
  const { wrapRef: playerRef, gridStyle: frameStyle } = useVideoGridFit({
    cols: 1,
    rows: 1,
    gap: 0,
    measureHeader: false,
  });

  const connectingRef = useRef(false);
  const retryCountRef = useRef(0);
  const isMountedRef = useRef(true);

  // Négociation WHEP commune au direct et à la relecture : un seul peer, une
  // seule session, fermeture dans tous les cas d'erreur.
  const { videoRef, start: startWhep, stop: stopWhep } = useWhepSession();

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Filtrer les caméras qui supportent le playback (NVR avec enregistrement)
  const nvrCameras = useMemo(
    () => cameras.filter((c) => c.enabled && c.supportsPlayback),
    [cameras],
  );

  const selectedCamera = nvrCameras.find((c) => c.id === selectedCameraId) || null;

  // Rechercher les enregistrements
  const handleSearch = useCallback(
    async (cameraId = selectedCameraId, day = date) => {
      if (!cameraId || !day) return;
      setSearching(true);
      setSearchError(null);
      setRecordings([]);
      try {
        const result = await api.getRecordings(cameraId, day);
        if (!isMountedRef.current) return;
        const list = result.recordings || [];
        setRecordings(list);
        // Le NVR ne garde que quelques jours : on liste aussi l'archive du
        // serveur. Elle sert au repli de relecture et à l'analyse IA.
        const archive = await api.getArchiveSegments(cameraId, day).catch(() => null);
        if (!isMountedRef.current) return;
        const archived = archive?.segments || [];
        setArchiveSegments(archived);
        if (list.length === 0 && archived.length === 0) {
          setSearchError('Aucun enregistrement trouvé pour cette date');
        }
      } catch (e) {
        if (!isMountedRef.current) return;
        const detail = e.response?.data?.detail;
        setSearchError(detail ? `${e.message} : ${detail}` : e.message || 'Erreur de recherche');
      } finally {
        if (isMountedRef.current) setSearching(false);
      }
    },
    [selectedCameraId, date],
  );

  // Arrêter le playback en cours
  const stopPlayback = useCallback(async () => {
    stopWhep();
    setArchiveUrl(null);
    setPlaying(false);
    setConnecting(false);
    setCurrentSegment(null);
    setPaused(false);
    setPositionSec(0);
  }, [stopWhep]);

  // Charge les détections de la caméra et de la date choisies.
  useEffect(() => {
    if (!selectedCameraId) {
      setDetections([]);
      return undefined;
    }
    let alive = true;
    api
      .getVideoDetections(selectedCameraId, date)
      .then((data) => {
        if (alive) setDetections(data.detections || []);
      })
      .catch((error) => {
        if (!alive) return;
        setDetections([]);
        setDetectionError(error?.message || 'Chargement des détections impossible');
      });
    return () => {
      alive = false;
    };
  }, [selectedCameraId, date, detectionRefresh]);

  // Analyse un segment archivé : la tâche tourne sur le serveur, on suit son état.
  const analyzeSegmentIA = useCallback(
    async (segment) => {
      if (!selectedCameraId) return;
      setAnalyzing(true);
      setAnalyzeFrames(0);
      setDetectionError(null);
      try {
        const duration = Math.max(10, Math.min(120, Math.round(segment.duration)));
        let job = await api.analyzeRecording(selectedCameraId, segment.start, duration);
        // Un redémarrage de l'API coupe le suivi : on réessaie avant d'abandonner,
        // sinon l'état « echec » écrit au démarrage ne serait jamais lu.
        let pollsFailed = 0;
        // 450 tours de 2 s : on arrête au bout de 15 minutes.
        for (let tour = 0; job.status === 'en_cours' && tour < 450; tour += 1) {
          await new Promise((done) => setTimeout(done, 2000));
          try {
            job = await api.getAnalysisJob(selectedCameraId, job.id);
            pollsFailed = 0;
            setAnalyzeFrames(job.frames);
          } catch (error) {
            pollsFailed += 1;
            // 15 tours = 30 s de serveur injoignable : on abandonne.
            if (pollsFailed >= 15) throw error;
          }
        }
        if (job.status === 'en_cours') {
          setDetectionError('Analyse trop longue : relancez-la plus tard');
          return;
        }
        if (job.status === 'echec') {
          setDetectionError(job.error || 'Analyse impossible');
          return;
        }
        setDetectionRefresh((value) => value + 1);
      } catch (error) {
        setDetectionError(error.response?.data?.error || 'Analyse impossible');
      } finally {
        setAnalyzing(false);
      }
    },
    [selectedCameraId],
  );

  const handleSelectCamera = useCallback(
    (cameraId) => {
      if (!cameraId || cameraId === selectedCameraId) return;
      stopPlayback();
      setSelectedCameraId(cameraId);
      setSearchError(null);
      handleSearch(cameraId, date);
    },
    [selectedCameraId, stopPlayback, handleSearch, date],
  );

  // Relecture d'un segment archivé sur le serveur (fMP4, lecteur natif).
  const startArchivePlayback = useCallback(
    (segment) => {
      stopWhep();
      setPlaying(false);
      setConnecting(false);
      setCurrentSegment(null);
      setPlaybackError(null);
      setArchiveUrl(api.getArchiveSegmentUrl(selectedCameraId, segment.start, segment.duration));
    },
    [stopWhep, selectedCameraId],
  );

  // Démarrer le playback d'un segment
  const startPlayback = useCallback(
    async (startTime, endTime) => {
      if (connectingRef.current) return; // Empêcher les clics multiples (ref = pas de stale closure)
      connectingRef.current = true;
      await stopPlayback();
      setConnecting(true);
      setPlaybackError(null);
      setCurrentSegment({ startTime, endTime });

      try {
        await startWhep({
          negotiate: (sdp) => api.startPlayback(selectedCameraId, sdp, startTime, endTime),
          onStreaming: () => {
            setPlaying(true);
            setConnecting(false);
          },
          onIceStateChange: (state) => {
            if (state === 'connected') {
              retryCountRef.current = 0;
            }
            if (state === 'failed' || state === 'disconnected') {
              if (retryCountRef.current < 3) {
                retryCountRef.current++;
                setPlaybackError(`Connexion perdue — tentative ${retryCountRef.current}/3...`);
                setPlaying(false);
                setTimeout(() => {
                  if (isMountedRef.current) startPlayback(startTime, endTime);
                }, 2000);
              } else {
                setPlaybackError('Connexion perdue — échec après 3 tentatives');
                setPlaying(false);
              }
            }
          },
        });
      } catch (e) {
        setPlaybackError(e.message || 'Erreur de connexion');
        setConnecting(false);
        setPlaying(false);
      } finally {
        connectingRef.current = false;
      }
    },
    [selectedCameraId, startWhep, stopPlayback],
  );

  // Temps ecoule dans le segment : le flux WHEP est en direct, la duree du
  // media n est donc pas fiable. On compte le temps de lecture reel.
  useEffect(() => {
    if (!playing || paused) return undefined;
    const timer = setInterval(() => setPositionSec((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [playing, paused]);

  // Pause / reprise du flux de relecture. L etat local fait foi : sur un flux
  // MediaStream, la propriete `paused` de la balise ne suit pas l etat reel.
  // A la reprise, on rattache le flux : sans cela, l image reste figee.
  const togglePause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (paused) {
      const stream = video.srcObject;
      if (stream) {
        video.srcObject = null;
        video.srcObject = stream;
      }
      video.play().catch(() => {});
      setPaused(false);
    } else {
      video.pause();
      setPaused(true);
    }
  }, [videoRef, paused]);

  // Durée du segment en cours, en secondes.
  const segmentSeconds = currentSegment
    ? Math.max(0, (parseTime(currentSegment.endTime) - parseTime(currentSegment.startTime)) * 60)
    : 0;

  // Recherche automatique dès qu'une caméra et une date sont sélectionnées
  useEffect(() => {
    if (selectedCameraId && date) {
      handleSearch();
    }
  }, [selectedCameraId, date, handleSearch]);

  // Cleanup au démontage
  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, [stopPlayback]);

  // Construire la timeline à partir des enregistrements
  const timelineSegments = recordings.map((r) => {
    const start = parseTime(r.startTime);
    const end = parseTime(r.endTime);
    return { ...r, startMinutes: start, endMinutes: end };
  });

  return (
    <div className="playback-panel">
      {/* Contrôles de recherche */}
      <div className="playback-panel__controls">
        <div className="playback-panel__field">
          <label>
            <Film size={14} /> Caméra
          </label>
          <span className="playback-panel__camera">
            {selectedCamera ? selectedCamera.name : 'Aucune caméra sélectionnée'}
          </span>
        </div>
        <div className="playback-panel__field">
          <label>
            <Calendar size={14} /> Date
          </label>
          <DateField
            value={date}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(v) => setDate(v)}
            ariaLabel="Date"
          />
        </div>
        {searching && (
          <Loader
            size={16}
            className="spin u-dyn-color"
            style={{ '--u-color': 'var(--accent)', marginLeft: 8 }}
          />
        )}
      </div>

      <PlaybackCameraPicker
        cameras={nvrCameras}
        selectedId={selectedCameraId}
        onSelect={handleSelectCamera}
      />

      {searchError && (
        <div className="playback-panel__info">
          <AlertCircle size={16} /> {searchError}
        </div>
      )}

      {/* Timeline */}
      {recordings.length > 0 && (
        <div className="playback-panel__timeline-wrap">
          <div className="playback-panel__timeline-header">
            <Clock size={14} />
            <span>
              {recordings.length} segment{recordings.length > 1 ? 's' : ''} trouvé
              {recordings.length > 1 ? 's' : ''}
            </span>
          </div>
          <div className="playback-panel__timeline">
            <div className="playback-panel__timeline-bar">
              {/* Marqueurs d'heures */}
              {Array.from({ length: 25 }, (_, h) => (
                <div
                  key={h}
                  className="playback-panel__timeline-tick"
                  style={{ left: `${(h / 24) * 100}%` }}
                >
                  <span>{String(h).padStart(2, '0')}h</span>
                </div>
              ))}
              {/* Segments */}
              {timelineSegments.map((seg, i) => {
                const left = (seg.startMinutes / 1440) * 100;
                const width = Math.max(((seg.endMinutes - seg.startMinutes) / 1440) * 100, 0.5);
                const isActive = currentSegment?.startTime === seg.startTime;
                return (
                  <div
                    key={i}
                    className={`playback-panel__timeline-segment ${isActive ? 'active' : ''}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    role="button"
                    tabIndex={0}
                    aria-label={`Lire le segment de ${seg.startTime.slice(11, 16)} à ${seg.endTime.slice(11, 16)}`}
                    onClick={() => startPlayback(seg.startTime, seg.endTime)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        startPlayback(seg.startTime, seg.endTime);
                      }
                    }}
                    title={`${seg.startTime.slice(11, 16)} → ${seg.endTime.slice(11, 16)} (${formatSize(seg.size)})`}
                  />
                );
              })}
            </div>
          </div>
          {/* Liste segments cliquables */}
          <div className="playback-panel__segments">
            {recordings.map((rec, i) => {
              const isActive = currentSegment?.startTime === rec.startTime;
              return (
                <Button
                  variant="ghost"
                  key={i}
                  className={`playback-panel__segment-btn ${isActive ? 'active' : ''}`}
                  onClick={() => startPlayback(rec.startTime, rec.endTime)}
                >
                  <Play size={12} />
                  <span>
                    {rec.startTime.slice(11, 16)} → {rec.endTime.slice(11, 16)}
                  </span>
                  <span className="playback-panel__segment-size">{formatSize(rec.size)}</span>
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {/* Archive du serveur */}
      {archiveSegments.length > 0 && (
        <div className="playback-panel__timeline-wrap">
          <div className="playback-panel__timeline-header">
            <Archive size={14} />
            <span>
              {archiveSegments.length} segment{archiveSegments.length > 1 ? 's' : ''} dans l'archive
              du serveur
            </span>
          </div>
          <div className="playback-panel__segments">
            {archiveSegments.map((segment, i) => (
              <div className="playback-panel__segment-row" key={i}>
                <Button
                  variant="ghost"
                  className="playback-panel__segment-btn"
                  onClick={() => startArchivePlayback(segment)}
                >
                  <Play size={12} />
                  <span>
                    {formatArchiveTime(segment.start)} →{' '}
                    {formatArchiveTime(segment.start, segment.duration)}
                  </span>
                  <span className="playback-panel__segment-size">
                    {Math.max(1, Math.round(segment.duration / 60))} min
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  className="playback-panel__segment-ai"
                  onClick={() => analyzeSegmentIA(segment)}
                  disabled={analyzing}
                  title="Détecter les personnes (IA locale)"
                >
                  {analyzing ? <Loader size={12} className="spin" /> : <Sparkles size={12} />}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Détections locales (IA) */}
      <div className="playback-panel__ai">
        <div className="playback-panel__timeline-header">
          <Sparkles size={14} />
          <span>
            Détections (IA) — {detections.length} personne{detections.length > 1 ? 's' : ''} sur
            cette date
          </span>
          {analyzing && (
            <span>
              <Loader size={12} className="spin" /> {analyzeFrames} images
            </span>
          )}
        </div>
        {detections.length === 0 && !analyzing && (
          <p className="playback-panel__ai-hint">
            Cliquez sur l'étoile d'un segment archivé : les personnes sont détectées et suivies sur
            le serveur, sans envoi à l'extérieur.
          </p>
        )}
        {detections.length > 0 && (
          <div className="playback-panel__ai-strip">
            {detections.map((item) => (
              <Button
                variant="ghost"
                key={item.id}
                className="playback-panel__ai-card"
                onClick={() => setActiveDetection(item)}
                title={`Personne ${item.trackId} à ${formatDetectionTime(item.detectedAt)}`}
              >
                <img src={api.getDetectionThumbnailUrl(item.id)} alt="" loading="lazy" />
                <span>{formatDetectionTime(item.detectedAt)}</span>
                <span className="playback-panel__ai-score">{Math.round(item.score * 100)} %</span>
              </Button>
            ))}
          </div>
        )}
        {detectionError && <p className="playback-panel__ai-error">{detectionError}</p>}
      </div>

      {/* Éditeur : zoom et export d'une détection */}
      {activeDetection && (
        <div className="playback-panel__editor" role="dialog" aria-modal="true">
          <div className="playback-panel__editor-card">
            <div className="playback-panel__editor-head">
              <strong>
                Personne {activeDetection.trackId} —{' '}
                {formatDetectionTime(activeDetection.detectedAt)}
              </strong>
              <Button variant="ghost" onClick={() => setActiveDetection(null)} aria-label="Fermer">
                <X size={16} />
              </Button>
            </div>
            <img
              className="playback-panel__editor-image"
              src={api.getDetectionZoomUrl(activeDetection.id, zoomScale)}
              alt="Personne détectée"
            />
            <div className="playback-panel__editor-zoom">
              <ZoomIn size={14} />
              <input
                type="range"
                min="1"
                max="6"
                step="1"
                value={zoomScale}
                onChange={(event) => setZoomScale(Number(event.target.value))}
              />
              <span>x{zoomScale}</span>
            </div>
            <div className="playback-panel__editor-actions">
              <a
                className="playback-panel__editor-link"
                href={api.getDetectionZoomUrl(activeDetection.id, zoomScale)}
                download={`personne-${activeDetection.id}.jpg`}
              >
                <Download size={14} /> Image
              </a>
              <a
                className="playback-panel__editor-link"
                href={api.getDetectionClipUrl(activeDetection.id, clipSeconds)}
                download={`detection-${activeDetection.id}.mp4`}
              >
                <Download size={14} /> Séquence
              </a>
              {[5, 10, 30].map((value) => (
                <Button
                  key={value}
                  variant="ghost"
                  className={`playback-panel__editor-duration${
                    clipSeconds === value ? ' is-active' : ''
                  }`}
                  onClick={() => setClipSeconds(value)}
                  aria-pressed={clipSeconds === value}
                >
                  {value} s
                </Button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Lecteur vidéo */}
      <div className="playback-panel__player" ref={playerRef}>
        <div className="playback-panel__frame" style={frameStyle || undefined}>
          {!playing && !connecting && !currentSegment && !archiveUrl && (
            <div className="playback-panel__placeholder">
              <Film size={48} style={{ opacity: 0.2 }} />
              <p>Sélectionnez une date, puis cliquez sur un segment pour lancer la relecture</p>
            </div>
          )}
          {connecting && (
            <div className="playback-panel__overlay">
              <Loader size={32} className="spin" />
              <span>Connexion au flux de relecture…</span>
            </div>
          )}
          {playbackError && (
            <div className="playback-panel__overlay playback-panel__overlay--error">
              <AlertCircle size={32} />
              <span>{playbackError}</span>
            </div>
          )}
          {archiveUrl ? (
            <video
              key={archiveUrl}
              src={archiveUrl}
              controls
              autoPlay
              playsInline
              className="playback-panel__video"
            />
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted={false}
              className="playback-panel__video"
            />
          )}
          {(playing || connecting || currentSegment) && !archiveUrl && (
            <div className="playback-panel__player-controls">
              <Tooltip content="Arrêter" position="bottom">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={stopPlayback}
                  aria-label="Arrêter la relecture"
                >
                  <Square size={16} /> Arrêter
                </Button>
              </Tooltip>
              <Tooltip content={paused ? 'Reprendre' : 'Mettre en pause'} position="bottom">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={togglePause}
                  disabled={!playing}
                  aria-label={paused ? 'Reprendre la relecture' : 'Mettre la relecture en pause'}
                >
                  {paused ? <Pause size={16} /> : <Play size={16} />}
                </Button>
              </Tooltip>
              <div
                className="playback-panel__seek"
                role="progressbar"
                aria-label="Position dans le segment"
                aria-valuemin={0}
                aria-valuemax={segmentSeconds || 0}
                aria-valuenow={Math.min(positionSec, segmentSeconds || positionSec)}
                aria-valuetext={`${formatClock(positionSec)} sur ${formatClock(segmentSeconds)}`}
              >
                <div
                  className="playback-panel__seek-fill"
                  style={{
                    width: `${
                      segmentSeconds ? Math.min(100, (positionSec / segmentSeconds) * 100) : 0
                    }%`,
                  }}
                />
              </div>
              <span className="playback-panel__time">
                {formatClock(positionSec)} / {formatClock(segmentSeconds)}
              </span>
              {currentSegment && (
                <span className="playback-panel__now-playing">
                  🎬 {currentSegment.startTime.slice(11, 16)} →{' '}
                  {currentSegment.endTime.slice(11, 16)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {nvrCameras.length === 0 && (
        <div className="playback-panel__empty">
          <AlertCircle size={32} style={{ opacity: 0.3 }} />
          <p>Aucune caméra NVR configurée pour la relecture</p>
        </div>
      )}
    </div>
  );
};

// Helpers

function parseTime(dateStr) {
  // "2026-03-25 14:30:00" → minutes depuis minuit (870)
  const match = dateStr.match(/(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return 0;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

// Heure locale d'un segment archivé (RFC3339). Avec `offsetSeconds`, on
// affiche la fin du segment.
function formatArchiveTime(isoStart, offsetSeconds = 0) {
  const date = new Date(new Date(isoStart).getTime() + offsetSeconds * 1000);
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

// Heure:minute:seconde d'une détection (heure locale du poste).
function formatDetectionTime(isoValue) {
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes > 1e9) return `${(bytes / 1e9).toFixed(1)} Go`;
  if (bytes > 1e6) return `${(bytes / 1e6).toFixed(0)} Mo`;
  return `${(bytes / 1e3).toFixed(0)} Ko`;
}

export default PlaybackPanel;
