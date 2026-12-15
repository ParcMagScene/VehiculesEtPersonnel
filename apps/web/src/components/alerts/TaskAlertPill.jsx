// ═══════════════════════════════════════════════════════════════
// TaskAlertPill — Pastille compacte des alertes d'échéance de tâches.
//
// Remplace l'ancien bandeau plein écran : la pastille s'affiche dans la
// toolbar (à côté des autres pastilles de notification) et n'ouvre la liste
// des alertes qu'au clic. Poll /api/display/alerts/pending toutes les 10 s,
// joue le son et vibre au déclenchement, permet d'acquitter chaque alerte.
// ═══════════════════════════════════════════════════════════════

import './TaskAlertPill.css';

import { Bell, X } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import api from '../../utils/api';
import { getModalRoot } from '../../utils/modalManager';
import { vibrate } from '../../utils/notificationSound';
import { refreshBus } from '../../utils/refresh-bus';
import { startVisibilityInterval } from '../../utils/visibilityInterval';

const POLL_INTERVAL_MS = 10000;

function TaskAlertPill({ variant = 'header' }) {
  const [alerts, setAlerts] = useState([]);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 8 });
  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const seenIdsRef = useRef(new Set());
  const audioUnlockedRef = useRef(false);
  const audioElRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await api.getDisplayPendingAlerts();
      const next = Array.isArray(data?.activeAlerts) ? data.activeAlerts : [];

      // Détection des nouvelles alertes -> son + vibration
      const newAlerts = next.filter((a) => !seenIdsRef.current.has(a.taskId));
      if (newAlerts.length > 0) {
        // Avant le premier geste, le navigateur refuse la vibration : le
        // helper l'ignore alors, au lieu d'ecrire un avertissement console.
        vibrate('alert');

        if (audioUnlockedRef.current && newAlerts[0].soundPath) {
          try {
            if (!audioElRef.current) audioElRef.current = new Audio();
            audioElRef.current.src = newAlerts[0].soundPath;
            audioElRef.current.currentTime = 0;
            audioElRef.current.play().catch(() => {
              /* autoplay bloqué */
            });
          } catch {
            /* ignore */
          }
        }

        newAlerts.forEach((a) => seenIdsRef.current.add(a.taskId));
      }

      // Nettoie les IDs disparus (évite fuite mémoire si beaucoup de tâches)
      const currentIds = new Set(next.map((a) => a.taskId));
      for (const id of Array.from(seenIdsRef.current)) {
        if (!currentIds.has(id)) seenIdsRef.current.delete(id);
      }

      setAlerts(next);
      if (next.length === 0) setOpen(false);
    } catch {
      // Silencieux : erreur réseau ponctuelle, retry au prochain tick.
    }
  }, []);

  // Poll toutes les 10 s, sans interroger l'API onglet masqué, et rattrapage
  // immédiat au retour sur l'onglet.
  useEffect(() => {
    load();
    return startVisibilityInterval(load, POLL_INTERVAL_MS);
  }, [load]);

  // Refresh quand une autre partie de l'app publie 'display' ou 'planning'
  useEffect(() => {
    const unsub1 = refreshBus.subscribe('display', load);
    const unsub2 = refreshBus.subscribe('planning', load);
    return () => {
      unsub1?.();
      unsub2?.();
    };
  }, [load]);

  // Débloque l'audio à la première interaction utilisateur (autoplay policy)
  useEffect(() => {
    const unlock = () => {
      audioUnlockedRef.current = true;
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('click', unlock, { once: true });
    window.addEventListener('touchstart', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Position du panneau (fixed, dérivée du rect de la pastille : le header est
  // sticky et rogne ses enfants, d'où le portail sur #emag-modal-root).
  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    // Largeur alignée sur le CSS (.task-alert-popup) : 380 px, plafonnée au
    // viewport. On ancre le panneau au bord droit de la pastille puis on le
    // ramène dans l'écran (sinon il déborde à gauche sur petit écran).
    const width = Math.min(380, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    setPos({ top: rect.bottom + 8, left });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const onScroll = () => updatePosition();
    const onResize = () => updatePosition();
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onMouseDown = (e) => {
      if (popupRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, updatePosition]);

  const handleAck = useCallback(
    async (taskId) => {
      // Retire l'alerte côté UI immédiatement (le poll suivant confirmera).
      setAlerts((prev) => prev.filter((a) => a.taskId !== taskId));
      try {
        await api.ackDisplayAlert(taskId);
        refreshBus.publish('display');
      } catch {
        load();
      }
    },
    [load],
  );

  if (!alerts || alerts.length === 0) return null;

  const count = alerts.length;
  const label = count === 1 ? '1 tâche en alerte' : `${count} tâches en alerte`;

  const trigger =
    variant === 'mobile' ? (
      // eslint-disable-next-line react/forbid-elements -- Pastille mobile avec badge superposé, gabarit propre au header
      <button
        type="button"
        ref={triggerRef}
        className="mh-btn task-alert-mobile-btn"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={label}
      >
        <Bell size={20} />
        <span className="mh-badge">{count > 9 ? '9+' : count}</span>
      </button>
    ) : (
      // eslint-disable-next-line react/forbid-elements -- Pastille de notification du header, forme et couleurs propres
      <button
        type="button"
        ref={triggerRef}
        className="notification-badge unified has-task-alert"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={label}
        aria-label={`${label} — voir la liste`}
      >
        <Bell size={16} strokeWidth={2.5} />
        <span className="notification-count">{count}</span>
      </button>
    );

  return (
    <>
      {trigger}

      {open &&
        createPortal(
          <div
            className="task-alert-popup"
            ref={popupRef}
            role="dialog"
            aria-label="Alertes d'échéance des tâches"
            style={{ top: pos.top, left: pos.left }}
          >
            <div className="task-alert-popup-header">
              <Bell size={15} />
              <strong>{label}</strong>
              {/* eslint-disable-next-line react/forbid-elements -- Bouton fermer rond 24 px de l'en-tête du panneau */}
              <button
                type="button"
                className="task-alert-popup-close"
                onClick={() => setOpen(false)}
                aria-label="Fermer"
              >
                <X size={15} />
              </button>
            </div>
            <ul className="task-alert-popup-list">
              {alerts.map((a) => (
                <li key={a.taskId} className="task-alert-popup-item">
                  <div className="task-alert-popup-meta">
                    <span className="task-alert-popup-time">{a.time || '—'}</span>
                    <span className="task-alert-popup-section">{a.sectionLabel}</span>
                  </div>
                  <span className="task-alert-popup-title">{a.title || 'Sans titre'}</span>
                  {/* eslint-disable-next-line react/forbid-elements -- Bouton compact 0,72 rem de la liste, taille hors gabarits DS */}
                  <button
                    type="button"
                    className="task-alert-popup-ack"
                    onClick={() => handleAck(a.taskId)}
                  >
                    Acquitter
                  </button>
                </li>
              ))}
            </ul>
          </div>,
          getModalRoot(),
        )}
    </>
  );
}

export default memo(TaskAlertPill);
