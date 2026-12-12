// ═══════════════════════════════════════════════════════════════
// PlateAlertsBanner.jsx — Plaques suivies vues par les caméras
// ═══════════════════════════════════════════════════════════════
// Bandeau visible en haut du module vidéo : une plaque suivie qui repasse
// s'affiche ici, sans lire les journaux. La liste détaillée et le bouton
// « vu » sont dans l'écran des plaques lues.

import './PlateAlertsBanner.css';

import { AlertTriangle, Eye } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';

const POLL_MS = 60_000;

export default function PlateAlertsBanner({ onOpen }) {
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);

  const load = useCallback(() => {
    let alive = true;
    api
      .getPlateAlerts()
      .then((data) => {
        if (!alive) return;
        setAlerts(Array.isArray(data.alerts) ? data.alerts : []);
        setUnread(Number(data.unread) || 0);
      })
      .catch(() => {
        /* écran informatif : une erreur ne bloque rien */
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const cancel = load();
    const timer = setInterval(load, POLL_MS);
    // L'écran des plaques signale un « vu » : le bandeau se met à jour.
    window.addEventListener('emag:plate-alerts', load);
    return () => {
      cancel();
      clearInterval(timer);
      window.removeEventListener('emag:plate-alerts', load);
    };
  }, [load]);

  if (unread === 0) return null;

  const last = alerts[0];
  const title =
    unread === 1 ? `Plaque suivie vue : ${last?.plate || ''}` : `${unread} plaques suivies vues`;
  const places = alerts
    .slice(0, 4)
    .map((alert) => alert.cameraName || `Caméra ${alert.cameraId}`)
    .filter((name, index, list) => list.indexOf(name) === index)
    .join(', ');

  return (
    <div className="video-plate-alert" role="status">
      <span className="video-plate-alert__icon">
        <AlertTriangle size={14} />
      </span>
      <span className="video-plate-alert__text">
        <strong>{title}</strong>
        {places ? <span className="video-plate-alert__detail"> — {places}</span> : null}
        {unread > 1 ? <span className="video-plate-alert__detail"> (voir la liste)</span> : null}
      </span>
      <Button variant="secondary" size="sm" onClick={onOpen} className="video-plate-alert__open">
        <Eye size={14} /> Voir
      </Button>
    </div>
  );
}
