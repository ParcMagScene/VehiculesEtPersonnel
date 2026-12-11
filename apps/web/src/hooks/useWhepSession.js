// Hook — négociation WHEP commune au direct et à la relecture.
//
// Un seul RTCPeerConnection et une seule session à la fois : toute ouverture
// ferme la précédente, et toute erreur ferme le peer ainsi que la session
// côté serveur. Sans cela, les sessions restaient `active` en base.
import { useCallback, useEffect, useRef } from 'react';

import { TIMING } from '../constants';
import api from '../utils/api';

const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

function waitForIceGathering(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const check = () => {
      if (pc.iceGatheringState === 'complete') {
        pc.removeEventListener('icegatheringstatechange', check);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', check);
    setTimeout(resolve, TIMING.STATUS_CLEAR);
  });
}

export function useWhepSession() {
  const videoRef = useRef(null);
  const pcRef = useRef(null);
  const sessionTokenRef = useRef(null);

  const closeSession = useCallback(() => {
    const token = sessionTokenRef.current;
    sessionTokenRef.current = null;
    if (token) api.closeVideoSession(token).catch(() => {});
  }, []);

  const stop = useCallback(() => {
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        /* peer déjà fermé */
      }
      pcRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    closeSession();
  }, [closeSession]);

  /**
   * Ouvre une session WHEP.
   * @param {object} options
   * @param {(sdp: string) => Promise<{answerSdp: string, sessionToken?: string}>} options.negotiate
   * @param {() => void} [options.onStreaming] appelé quand la piste vidéo arrive
   * @param {(state: string) => void} [options.onIceStateChange]
   */
  const start = useCallback(
    async ({ negotiate, onStreaming, onIceStateChange }) => {
      // Une seule négociation à la fois : la précédente est fermée d'abord.
      stop();

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcRef.current = pc;

      try {
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });

        pc.ontrack = (event) => {
          if (videoRef.current && event.streams?.[0]) {
            videoRef.current.srcObject = event.streams[0];
            onStreaming?.();
          }
        };

        if (onIceStateChange) {
          pc.oniceconnectionstatechange = () => onIceStateChange(pc.iceConnectionState);
        }

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGathering(pc);

        const result = await negotiate(pc.localDescription.sdp);
        if (!result?.answerSdp) throw new Error('Flux indisponible');
        sessionTokenRef.current = result.sessionToken || null;

        await pc.setRemoteDescription({ type: 'answer', sdp: result.answerSdp });
        return result;
      } catch (error) {
        // Fermeture dans tous les cas d'erreur : peer, vidéo et session serveur.
        if (pcRef.current === pc) {
          try {
            pc.close();
          } catch {
            /* peer déjà fermé */
          }
          pcRef.current = null;
        }
        if (videoRef.current) videoRef.current.srcObject = null;
        closeSession();
        throw error;
      }
    },
    [closeSession, stop],
  );

  // Départ du composant : rien ne doit rester ouvert.
  useEffect(() => () => stop(), [stop]);

  return { videoRef, start, stop };
}

export default useWhepSession;
