// Hook — Flux WebRTC pour une caméra (WHEP : client envoie l'offre, serveur répond)
import { useCallback, useEffect, useRef, useState } from 'react';

import { STATUS } from '../constants';
import api from '../utils/api';
import { useWhepSession } from './useWhepSession';

export function useWebRTCStream(camera) {
  const [status, setStatus] = useState('idle'); // idle | connecting | streaming | error
  const [error, setError] = useState(null);
  // Code d'erreur renvoyé par l'API (SOURCE_UNREACHABLE, PROXY_UNAVAILABLE…),
  // affiché tel quel pour ne pas masquer la cause réelle.
  const [errorCode, setErrorCode] = useState(null);
  const reconnectTimer = useRef(null);
  const reconnectAttempts = useRef(0);
  const connectRef = useRef(null); // Ref pour éviter les closures stale
  const MAX_RECONNECT = 2;

  // Toute la mécanique WHEP (peer, session, fermeture) vit dans le hook commun.
  const { videoRef, start, stop } = useWhepSession();

  const doReconnect = useCallback(() => {
    if (reconnectAttempts.current >= MAX_RECONNECT) {
      setStatus('error');
      setErrorCode('STREAM_LOST');
      setError('Connexion perdue avec le flux');
      return;
    }
    reconnectAttempts.current++;
    // Appeler connect via ref pour avoir la version courante. `start` ferme
    // lui-même la négociation précédente.
    connectRef.current?.();
  }, []);

  const connect = useCallback(async () => {
    if (!camera?.id || !camera.enabled) return;

    setStatus('connecting');
    setError(null);
    setErrorCode(null);

    try {
      await start({
        negotiate: (sdp) => api.whepNegotiate(camera.id, sdp),
        onStreaming: () => setStatus('streaming'),
        onIceStateChange: (state) => {
          if (state === 'connected' || state === STATUS.COMPLETED) {
            reconnectAttempts.current = 0;
            clearTimeout(reconnectTimer.current);
          } else if (state === 'disconnected') {
            // Temporaire — attendre 5 s avant de reconnecter
            clearTimeout(reconnectTimer.current);
            reconnectTimer.current = setTimeout(() => doReconnect(), 5000);
          } else if (state === 'failed') {
            doReconnect();
          }
        },
      });
    } catch (e) {
      setStatus('error');
      setErrorCode(e?.response?.data?.code || e?.code || null);
      setError(e.message || 'Erreur de connexion WebRTC');
    }
  }, [camera?.id, camera?.enabled, doReconnect, start]);

  // Garder connect à jour dans la ref
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  // Erreur de décodage de la vidéo (paquet RTP perdu : l'image se fige alors
  // que le peer reste connecté) : relancer la session automatiquement.
  useEffect(() => {
    if (status !== 'streaming') return undefined;
    const video = videoRef.current;
    if (!video) return undefined;
    const handleVideoError = () => {
      if (!video.error) return;
      clearTimeout(reconnectTimer.current);
      setStatus('connecting');
      reconnectTimer.current = setTimeout(() => doReconnect(), 5000);
    };
    video.addEventListener('error', handleVideoError);
    return () => video.removeEventListener('error', handleVideoError);
  }, [status, videoRef, doReconnect]);

  const disconnect = useCallback(() => {
    clearTimeout(reconnectTimer.current);
    reconnectAttempts.current = 0;
    stop();
    setStatus('idle');
    setError(null);
    setErrorCode(null);
  }, [stop]);

  // Cleanup au démontage : le peer et la session sont fermés par `useWhepSession`,
  // ici on arrête seulement les relances.
  useEffect(() => {
    return () => {
      clearTimeout(reconnectTimer.current);
    };
  }, []);

  return { videoRef, status, error, errorCode, connect, disconnect };
}
