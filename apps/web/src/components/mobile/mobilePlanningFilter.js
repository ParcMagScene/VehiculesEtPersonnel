import { format } from 'date-fns';

import { STATUS } from '../../constants';
import { dayIndex, periodEndMin, periodStartMin } from '../../utils/reservationConflict';

export const toDayNumber = (value) => {
  if (!value) return null;
  const raw = value instanceof Date ? format(value, 'yyyy-MM-dd') : value;
  return dayIndex(raw);
};

export const reservationRange = (reservation) => {
  const startDay = toDayNumber(reservation.startDate || reservation.date);
  if (startDay == null) return null;
  const endDay =
    toDayNumber(reservation.endDate || reservation.startDate || reservation.date) ?? startDay;
  const start = startDay * 1440 + periodStartMin(reservation.startPeriod || reservation.period);
  const end = endDay * 1440 + periodEndMin(reservation.endPeriod);
  return [start, end];
};

export const maintenanceRange = (maintenance) => {
  const startDay = toDayNumber(maintenance.startDate);
  if (startDay == null) return null;
  const endDay = toDayNumber(maintenance.endDate || maintenance.startDate) ?? startDay;
  return [startDay * 1440, (endDay + 1) * 1440];
};

export const overlaps = (range, start, end) => !!range && range[0] < end && start < range[1];

const statusOf = (maintenance) => String(maintenance?.status || '').toLowerCase();

export const isHiddenMaintenance = (maintenance) => {
  const status = statusOf(maintenance);
  return status === 'reported' || status === 'requested' || status === 'cancelled';
};

export const isInactiveMaintenance = (maintenance) =>
  isHiddenMaintenance(maintenance) || statusOf(maintenance) === STATUS.COMPLETED;

export const filterAvailableVehicles = ({
  vehicles = [],
  reservations = [],
  maintenances = [],
  rangeStart,
  rangeEnd,
}) =>
  vehicles.filter((vehicle) => {
    const vehicleId = String(vehicle.id);
    const busyReservation = reservations.some(
      (reservation) =>
        String(reservation.vehicleId) === vehicleId &&
        overlaps(reservationRange(reservation), rangeStart, rangeEnd),
    );
    if (busyReservation) return false;

    return !maintenances.some(
      (maintenance) =>
        String(maintenance.vehicleId) === vehicleId &&
        !isInactiveMaintenance(maintenance) &&
        overlaps(maintenanceRange(maintenance), rangeStart, rangeEnd),
    );
  });
