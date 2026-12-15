// ═══════════════════════════════════════════════════════════════
// CameraPlayerWebRTC.jsx — Lecteur vidéo WebRTC pour une caméra
// ═══════════════════════════════════════════════════════════════

import { Aperture, Camera, Film, Maximize, Minimize, RefreshCw, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  Button,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Spinner,
  Tooltip,
} from '@/design-system';

import { STATUS_COLORS } from '../../constants/colors';
import { useAuth } from '../../contexts/AuthContext';
import { useWebRTCStream } from '../../hooks/useWebRTCStream';
import api from '../../utils/api';
import { describeStreamError } from '../../utils/videoErrors';

const CameraPlayerWebRTC = ({
  camera,
  autoConnect = true,
  connectDelay = 0,
  onFullscreen,
  isFullscreen = false,
  onSelect,
  isSelected = false,
  onPlayback,
  onStreamError,
}) => {
  const { videoRef, status, error, errorCode, connect, disconnect } = useWebRTCStream(camera);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [frameLoading, setFrameLoading] = useState(false);
  // Image 1080p affichee dans une fenetre, avec sa definition reelle.
  const [hdFrame, setHdFrame] = useState(null);
  const [frameError, setFrameError] = useState(null);
  const hdFrameRef = useRef(null);
  // La route de l'image 1080p est réservée aux administrateurs.
  const { currentUser } = useAuth();
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (hdFrameRef.current?.url) URL.revokeObjectURL(hdFrameRef.current.url);
    };
  }, []);

  useEffect(() => {
    hdFrameRef.current = hdFrame;
  }, [hdFrame]);

  // Prévient le parent quand le flux échoue : il recharge l'état du proxy.
  useEffect(() => {
    if (status === 'error') onStreamError?.(errorCode || 'STREAM_ERROR');
  }, [status, errorCode, onStreamError]);

  useEffect(() => {
    if (autoConnect && camera?.enabled) {
      if (connectDelay > 0) {
        const timer = setTimeout(() => connect(), connectDelay);
        return () => {
          clearTimeout(timer);
          disconnect();
        };
      }
      connect();
    }
    return () => {
      disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera?.id, autoConnect]);

  const handleSnapshot = useCallback(async () => {
    if (!camera?.id) return;
    try {
      setSnapshotLoading(true);
      const url = await api.getSnapshot(camera.id);
      // Ouvrir dans un nouvel onglet ; fallback sur un lien si popup bloquee.
      const snapshotWindow = window.open(url, '_blank', 'noopener,noreferrer');
      // L URL objet n est jamais liberee par le navigateur : on la rend apres
      // un delai, le temps que l onglet charge l image.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (snapshotWindow) {
        snapshotWindow.opener = null;
      } else {
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.click();
      }
    } catch {
      // Fallback: essayer de capturer le canvas vidéo
      if (videoRef.current && videoRef.current.videoWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = videoRef.current.videoWidth;
        canvas.height = videoRef.current.videoHeight;
        canvas.getContext('2d').drawImage(videoRef.current, 0, 0);
        canvas.toBlob((blob) => {
          if (blob && blob.size > 0) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `snapshot_${camera.name}_${new Date().toISOString().slice(0, 19)}.jpg`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
          }
        }, 'image/jpeg');
      }
    } finally {
      if (isMountedRef.current) setSnapshotLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera?.id, camera?.name]);

  const statusLabel = {
    idle: 'En attente',
    connecting: 'Connexion...',
    streaming: 'En direct',
    error: error || 'Erreur',
  }[status];

  const statusColor = {
    idle: '#888',
    connecting: STATUS_COLORS.warning,
    streaming: STATUS_COLORS.successSoft,
    error: STATUS_COLORS.danger,
  }[status];

  // Cause de la panne, en français ; le code technique est gardé en dessous.
  const streamError = describeStreamError(errorCode, error);

  // Image 1080p prise sur le flux principal : aperçu et définition réelle.
  const handleHdFrame = useCallback(async () => {
    if (!camera?.id) return;
    setFrameLoading(true);
    setFrameError(null);
    try {
      const url = await api.getCameraFrame(camera.id);
      const size = await new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => resolve({ width: 0, height: 0 });
        image.src = url;
      });
      if (!isMountedRef.current) {
        URL.revokeObjectURL(url);
        return;
      }
      setHdFrame((previous) => {
        if (previous?.url) URL.revokeObjectURL(previous.url);
        return { url, width: size.width, height: size.height, at: new Date() };
      });
    } catch (frameLoadError) {
      if (isMountedRef.current) {
        setFrameError(frameLoadError?.message || 'Image 1080p indisponible');
      }
    } finally {
      if (isMountedRef.current) setFrameLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera?.id]);

  const closeHdFrame = useCallback(() => {
    setHdFrame((previous) => {
      if (previous?.url) URL.revokeObjectURL(previous.url);
      return null;
    });
    setFrameError(null);
  }, []);

  const downloadHdFrame = useCallback(() => {
    if (!hdFrame?.url) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const link = document.createElement('a');
    link.href = hdFrame.url;
    link.download = `image-hd_${camera?.name || camera?.id}_${stamp}.jpg`;
    link.click();
  }, [hdFrame, camera?.id, camera?.name]);

  return (
    <div
      className={`camera-player ${isFullscreen ? 'camera-player--fullscreen' : ''} ${isSelected ? 'camera-player--selected' : ''}`}
      onClick={() => onSelect?.(camera)}
    >
      <div className="camera-player__header">
        <div className="camera-player__status">
          <span
            className={['camera-player__dot', statusColor ? 'u-dyn-background-color' : '']
              .filter(Boolean)
              .join(' ')}
            style={{ '--u-background-color': statusColor }}
          />
          <span className="camera-player__name">{camera?.name || 'Caméra'}</span>
          {/* L'emplacement vient de la fiche caméra (Paramètres → Caméras vidéo). */}
          {camera?.location ? (
            <span className="camera-player__location" title={camera.location}>
              {camera.location}
            </span>
          ) : null}
          <span className="camera-player__status-text">{statusLabel}</span>
        </div>
        <div className="camera-player__actions">
          {camera?.supportsPlayback && onPlayback && (
            <Tooltip content="Enregistrements">
              <Button
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlayback(camera);
                }}
                className="camera-player__btn"
                aria-label={`Enregistrements de ${camera.name || 'la caméra'}`}
              >
                <Film size={16} />
              </Button>
            </Tooltip>
          )}
          <Tooltip content="Snapshot">
            <Button
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                handleSnapshot();
              }}
              disabled={status !== 'streaming' || snapshotLoading}
              className="camera-player__btn"
              aria-label={`Prendre une capture de ${camera?.name || 'la caméra'}`}
            >
              <Camera size={16} />
            </Button>
          </Tooltip>
          {currentUser?.isAdmin && (
            <Tooltip content="Image 1080p">
              <Button
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  handleHdFrame();
                }}
                disabled={frameLoading}
                className="camera-player__btn"
                aria-label={`Prendre une image 1080p de ${camera?.name || 'la caméra'}`}
                aria-busy={frameLoading}
              >
                {frameLoading ? <Spinner size="sm" /> : <Aperture size={16} />}
              </Button>
            </Tooltip>
          )}
          {status === 'error' || status === 'idle' ? (
            <Tooltip content="Reconnecter">
              <Button
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  connect();
                }}
                className="camera-player__btn"
                aria-label={`Reconnecter ${camera?.name || 'la caméra'}`}
              >
                <RefreshCw size={16} />
              </Button>
            </Tooltip>
          ) : null}
          {onFullscreen && (
            <Tooltip content={isFullscreen ? 'Réduire' : 'Plein écran'}>
              <Button
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  onFullscreen(camera);
                }}
                className="camera-player__btn"
                aria-label={
                  isFullscreen ? 'Réduire la caméra' : 'Afficher la caméra en plein écran'
                }
              >
                {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="camera-player__viewport">
        {status === 'connecting' && (
          <div className="camera-player__overlay">
            <Spinner size="lg" />
            <span>Connexion au flux...</span>
          </div>
        )}
        {status === 'error' && (
          <div className="camera-player__overlay camera-player__overlay--error">
            <WifiOff size={32} />
            <span className="camera-player__error-title">{streamError.titre}</span>
            {streamError.aide && (
              <span className="camera-player__error-help">{streamError.aide}</span>
            )}
            {errorCode && <code className="camera-player__error-code">{errorCode}</code>}
            <Button
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                connect();
              }}
              className="camera-player__retry-btn"
              aria-label={`Réessayer ${camera?.name || 'la caméra'}`}
            >
              Réessayer
            </Button>
          </div>
        )}
        {status === 'idle' && !autoConnect && (
          <div className="camera-player__overlay">
            <WifiOff size={24} style={{ opacity: 0.4 }} />
            <span style={{ opacity: 0.6, fontSize: '0.85em' }}>Proxy vidéo arrêté (MediaMTX)</span>
          </div>
        )}
        <video ref={videoRef} autoPlay playsInline muted className="camera-player__video" />
      </div>

      {(hdFrame || frameError) && (
        <Modal open onClose={closeHdFrame} size="lg">
          <ModalHeader icon={<Aperture size={18} />} onClose={closeHdFrame}>
            Image 1080p — {camera?.name || 'Caméra'}
          </ModalHeader>
          <ModalBody>
            {hdFrame && (
              <>
                <img
                  className="hd-frame__image"
                  src={hdFrame.url}
                  alt={`Aperçu 1080p de ${camera?.name || 'la caméra'}`}
                />
                <p className="hd-frame__meta" role="status">
                  Définition : {hdFrame.width} × {hdFrame.height} px — prise à{' '}
                  {hdFrame.at.toLocaleTimeString('fr-FR')}
                </p>
                {hdFrame.width === 0 && (
                  <p className="hd-frame__error">Définition illisible dans le fichier.</p>
                )}
              </>
            )}
            {frameError && <p className="hd-frame__error">{frameError}</p>}
          </ModalBody>
          <ModalFooter align="end">
            <Button variant="secondary" type="button" onClick={closeHdFrame}>
              Fermer
            </Button>
            {hdFrame && (
              <Button type="button" onClick={downloadHdFrame}>
                Télécharger
              </Button>
            )}
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
};

export default CameraPlayerWebRTC;
