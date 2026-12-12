// ═══════════════════════════════════════════════════════════════
// PlateAlertsBanner.jsx — Plaques suivies vues par les caméras
// ═══════════════════════════════════════════════════════════════
// Bandeau visible en haut du module vidéo : une plaque suivie qui repasse,
// ou une plaque inconnue hors des horaires de bureau, s'affiche ici. La liste
// détaillée et le bouton « vu » sont dans l'écran des plaques lues.

import './PlateAlertsBanner.css';

import { AlertTriangle, Eye } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';

const POLL_MS = 60_000;

export default function PlateAlertsBanner({ onOpen }) {
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);
  const [blocked, setBlocked] = useState(0);

  const load = useCallback(() => {
    let alive = true;
    api
      .getPlateAlerts()
      .then((data) => {
        if (!alive) return;
        setAlerts(Array.isArray(data.alerts) ? data.alerts : []);
        setUnread(Number(data.unread) || 0);
        setBlocked(Number(data.blocked) || 0);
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

  // Rien à montrer : aucune alerte et aucun blocage.
  if (unread === 0 && blocked === 0) return null;

  // Le plafond a arrêté des alertes : le bandeau le dit, même sans alerte.
  if (unread === 0 && blocked > 0) {
    return (
      <div className="video-plate-alert" role="status">
        <span className="video-plate-alert__icon">
          <AlertTriangle size={14} />
        </span>
        <span className="video-plate-alert__text">
          <strong>Plafond d&apos;alertes atteint</strong>
          <span className="video-plate-alert__detail">
            {' '}
            — {blocked} plaque{blocked > 1 ? 's' : ''} inconnue{blocked > 1 ? 's' : ''} non signalée
            {blocked > 1 ? 's' : ''} cette heure
          </span>
        </span>
        <Button variant="secondary" size="sm" onClick={onOpen} className="video-plate-alert__open">
          <Eye size={14} /> Voir
        </Button>
      </div>
    );
  }

  const last = alerts[0];
  const unknown = alerts.filter((alert) => alert.kind === 'unknown').length;
  let title;
  if (unread === 1) {
    title =
      last?.kind === 'unknown'
        ? `Plaque inconnue vue : ${last?.plate || ''}`
        : `Plaque suivie vue : ${last?.plate || ''}`;
  } else if (unknown === 0) {
    title = `${unread} plaques suivies vues`;
  } else if (unknown === unread) {
    title = `${unread} plaques inconnues vues`;
  } else {
    title = `${unread} alertes de plaques`;
  }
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
        {unread === 1 && last?.kind === 'unknown' ? (
          <span className="video-plate-alert__detail"> — absente du parc</span>
        ) : null}
        {places ? <span className="video-plate-alert__detail"> — {places}</span> : null}
        {unread > 1 ? <span className="video-plate-alert__detail"> (voir la liste)</span> : null}
        {blocked > 0 ? (
          <span className="video-plate-alert__detail">
            {' '}
            — plafond atteint : {blocked} plaque{blocked > 1 ? 's' : ''} non signalée
            {blocked > 1 ? 's' : ''}
          </span>
        ) : null}
      </span>
      <Button variant="secondary" size="sm" onClick={onOpen} className="video-plate-alert__open">
        <Eye size={14} /> Voir
      </Button>
    </div>
  );
}
