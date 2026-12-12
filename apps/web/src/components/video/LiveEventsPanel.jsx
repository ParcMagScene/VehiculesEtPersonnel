// ═══════════════════════════════════════════════════════════════
// LiveEventsPanel.jsx — Personnes détectées sur le direct
// ═══════════════════════════════════════════════════════════════
// Liste les événements écrits par la surveillance du direct : une carte par
// personne, avec l'image fixe 1080p et l'extrait vidéo. Les fichiers sont
// servis par l'API, qui vérifie le jeton et le rôle.

import './LiveEventsPanel.css';

import { Calendar, Play, ScanEye, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button, DateField, Spinner } from '@/design-system';

import api from '../../utils/api';
import LiveWatchSettings from './LiveWatchSettings';

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Heure seule d'un événement, en heure locale du poste. */
export function formatEventTime(isoValue) {
  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) return String(isoValue);
  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const LiveEventsPanel = () => {
  const [date, setDate] = useState(todayIso);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setActiveId(null);
    api
      .getLiveEvents({ date })
      .then((list) => {
        if (alive) setEvents(list);
      })
      .catch((loadError) => {
        if (!alive) return;
        setEvents([]);
        setError(loadError?.message || 'Chargement des détections impossible');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [date]);

  return (
    <div className="live-events">
      <div className="live-events__bar">
        <div className="live-events__field">
          <label>
            <Calendar size={14} /> Date
          </label>
          <DateField
            value={date}
            max={todayIso()}
            onChange={(value) => setDate(value)}
            ariaLabel="Date des détections"
          />
        </div>
        <div className="live-events__actions">
          <div className="live-events__count" role="status">
            {loading ? (
              <Spinner size={16} />
            ) : (
              `${events.length} personne${events.length > 1 ? 's' : ''} détectée${events.length > 1 ? 's' : ''}`
            )}
          </div>
          <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
            <SlidersHorizontal size={14} /> Caméras surveillées
          </Button>
        </div>
      </div>

      {error && <p className="live-events__error">{error}</p>}

      {!loading && !error && events.length === 0 && (
        <div className="live-events__empty">
          <ScanEye size={40} />
          <p>Aucune personne détectée sur cette date.</p>
          <p className="live-events__hint">
            La surveillance du direct doit être active sur le serveur.
          </p>
        </div>
      )}

      {events.length > 0 && (
        <ul className="live-events__list">
          {events.map((event) => (
            <li key={event.id} className="live-events__card">
              {/* Bouton-image : le Button du design-system impose sa hauteur,
                  qui écrase la vignette. */}
              {/* eslint-disable-next-line react/forbid-elements */}
              <button
                type="button"
                className="live-events__still"
                onClick={() => setActiveId(activeId === event.id ? null : event.id)}
                aria-label={`Voir l'extrait de ${formatEventTime(event.detectedAt)}`}
              >
                {event.still ? (
                  <img src={api.getLiveEventStillUrl(event.id)} alt="" loading="lazy" />
                ) : (
                  <ScanEye size={28} />
                )}
                <span className="live-events__play">
                  <Play size={14} />
                </span>
              </button>
              <div className="live-events__meta">
                <strong>{event.cameraName || `Caméra ${event.cameraId}`}</strong>
                <span>{formatEventTime(event.detectedAt)}</span>
                {typeof event.score === 'number' && <span>{Math.round(event.score * 100)} %</span>}
              </div>
              {activeId === event.id &&
                (event.clip ? (
                  <video
                    className="live-events__player"
                    src={api.getLiveEventClipUrl(event.id)}
                    controls
                    autoPlay
                    playsInline
                  />
                ) : (
                  <p className="live-events__error">Extrait absent pour cet événement.</p>
                ))}
            </li>
          ))}
        </ul>
      )}

      <LiveWatchSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
};

export default LiveEventsPanel;
