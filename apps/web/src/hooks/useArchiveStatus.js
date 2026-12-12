// Hook — état de l'archive vidéo du serveur.
//
// Relit `/api/video/archive/status` au montage, puis toutes les 60 s, et expose
// `refresh()`. La route est réservée aux admins : l'appelant décide de monter le
// composant ou non.
import { useCallback, useEffect, useRef, useState } from 'react';

import api from '../utils/api';

const DEFAULT_INTERVAL_MS = 60_000;

export function useArchiveStatus({ intervalMs = DEFAULT_INTERVAL_MS } = {}) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const load = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const data = await api.getArchiveStatus();
      if (!mountedRef.current) return;
      setStatus(data || null);
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err?.message || 'Lecture impossible.');
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    load();
    const timer = setInterval(load, intervalMs);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
    };
  }, [intervalMs, load]);

  return { status, error, loading, refresh: load };
}

export default useArchiveStatus;
