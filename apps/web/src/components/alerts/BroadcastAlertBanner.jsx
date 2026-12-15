import './BroadcastAlertBanner.css';

import { Megaphone, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/design-system';

import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import startVisibilityInterval from '../../utils/visibilityInterval';

function normalizeAlerts(data) {
  const list = Array.isArray(data) ? data : data?.alerts || data?.activeAlerts || [];
  return list
    .map((alert) => ({
      id: alert.id,
      message: alert.message,
      expiresAt: alert.expiresAt || alert.expires_at || null,
    }))
    .filter((alert) => alert.id != null && alert.message);
}

function formatExpiry(expiresAt) {
  if (!expiresAt) return '';
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '';
  return `Jusqu'à ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Bandeau global des messages d'alerte diffusés par un administrateur.
 * Affiché sur desktop (sous le header) et sur mobile (sous le header mobile).
 */
function BroadcastAlertBanner() {
  const [alerts, setAlerts] = useState([]);
  const [dismissed, setDismissed] = useState(() => new Set());

  const loadAlerts = useCallback(async () => {
    try {
      const data = await api.getActiveBroadcastAlerts();
      const normalized = normalizeAlerts(data);
      const now = Date.now();
      setAlerts(
        normalized.filter((alert) => !alert.expiresAt || new Date(alert.expiresAt).getTime() > now),
      );
    } catch {
      // Polling silencieux : ne pas perturber l'interface en cas d'erreur réseau
    }
  }, []);

  useEffect(() => {
    loadAlerts();
    const stopPolling = startVisibilityInterval(loadAlerts, 15000, { refreshOnFocus: true });
    const unsubscribe = refreshBus.subscribe('broadcast-alerts', loadAlerts);
    return () => {
      stopPolling();
      unsubscribe();
    };
  }, [loadAlerts]);

  const visibleAlerts = alerts.filter((alert) => !dismissed.has(alert.id));
  if (visibleAlerts.length === 0) return null;

  return (
    <div className="broadcast-alert-stack" role="region" aria-label="Alertes diffusées">
      {visibleAlerts.map((alert) => (
        <div key={alert.id} className="broadcast-alert-banner" role="alert">
          <Megaphone size={18} className="broadcast-alert-icon" aria-hidden="true" />
          <div className="broadcast-alert-content">
            <p className="broadcast-alert-message">{alert.message}</p>
            {alert.expiresAt && (
              <span className="broadcast-alert-expiry">{formatExpiry(alert.expiresAt)}</span>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="broadcast-alert-close"
            aria-label="Masquer cette alerte"
            onClick={() => setDismissed((prev) => new Set(prev).add(alert.id))}
          >
            <X size={16} />
          </Button>
        </div>
      ))}
    </div>
  );
}

export default BroadcastAlertBanner;
