import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { MapPin } from 'lucide-react';

import { EVENT_COLORS } from './PersonnelAgenda';

const getEventMinutes = (event) => {
  if (!event.time) return event.period === 'PM' ? Number.MAX_SAFE_INTEGER : 0;
  const [hours, minutes] = event.time.split(':').map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes)
    ? hours * 60 + minutes
    : Number.MAX_SAFE_INTEGER;
};

const PersonnelAgendaDayView = ({ day, events }) => {
  const sortedEvents = [...events].sort((a, b) => getEventMinutes(a) - getEventMinutes(b));
  return (
    <div className="agenda-day">
      {sortedEvents.length === 0 ? (
        <div className="agenda-day-free agenda-day-empty">Aucune activité planifiée</div>
      ) : (
        <div className="agenda-day-events">
          {sortedEvents.map((event) => (
            <div
              key={event.id}
              className={[
                'agenda-event agenda-day-event',
                EVENT_COLORS[event.type]?.bg ? 'u-dyn-background' : '',
                EVENT_COLORS[event.type]?.text ? 'u-dyn-color' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                '--u-background': EVENT_COLORS[event.type]?.bg,
                borderLeftColor: EVENT_COLORS[event.type]?.border,
                '--u-color': EVENT_COLORS[event.type]?.text,
              }}
              title={`${event.title}${event.subtitle ? ` — ${event.subtitle}` : ''}`}
            >
              <div className="agenda-day-event-time">{event.time || event.period || 'Journée'}</div>
              <div className="agenda-event-text">
                <div className="agenda-event-title">{event.title}</div>
                {event.subtitle && <div className="agenda-event-subtitle">{event.subtitle}</div>}
                {event.location && (
                  <div className="agenda-event-location">
                    <MapPin size={10} /> {event.location}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <span className="sr-only">{format(day, 'EEEE d MMMM yyyy', { locale: fr })}</span>
    </div>
  );
};

export default PersonnelAgendaDayView;
