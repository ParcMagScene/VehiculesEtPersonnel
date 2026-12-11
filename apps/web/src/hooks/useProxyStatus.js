// Hook — état du proxy vidéo (MediaMTX).
//
// Relit `/api/video/proxy-status` au montage, puis toutes les 30 s, et expose
// `refresh()` pour recharger juste après une erreur de flux.
//
// Les demandes rapprochées sont regroupées : une grille de 16 caméras en
// erreur déclenche 16 `refresh()`, mais une seule requête part. Sans cela,
// chaque appel touchait `/api/video/proxy-status`, qui lance aussi la purge
// des paths orphelins.
import { useCallback, useEffect, useRef, useState } from 'react';

import api from '../utils/api';

const DEFAULT_INTERVAL_MS = 30_000;
// Fenêtre de regroupement : les erreurs d'une même vague arrivent en quelques
// centaines de millisecondes.
const DEFAULT_COALESCE_MS = 300;

export function useProxyStatus({
  intervalMs = DEFAULT_INTERVAL_MS,
  coalesceMs = DEFAULT_COALESCE_MS,
} = {}) {
  const [proxyAvailable, setProxyAvailable] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const timerRef = useRef(null);

  const load = useCallback(async () => {
    if (inFlightRef.current) {
      // Une requête est déjà en vol : on note qu'il en faut une autre à la fin.
      pendingRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      const status = await api.getVideoProxyStatus();
      if (!mountedRef.current) return;
      setProxyAvailable(status?.running === true);
    } catch {
      if (!mountedRef.current) return;
      setProxyAvailable(false);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setCheckedAt(Date.now());
      if (pendingRef.current) {
        pendingRef.current = false;
        load();
      }
    }
  }, []);

  /** Demande un rafraîchissement. Les appels rapprochés donnent une requête. */
  const refresh = useCallback(() => {
    if (inFlightRef.current) {
      pendingRef.current = true;
      return;
    }
    if (timerRef.current) return; // déjà programmé dans la fenêtre
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      load();
    }, coalesceMs);
  }, [coalesceMs, load]);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    const timer = setInterval(refresh, intervalMs);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [intervalMs, refresh]);

  return { proxyAvailable, checkedAt, refresh };
}

export default useProxyStatus;
