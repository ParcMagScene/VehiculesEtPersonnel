import './MobilePlanning.css';

import {
  addDays,
  format,
  isSameDay,
  isSameWeek,
  parseISO,
  startOfDay,
  startOfWeek,
} from 'date-fns';
import { fr } from 'date-fns/locale';
import { Calendar, Check, CheckCircle, ChevronLeft, ChevronRight, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button, SegmentedControl } from '@/design-system';

import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import usePullToRefresh from '../../hooks/usePullToRefresh';
import {
  filterAvailableVehicles,
  isHiddenMaintenance,
  maintenanceRange,
  overlaps,
  reservationRange,
  toDayNumber,
} from './mobilePlanningFilter';
import PullToRefreshIndicator from './PullToRefreshIndicator';

const DAY_WIDTH = 80;

const formatShortDate = (value) => {
  const day = toDayNumber(value);
  if (day == null) return '';
  const date = parseISO(new Date(day * 86400000).toISOString().slice(0, 10));
  return format(date, 'dd/MM', { locale: fr });
};

const formatEventDates = (item) => {
  const start = item.startDate || item.date;
  const end = item.endDate || start;
  const startLabel = formatShortDate(start);
  const endLabel = formatShortDate(end);
  if (!startLabel) return '';
  if (!endLabel || endLabel === startLabel) return startLabel;
  return `${startLabel} — ${endLabel}`;
};

function MobilePlanning({
  vehicles = [],
  reservations = [],
  maintenances = [],
  onRefresh,
  onOpenAvailability,
}) {
  const [viewMode, setViewMode] = useState('day');
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()));
  const [availableOnly, setAvailableOnly] = useState(false);

  const { containerProps: ptrProps, indicatorNode: ptrIndicator } = usePullToRefresh(onRefresh, {
    disabled: !onRefresh,
  });

  const ownVehicles = useMemo(() => vehicles.filter((v) => v.type !== 'location'), [vehicles]);

  const days = useMemo(() => {
    if (viewMode === 'day') return [selectedDate];
    const start = startOfWeek(selectedDate, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [viewMode, selectedDate]);

  const rangeStartDay = toDayNumber(days[0]);
  const rangeEndDay = toDayNumber(days[days.length - 1]);
  const rangeStart = rangeStartDay * 1440;
  const rangeEnd = (rangeEndDay + 1) * 1440;
  const isCurrentPeriod =
    viewMode === 'day'
      ? isSameDay(selectedDate, new Date())
      : isSameWeek(selectedDate, new Date(), { weekStartsOn: 1 });

  const displayedVehicles = useMemo(() => {
    if (!availableOnly) return ownVehicles;

    return filterAvailableVehicles({
      vehicles: ownVehicles,
      reservations,
      maintenances,
      rangeStart,
      rangeEnd,
    });
  }, [availableOnly, ownVehicles, reservations, maintenances, rangeStart, rangeEnd]);

  const getStatusColor = (status) => {
    switch (String(status || '').toLowerCase()) {
      case 'reported':
        return STATUS_COLORS.danger;
      case 'scheduled':
        return STATUS_COLORS.warning;
      case 'in_progress':
        return STATUS_COLORS.info;
      case 'pending':
        return ACCENT_COLORS.violet;
      case 'completed':
        return STATUS_COLORS.success;
      case 'rescheduled':
        return ACCENT_COLORS.orange;
      default:
        return 'var(--theme-text-gray)';
    }
  };

  const getVehicleEventsForDay = (vehicleId, day) => {
    const dayStart = toDayNumber(day) * 1440;
    const dayEnd = dayStart + 1440;
    const items = [];

    reservations.forEach((reservation) => {
      if (String(reservation.vehicleId) !== String(vehicleId)) return;
      if (overlaps(reservationRange(reservation), dayStart, dayEnd)) {
        items.push({ ...reservation, type: 'reservation' });
      }
    });

    maintenances.forEach((maintenance) => {
      if (String(maintenance.vehicleId) !== String(vehicleId)) return;
      if (isHiddenMaintenance(maintenance)) return;
      if (overlaps(maintenanceRange(maintenance), dayStart, dayEnd)) {
        items.push({ ...maintenance, type: 'maintenance' });
      }
    });

    return items;
  };

  const calculateWeekRows = (vehicleId) => {
    const elements = [];

    reservations.forEach((reservation) => {
      if (String(reservation.vehicleId) !== String(vehicleId)) return;
      const range = reservationRange(reservation);
      if (!overlaps(range, rangeStart, rangeEnd)) return;
      const startDay = Math.max(Math.floor(range[0] / 1440), rangeStartDay);
      const endDay = Math.min(Math.floor((range[1] - 1) / 1440), rangeEndDay);
      elements.push({
        ...reservation,
        type: 'reservation',
        dayIndex: startDay - rangeStartDay,
        duration: endDay - startDay + 1,
      });
    });

    maintenances.forEach((maintenance) => {
      if (String(maintenance.vehicleId) !== String(vehicleId)) return;
      if (isHiddenMaintenance(maintenance)) return;
      const range = maintenanceRange(maintenance);
      if (!overlaps(range, rangeStart, rangeEnd)) return;
      const startDay = Math.max(Math.floor(range[0] / 1440), rangeStartDay);
      const endDay = Math.min(Math.floor((range[1] - 1) / 1440), rangeEndDay);
      elements.push({
        ...maintenance,
        type: 'maintenance',
        dayIndex: startDay - rangeStartDay,
        duration: endDay - startDay + 1,
      });
    });

    elements.sort((a, b) => a.dayIndex - b.dayIndex || a.duration - b.duration);

    const rows = [];
    elements.forEach((element) => {
      let assignedRow = -1;
      for (let index = 0; index < rows.length; index += 1) {
        const hasOverlap = rows[index].some(
          (other) =>
            element.dayIndex < other.dayIndex + other.duration &&
            other.dayIndex < element.dayIndex + element.duration,
        );
        if (!hasOverlap) {
          assignedRow = index;
          break;
        }
      }
      if (assignedRow === -1) {
        assignedRow = rows.length;
        rows.push([]);
      }
      element.row = assignedRow + 1;
      rows[assignedRow].push(element);
    });

    return elements;
  };

  const navigate = (direction) => {
    setSelectedDate((previous) =>
      addDays(previous, viewMode === 'day' ? direction : direction * 7),
    );
  };

  const goToToday = () => setSelectedDate(startOfDay(new Date()));

  const periodLabel =
    viewMode === 'day'
      ? format(selectedDate, 'EEEE d MMMM', { locale: fr })
      : `${format(days[0], 'd MMM', { locale: fr })} — ${format(days[days.length - 1], 'd MMM', { locale: fr })}`;

  return (
    <div className="mobile-planning" {...ptrProps}>
      <PullToRefreshIndicator indicator={ptrIndicator} />

      <div className="mobile-planning-toolbar">
        <SegmentedControl
          label="Vue du planning"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'day', label: 'Jour' },
            { value: 'week', label: 'Semaine' },
          ]}
        />
        <button
          type="button"
          className={`mplan-available-filter${availableOnly ? ' is-active' : ''}`}
          aria-pressed={availableOnly}
          onClick={() => setAvailableOnly((value) => !value)}
        >
          <Check size={15} aria-hidden="true" />
          Disponible
        </button>
        {onOpenAvailability && (
          <button type="button" className="mplan-availability-link" onClick={onOpenAvailability}>
            <CheckCircle size={15} aria-hidden="true" />
            Disponibilité
          </button>
        )}
      </div>

      <div className="mobile-planning-date-nav">
        <Button
          variant="ghost"
          className="mobile-planning-nav-btn"
          onClick={() => navigate(-1)}
          aria-label={viewMode === 'day' ? 'Jour précédent' : 'Semaine précédente'}
        >
          <ChevronLeft size={20} />
        </Button>
        <Button
          variant="ghost"
          className={`mobile-planning-date-label${isCurrentPeriod ? ' today' : ''}`}
          onClick={goToToday}
        >
          {periodLabel}
        </Button>
        <Button
          variant="ghost"
          className="mobile-planning-nav-btn"
          onClick={() => navigate(1)}
          aria-label={viewMode === 'day' ? 'Jour suivant' : 'Semaine suivante'}
        >
          <ChevronRight size={20} />
        </Button>
      </div>

      {!isCurrentPeriod && (
        <Button variant="ghost" className="mobile-planning-today-btn" onClick={goToToday}>
          Aujourd'hui
        </Button>
      )}

      {displayedVehicles.length === 0 ? (
        <div className="mplan-empty">
          <Calendar size={36} />
          <p>{availableOnly ? 'Aucun véhicule disponible sur cette période' : 'Aucun véhicule'}</p>
        </div>
      ) : viewMode === 'day' ? (
        <div className="mplan-day-list">
          {displayedVehicles.map((vehicle) => {
            const events = getVehicleEventsForDay(vehicle.id, selectedDate);
            return (
              <div key={vehicle.id} className="mplan-day-card">
                <div className="mplan-day-card-header">
                  <div className="mplan-day-vehicle">
                    <span className="mplan-day-vehicle-name">{vehicle.name}</span>
                    <span className="mplan-day-vehicle-reg">
                      {vehicle.registration || vehicle.immatriculation}
                    </span>
                  </div>
                  {events.length === 0 && <span className="mplan-day-free">Disponible</span>}
                </div>

                {events.length > 0 && (
                  <div className="mplan-day-events">
                    {events.map((event) => (
                      <div
                        key={`${event.type}-${event.id}`}
                        className={`mplan-event mplan-event--${event.type}`}
                        style={{
                          borderLeftColor:
                            event.type === 'reservation'
                              ? vehicle.displayColor || vehicle.color || STATUS_COLORS.info
                              : getStatusColor(event.status),
                        }}
                      >
                        <span className="mplan-event-icon">
                          {event.type === 'reservation' ? (
                            <Calendar size={15} />
                          ) : (
                            <Wrench size={15} />
                          )}
                        </span>
                        <div className="mplan-event-content">
                          <div className="mplan-event-title">
                            {event.type === 'reservation'
                              ? event.clientName || event.driverName || 'Réservation'
                              : event.description || 'Intervention'}
                          </div>
                          <div className="mplan-event-meta">{formatEventDates(event)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mobile-planning-container">
          <div className="mobile-planning-scroll-wrapper">
            <div className="mobile-planning-scroll-content">
              <div className="mobile-days-header">
                {days.map((day) => {
                  const today = isSameDay(day, new Date());
                  return (
                    <div
                      key={day.toString()}
                      className={`mobile-day-column${today ? ' today' : ''}`}
                    >
                      <div className="mobile-day-name">{format(day, 'EEE', { locale: fr })}</div>
                      <div className="mobile-day-date">{format(day, 'd', { locale: fr })}</div>
                    </div>
                  );
                })}
              </div>

              <div className="mobile-planning-vehicles">
                {displayedVehicles.map((vehicle) => {
                  const vehicleElements = calculateWeekRows(vehicle.id);
                  const reservationsWithRows = vehicleElements.filter(
                    (element) => element.type === 'reservation',
                  );
                  const maintenancesWithRows = vehicleElements.filter(
                    (element) => element.type === 'maintenance',
                  );
                  const gridTemplateColumns = days.map(() => `${DAY_WIDTH}px`).join(' ');

                  return (
                    <div key={vehicle.id} className="mobile-vehicle-row">
                      <div className="mobile-vehicle-label-wrapper">
                        <div className="mobile-vehicle-label">
                          <div className="mobile-vehicle-name">{vehicle.name}</div>
                          <div className="mobile-vehicle-registration">
                            {vehicle.registration || vehicle.immatriculation}
                          </div>
                        </div>
                      </div>

                      <div className="mobile-days-grid" style={{ gridTemplateColumns }}>
                        {days.map((day, index) => (
                          <div
                            key={day.toString()}
                            className="mobile-day-cell"
                            style={{ gridColumn: index + 1 }}
                          />
                        ))}

                        {reservationsWithRows.map((reservation) => (
                          <div
                            key={reservation.id}
                            className="mobile-reservation"
                            style={{
                              gridColumn: `${reservation.dayIndex + 1} / span ${reservation.duration}`,
                              gridRow: reservation.row,
                              backgroundColor:
                                vehicle.displayColor || vehicle.color || STATUS_COLORS.info,
                            }}
                          >
                            <div className="mobile-reservation-content-wrapper">
                              <div className="mobile-reservation-inner">
                                <div className="mobile-item-icon">
                                  <Calendar size={12} />
                                </div>
                                <div className="mobile-item-content">
                                  <div className="mobile-item-title">
                                    {reservation.clientName ||
                                      reservation.driverName ||
                                      'Réservation'}
                                  </div>
                                  <div className="mobile-item-subtitle">
                                    {formatShortDate(reservation.startDate || reservation.date)}
                                    {reservation.endDate &&
                                      reservation.endDate !== reservation.startDate &&
                                      ` - ${formatShortDate(reservation.endDate)}`}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}

                        {maintenancesWithRows.map((maintenance) => (
                          <div
                            key={maintenance.id}
                            className={`mobile-maintenance mobile-maintenance-${maintenance.status}`}
                            style={{
                              borderLeftColor: getStatusColor(maintenance.status),
                              gridColumn: `${maintenance.dayIndex + 1} / span ${maintenance.duration}`,
                              gridRow: maintenance.row,
                            }}
                          >
                            <div className="mobile-maintenance-content-wrapper">
                              <div className="mobile-maintenance-inner">
                                <div className="mobile-item-icon">
                                  <Wrench size={12} />
                                </div>
                                <div className="mobile-item-content">
                                  <div className="mobile-item-title">
                                    {maintenance.description?.substring(0, 20) || 'Maintenance'}
                                  </div>
                                  <div className="mobile-item-subtitle">
                                    {formatShortDate(maintenance.startDate)}
                                    {maintenance.endDate &&
                                      ` - ${formatShortDate(maintenance.endDate)}`}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default MobilePlanning;
