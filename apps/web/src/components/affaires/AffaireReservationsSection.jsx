import { ChevronRight, Clock, ExternalLink, MapPin, Truck, User } from 'lucide-react';

import { SectionHeader } from '@/design-system';

import { STATUS } from '../../constants';
import { fmtDate, triggerOnEnterSpace } from './affaireDetailUtils';

const PERIOD_LABELS = {
  morning: 'matin',
  afternoon: 'après-midi',
};

const STATUS_LABELS = {
  [STATUS.CONFIRMED]: 'Confirmée',
  [STATUS.PENDING]: 'En attente',
};

const formatPeriod = (period) => PERIOD_LABELS[period] || period || '';
const formatStatus = (status) => STATUS_LABELS[status] || status || 'Confirmée';

export default function AffaireReservationsSection({
  reservations = [],
  onViewReservation,
  onNavigateToEntity,
}) {
  return (
    <section className={`detail-section${reservations.length === 0 ? ' is-empty' : ''}`}>
      <SectionHeader
        className="detail-section-title"
        icon={<Truck size={15} />}
        title="Réservations liées"
        count={reservations.length}
      />
      {reservations.length === 0 ? (
        <p className="detail-empty">Aucune réservation liée à cette affaire</p>
      ) : (
        <div className="detail-list">
          {reservations.map((reservation) => {
            const openReservation = () => onViewReservation?.(reservation);
            const hasVehicleLink = Boolean(onNavigateToEntity && reservation.vehicleId);

            return (
              <div
                role="button"
                tabIndex={0}
                key={reservation.id}
                className="detail-list-item resa-item clickable"
                onClick={openReservation}
                onKeyDown={(e) => triggerOnEnterSpace(e, openReservation)}
                title="Cliquer pour ouvrir la réservation"
              >
                <div className="resa-vehicle">
                  <Truck size={13} />
                  <strong
                    className={onNavigateToEntity ? 'entity-link' : ''}
                    onClick={(e) => {
                      if (hasVehicleLink) {
                        e.stopPropagation();
                        onNavigateToEntity('vehicle', { id: reservation.vehicleId });
                      }
                    }}
                    title={onNavigateToEntity ? 'Voir le véhicule dans le module Parc' : undefined}
                  >
                    {reservation.vehicleName || 'Véhicule'}
                    {hasVehicleLink && <ExternalLink size={10} className="entity-link-icon" />}
                  </strong>
                  {reservation.immatriculation && (
                    <span className="resa-immat">{reservation.immatriculation}</span>
                  )}
                </div>
                <div className="resa-dates">
                  <Clock size={12} />
                  {fmtDate(reservation.startDate)} {formatPeriod(reservation.startPeriod)}
                  {reservation.endDate && reservation.endDate !== reservation.startDate && (
                    <>
                      {' '}
                      → {fmtDate(reservation.endDate)} {formatPeriod(reservation.endPeriod)}
                    </>
                  )}
                </div>
                {reservation.driverName && (
                  <div className="resa-driver">
                    <User size={12} /> {reservation.driverName}
                  </div>
                )}
                {reservation.locationName && (
                  <div className="resa-location">
                    <MapPin size={12} /> {reservation.locationName}
                  </div>
                )}
                {reservation.comment && <div className="resa-comment">{reservation.comment}</div>}
                <span className={`resa-status status-${reservation.status || 'confirmed'}`}>
                  {formatStatus(reservation.status)}
                </span>
                <ChevronRight size={14} className="resa-chevron" />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
