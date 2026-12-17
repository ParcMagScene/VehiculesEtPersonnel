import { useEffect, useState } from 'react';

import api from '../utils/api';

/**
 * Charge la liste des lieux enregistrés.
 * @param {{ enabled?: boolean }} [options]
 */
export default function useLocations({ enabled = true } = {}) {
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    const load = async () => {
      try {
        const data = await api.getLocations?.();
        if (!active) return;
        setLocations(Array.isArray(data) ? data : []);
        setError('');
      } catch (err) {
        if (active) setError(err?.message || 'Impossible de charger les lieux.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [enabled]);

  return { locations, loading, error };
}
