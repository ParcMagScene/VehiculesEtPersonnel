import { Calendar, ChevronRight, Clock, MapPin } from 'lucide-react';

import { SectionHeader } from '@/design-system';

import { fmtDate, triggerOnEnterSpace } from './affaireDetailUtils';

const formatEventDate = (date, dateTime) => {
  if (date) return fmtDate(date);
  if (dateTime) return fmtDate(dateTime.split('T')[0]);
  return null;
};

export default function AffaireGoogleEventsSection({
  googleEventIds = [],
  googleEvents = [],
  isLoading = false,
  onSelectEvent,
}) {
  if (!googleEventIds?.length) return null;

  return (
    <section className="detail-section">
      <SectionHeader
        className="detail-section-title"
        icon={<Calendar size={15} />}
        title="Événements Google"
        count={googleEvents.length || googleEventIds.length}
      />
      {isLoading ? (
        <p className="detail-empty">Chargement des événements...</p>
      ) : googleEvents.length === 0 ? (
        <p className="detail-empty">Aucun événement chargé (vérifiez la connexion Google)</p>
      ) : (
        <div className="detail-list">
          {googleEvents.map((ev) => {
            const startDate = formatEventDate(ev.start?.date, ev.start?.dateTime);
            const endDate = formatEventDate(ev.end?.date, ev.end?.dateTime);
            const selectEvent = () => onSelectEvent?.(ev);

            return (
              <div
                role="button"
                tabIndex={0}
                key={ev.id}
                className="detail-list-item event-item clickable"
                onClick={selectEvent}
                onKeyDown={(e) => triggerOnEnterSpace(e, selectEvent)}
                title="Cliquer pour voir les détails de l'événement"
              >
                <div className="event-summary">
                  <Calendar size={13} />
                  <strong>{ev.summary || 'Événement'}</strong>
                </div>
                <div className="event-dates">
                  <Clock size={12} />
                  {startDate || '—'}
                  {endDate && <> → {endDate}</>}
                </div>
                {ev.location && (
                  <div className="event-location">
                    <MapPin size={12} /> {ev.location}
                  </div>
                )}
                {ev.description && (
                  <div className="event-description">
                    {ev.description.slice(0, 100)}
                    {ev.description.length > 100 ? '…' : ''}
                  </div>
                )}
                <ChevronRight size={14} className="resa-chevron" />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
