import './MobileAvailability.css';

import { addDays, format, parseISO, startOfDay } from 'date-fns';
import { fr } from 'date-fns/locale';
import { Calendar, Car, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';

import { Button, InlineAlert } from '@/design-system';

import { STATUS } from '../../constants';
import { toThumbUrl } from '../../utils/photoThumb';
import { isVehicleAvailableAt, nextReservationToday } from '../../utils/vehicleAvailability';
import { getVehicleAvatar } from '../../utils/vehicleAvatars';

function MobileAvailability({
  vehicles,
  reservations,
  maintenances,
  onClose,
  onCreateReservation,
}) {
  const [currentDay, setCurrentDay] = useState(startOfDay(new Date()));
  // Véhicule libre maintenant mais déjà réservé plus tard : on prévient au
  // moment où l'utilisateur demande à réserver.
  const [conflict, setConflict] = useState(null);

  // Filtrer les véhicules (pas de location)
  const ownVehicles = vehicles.filter((v) => v.type !== 'location');

  // Vérifier si un véhicule est disponible pour un jour donné
  const isVehicleAvailable = (vehicleId, day) => {
    const dayStart = startOfDay(day);
    const dayEnd = new Date(dayStart);
    dayEnd.setHours(23, 59, 59, 999);

    // Vérifier réservations
    const hasReservation = reservations.some((r) => {
      if (r.vehicleId !== vehicleId) return false;
      const resStart = parseISO(r.date);
      const resEnd = r.endDate ? parseISO(r.endDate) : resStart;
      return dayStart <= resEnd && dayEnd >= resStart;
    });

    if (hasReservation) return false;

    // Vérifier interventions
    const hasMaintenance = maintenances.some((m) => {
      if (m.vehicleId !== vehicleId) return false;
      if (!m.startDate || m.status === STATUS.COMPLETED) return false;
      const maintStart = parseISO(m.startDate);
      const maintEnd = m.endDate ? parseISO(m.endDate) : maintStart;
      return dayStart <= maintEnd && dayEnd >= maintStart;
    });

    return !hasMaintenance;
  };

  // Aujourd'hui, la disponibilité se lit à l'instant de consultation.
  // Les autres jours restent lus sur la journée entière.
  const now = new Date();
  const isToday = startOfDay(now).getTime() === currentDay.getTime();

  const isAvailable = (vehicleId) =>
    isToday
      ? isVehicleAvailableAt(vehicleId, now, { reservations, maintenances })
      : isVehicleAvailable(vehicleId, currentDay);

  // Obtenir les véhicules disponibles
  const availableVehicles = ownVehicles.filter((v) => isAvailable(v.id));

  // Réservation qui commence après l'instant, le même jour.
  const laterReservation = (vehicleId) =>
    isToday ? nextReservationToday(vehicleId, now, reservations) : null;

  const periodLabel = (reservation) =>
    String(reservation?.startPeriod || reservation?.period || 'AM').toUpperCase() === 'PM'
      ? 'cet après-midi'
      : 'ce matin';

  const handleReserve = (vehicle) => {
    const later = laterReservation(vehicle.id);
    if (later) {
      setConflict({ vehicleId: vehicle.id, label: periodLabel(later) });
      return;
    }
    setConflict(null);
    onCreateReservation?.(vehicle.id, currentDay);
  };

  const goToPreviousDay = () => {
    setCurrentDay(addDays(currentDay, -1));
  };

  const goToNextDay = () => {
    setCurrentDay(addDays(currentDay, 1));
  };

  const goToToday = () => {
    setCurrentDay(startOfDay(new Date()));
  };

  return (
    <div className="mobile-availability">
      <div className="availability-header">
        <Button variant="ghost" className="back-button" onClick={onClose} aria-label="Retour">
          <ChevronLeft size={24} />
        </Button>
        <h2>Disponibilités</h2>
      </div>

      {/* Navigation par jour */}
      <div className="day-navigation">
        <Button
          variant="ghost"
          className="nav-button"
          onClick={goToPreviousDay}
          aria-label="Jour précédent"
        >
          <ChevronLeft size={20} />
        </Button>

        <div className="current-day">
          <div className="day-name">{format(currentDay, 'EEEE', { locale: fr })}</div>
          <div className="day-date">{format(currentDay, 'd MMMM yyyy', { locale: fr })}</div>
        </div>

        <Button
          variant="ghost"
          className="nav-button"
          onClick={goToNextDay}
          aria-label="Jour suivant"
        >
          <ChevronRight size={20} />
        </Button>
      </div>

      {!isToday && (
        <Button variant="ghost" className="today-button" onClick={goToToday}>
          Aujourd'hui
        </Button>
      )}

      {isToday && (
        <p className="availability-now">Disponibilités à {format(now, 'HH:mm')}, maintenant</p>
      )}

      {/* Statistiques */}
      <div className="availability-stats">
        <div className="stat available">
          <span className="stat-value">{availableVehicles.length}</span>
          <span className="stat-label">{isToday ? 'disponibles maintenant' : 'disponibles'}</span>
        </div>
        <div className="stat total">
          <span className="stat-value">{ownVehicles.length}</span>
          <span className="stat-label">total</span>
        </div>
      </div>

      {conflict && (
        <div className="availability-conflict">
          <InlineAlert>
            {`Ce véhicule est déjà réservé ${conflict.label}. Choisissez un autre véhicule ou une autre date.`}
          </InlineAlert>
        </div>
      )}

      {/* Liste des véhicules */}
      <div className="vehicles-list">
        {availableVehicles.length === 0 ? (
          <div className="empty-state">
            <Car size={48} />
            <p>
              {isToday
                ? 'Aucun véhicule disponible maintenant'
                : 'Aucun véhicule disponible ce jour'}
            </p>
          </div>
        ) : (
          availableVehicles.map((vehicle) => (
            <div key={vehicle.id} className="vehicle-card">
              <div className="vehicle-photo-thumb">
                {vehicle.photo ? (
                  <img
                    src={toThumbUrl(`/Photos/${vehicle.photo}`, 120)}
                    alt={vehicle.name}
                    loading="lazy"
                    onError={(e) => {
                      e.target.style.display = 'none';
                      e.target.nextSibling.style.display = 'flex';
                    }}
                  />
                ) : (
                  <img
                    src={getVehicleAvatar(vehicle.type)}
                    alt={vehicle.name}
                    loading="lazy"
                    className="vehicle-avatar"
                  />
                )}
              </div>
              <div className="vehicle-info">
                <div className="vehicle-name">{vehicle.name}</div>
                <div className="vehicle-meta-line">
                  {vehicle.brand && <span className="vehicle-brand-tag">{vehicle.brand}</span>}
                  <span className="vehicle-type-tag">{vehicle.type}</span>
                </div>
                <div className="vehicle-registration">{vehicle.registration}</div>
                {laterReservation(vehicle.id) && (
                  <span className="vehicle-reserved">
                    Déjà réservé {periodLabel(laterReservation(vehicle.id))}
                  </span>
                )}
              </div>

              {onCreateReservation && (
                <Button
                  variant="ghost"
                  className="reserve-button"
                  onClick={() => handleReserve(vehicle)}
                >
                  <Calendar size={18} />
                  Réserver
                </Button>
              )}
            </div>
          ))
        )}
      </div>

      {/* Véhicules occupés */}
      {ownVehicles.length > availableVehicles.length && (
        <div className="unavailable-section">
          <h3>Véhicules occupés ({ownVehicles.length - availableVehicles.length})</h3>
          <div className="unavailable-list">
            {ownVehicles
              .filter((v) => !isAvailable(v.id))
              .map((vehicle) => {
                // Trouver la raison
                const reservation = reservations.find((r) => {
                  if (r.vehicleId !== vehicle.id) return false;
                  const dayStart = startOfDay(currentDay);
                  const dayEnd = new Date(dayStart);
                  dayEnd.setHours(23, 59, 59, 999);
                  const resStart = new Date(r.date);
                  const resEnd = r.endDate ? new Date(r.endDate) : resStart;
                  return dayStart <= resEnd && dayEnd >= resStart;
                });

                const maintenance = maintenances.find((m) => {
                  if (m.vehicleId !== vehicle.id) return false;
                  if (!m.startDate || m.status === STATUS.COMPLETED) return false;
                  const dayStart = startOfDay(currentDay);
                  const dayEnd = new Date(dayStart);
                  dayEnd.setHours(23, 59, 59, 999);
                  const maintStart = new Date(m.startDate);
                  const maintEnd = m.endDate ? new Date(m.endDate) : maintStart;
                  return dayStart <= maintEnd && dayEnd >= maintStart;
                });

                const reason = maintenance
                  ? `Intervention: ${maintenance.description}`
                  : reservation
                    ? 'Réservé'
                    : 'Occupé';

                return (
                  <div key={vehicle.id} className="unavailable-item">
                    <div className="vehicle-photo-thumb small">
                      {vehicle.photo ? (
                        <img
                          src={toThumbUrl(`/Photos/${vehicle.photo}`, 120)}
                          alt={vehicle.name}
                          loading="lazy"
                          onError={(e) => {
                            e.target.style.display = 'none';
                            e.target.nextSibling.style.display = 'flex';
                          }}
                        />
                      ) : (
                        <img
                          src={getVehicleAvatar(vehicle.type)}
                          alt={vehicle.name}
                          loading="lazy"
                          className="vehicle-avatar"
                        />
                      )}
                    </div>
                    <div className="vehicle-info">
                      <div className="vehicle-name">{vehicle.name}</div>
                      <div className="vehicle-registration">{vehicle.registration}</div>
                    </div>
                    <div className="unavailable-reason">{reason}</div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

export default MobileAvailability;
