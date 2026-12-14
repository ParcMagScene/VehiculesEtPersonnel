// ═══════════════════════════════════════════════════════════════
// MobileVideo.jsx — Vidéosurveillance sur téléphone
// ═══════════════════════════════════════════════════════════════
// Deux vues : les directs (WebRTC) et les enregistrements du jour (segments
// d'archive, lisibles par un simple lecteur vidéo). Réservé aux
// administrateurs, comme l'écran vidéo du bureau.

import './MobileVideo.css';

import { ArrowLeft, Clock, Video } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { Button, DateField, SegmentedControl, Spinner } from '@/design-system';

import { useCameraList } from '../../hooks/useCameraList';
import api from '../../utils/api';
import CameraPlayerWebRTC from '../video/CameraPlayerWebRTC';
import CameraStatus from '../video/CameraStatus';

/** Date locale au format ISO `AAAA-MM-JJ`. */
const localDate = (at = new Date()) =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(
    at.getDate(),
  ).padStart(2, '0')}`;

const formatTime = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};

const formatDuration = (seconds) => {
  const total = Math.round(Number(seconds) || 0);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (!minutes) return `${rest} s`;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
};

function MobileVideo({ onBack, currentUser }) {
  const isAdmin = !!currentUser?.isAdmin || currentUser?.role === 'admin';
  const { cameras, loading, error } = useCameraList();
  const [tab, setTab] = useState('live');
  const [liveId, setLiveId] = useState(null);
  const [recordCameraId, setRecordCameraId] = useState(null);
  const [day, setDay] = useState(localDate());
  const [segments, setSegments] = useState([]);
  const [segmentsLoading, setSegmentsLoading] = useState(false);
  const [segmentsError, setSegmentsError] = useState(null);
  const [playing, setPlaying] = useState(null);

  const enabledCameras = useMemo(() => cameras.filter((camera) => camera.enabled), [cameras]);
  const liveCamera = enabledCameras.find((camera) => camera.id === liveId) || null;

  const loadSegments = useCallback(async (cameraId, date) => {
    setSegmentsLoading(true);
    setSegmentsError(null);
    setPlaying(null);
    try {
      const data = await api.getArchiveSegments(cameraId, date);
      setSegments(Array.isArray(data?.segments) ? data.segments : []);
    } catch (err) {
      setSegments([]);
      setSegmentsError(err?.message || 'Enregistrements indisponibles');
    } finally {
      setSegmentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin || tab !== 'records' || !recordCameraId) return;
    loadSegments(recordCameraId, day);
  }, [isAdmin, tab, recordCameraId, day, loadSegments]);

  const toggleTab = (value) => setTab(value);

  return (
    <div className="mobile-video">
      <header className="mvideo-header">
        <Button variant="ghost" onClick={onBack} aria-label="Retour">
          <ArrowLeft size={20} />
        </Button>
        <h2>Vidéosurveillance</h2>
      </header>

      {!isAdmin && <p className="mvideo-hint">Cette page est réservée aux administrateurs.</p>}

      {isAdmin && (
        <>
          <div className="mvideo-tabs">
            <SegmentedControl
              label="Vue de la vidéosurveillance"
              value={tab}
              onChange={toggleTab}
              options={[
                { value: 'live', label: 'Directs', icon: Video },
                { value: 'records', label: 'Enregistrements', icon: Clock },
              ]}
            />
          </div>

          {error && <p className="mvideo-hint">{error}</p>}
          {loading && (
            <div className="mvideo-loading">
              <Spinner size="lg" />
            </div>
          )}

          {!loading && tab === 'live' && (
            <>
              {liveCamera ? (
                <div className="mvideo-player">
                  <CameraPlayerWebRTC key={liveCamera.id} camera={liveCamera} autoConnect />
                </div>
              ) : (
                <p className="mvideo-hint">Choisissez une caméra pour voir le direct.</p>
              )}
              <ul className="mvideo-list">
                {enabledCameras.map((camera) => (
                  <li key={camera.id}>
                    <Button
                      variant="ghost"
                      className={`mvideo-item ${camera.id === liveId ? 'is-selected' : ''}`}
                      aria-pressed={camera.id === liveId}
                      onClick={() => setLiveId(camera.id === liveId ? null : camera.id)}
                    >
                      <span className="mvideo-item-name">{camera.name}</span>
                      <CameraStatus camera={camera} />
                    </Button>
                  </li>
                ))}
                {enabledCameras.length === 0 && (
                  <li className="mvideo-hint">Aucune caméra active.</li>
                )}
              </ul>
            </>
          )}

          {!loading && tab === 'records' && (
            <>
              <div className="mvideo-filters">
                <DateField value={day} max={localDate()} onChange={(value) => setDay(value)} />
              </div>

              <ul className="mvideo-list">
                {enabledCameras.map((camera) => (
                  <li key={camera.id}>
                    <Button
                      variant="ghost"
                      className={`mvideo-item ${camera.id === recordCameraId ? 'is-selected' : ''}`}
                      aria-pressed={camera.id === recordCameraId}
                      onClick={() => setRecordCameraId(camera.id)}
                    >
                      <span className="mvideo-item-name">{camera.name}</span>
                      <CameraStatus camera={camera} />
                    </Button>
                  </li>
                ))}
              </ul>

              {!recordCameraId && (
                <p className="mvideo-hint">Choisissez une caméra pour voir ses enregistrements.</p>
              )}
              {segmentsLoading && (
                <div className="mvideo-loading">
                  <Spinner size="lg" />
                </div>
              )}
              {segmentsError && <p className="mvideo-hint">{segmentsError}</p>}

              {playing && recordCameraId && (
                <video
                  key={`${playing.start}-${playing.duration}`}
                  className="mvideo-player"
                  controls
                  autoPlay
                  playsInline
                  src={api.getArchiveSegmentUrl(recordCameraId, playing.start, playing.duration)}
                />
              )}

              {!segmentsLoading && recordCameraId && !segmentsError && segments.length === 0 && (
                <p className="mvideo-hint">Aucun enregistrement pour cette date.</p>
              )}

              <ul className="mvideo-list">
                {segments.map((segment, index) => (
                  <li key={`${segment.start}-${index}`}>
                    <Button
                      variant="ghost"
                      className={`mvideo-item ${
                        playing?.start === segment.start ? 'is-selected' : ''
                      }`}
                      onClick={() => setPlaying(segment)}
                    >
                      <span className="mvideo-item-name">{formatTime(segment.start)}</span>
                      <span className="mvideo-item-meta">{formatDuration(segment.duration)}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

export default MobileVideo;
