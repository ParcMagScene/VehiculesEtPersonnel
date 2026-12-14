// ═══════════════════════════════════════════════════════════════
// vehicleAvailability.js — Un véhicule est-il libre maintenant ?
// ═══════════════════════════════════════════════════════════════
// Une réservation couvre au moins une demi-journée (AM ou PM). Une
// intervention couvre ses dates. On compare ces périodes à l'instant de
// consultation, pas à la journée entière : un véhicule réservé pour
// 14 h reste libre le matin.

import { STATUS } from '../constants';
import { dayIndex, periodEndMin, periodStartMin } from './reservationConflict';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Jour local de l'instant, compté comme dans reservationConflict. */
const localDayIndex = (at) =>
  dayIndex(
    `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(
      at.getDate(),
    ).padStart(2, '0')}`,
  );

/** Instant en minutes depuis le jour de référence (voir reservationConflict). */
const instantMinutes = (at) => {
  const day = localDayIndex(at);
  if (day == null) return null;
  return day * 1440 + at.getHours() * 60 + at.getMinutes();
};

/** Période couverte par une réservation, en minutes, ou null sans date. */
const reservationMinutes = (reservation) => {
  const start = reservation?.startDate || reservation?.date;
  const startDay = dayIndex(start);
  if (startDay == null) return null;
  const endDay = dayIndex(reservation.endDate || start) ?? startDay;
  return [
    startDay * 1440 + periodStartMin(reservation.startPeriod || reservation.period),
    endDay * 1440 + periodEndMin(reservation.endPeriod),
  ];
};

/** Date d'une intervention. Une date seule occupe la journée entière. */
const maintenanceDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (DATE_ONLY.test(String(value))) date.setHours(23, 59, 59, 999);
  return date;
};

/** Vrai si l'intervention n'est pas terminée et couvre l'instant. */
export const maintenanceCovers = (maintenance, at) => {
  if (!maintenance || maintenance.status === STATUS.COMPLETED) return false;
  const start = new Date(maintenance.startDate);
  if (!maintenance.startDate || Number.isNaN(start.getTime())) return false;
  if (DATE_ONLY.test(String(maintenance.startDate))) start.setHours(0, 0, 0, 0);
  const end = maintenanceDate(maintenance.endDate || maintenance.startDate);
  return start <= at && at <= (end || start);
};

/**
 * Vrai si le véhicule n'est ni réservé ni en intervention à l'instant donné.
 * @param {number|string} vehicleId
 * @param {Date} at instant de consultation
 * @param {{reservations?: Array, maintenances?: Array}} data
 */
export const isVehicleAvailableAt = (vehicleId, at, data = {}) => {
  const { reservations = [], maintenances = [] } = data;
  const now = instantMinutes(at);
  if (now == null) return true;

  const reserved = reservations.some((reservation) => {
    if (String(reservation.vehicleId) !== String(vehicleId)) return false;
    const range = reservationMinutes(reservation);
    return !!range && range[0] <= now && now < range[1];
  });
  if (reserved) return false;

  return !maintenances.some(
    (maintenance) =>
      String(maintenance.vehicleId) === String(vehicleId) && maintenanceCovers(maintenance, at),
  );
};

/**
 * Réservation déjà posée qui commence plus tard dans la journée de
 * consultation. Sert à prévenir avant d'ouvrir le formulaire.
 * @returns {object|null} la réservation la plus proche, ou null
 */
export const nextReservationToday = (vehicleId, at, reservations = []) => {
  const now = instantMinutes(at);
  if (now == null) return null;
  const dayEnd = localDayIndex(at) * 1440 + 1440;
  const candidates = reservations
    .filter((reservation) => String(reservation.vehicleId) === String(vehicleId))
    .map((reservation) => ({ reservation, range: reservationMinutes(reservation) }))
    .filter((item) => item.range && item.range[0] > now && item.range[0] < dayEnd)
    .sort((a, b) => a.range[0] - b.range[0]);
  return candidates.length ? candidates[0].reservation : null;
};

/** Véhicules du parc libres à l'instant donné (les locations sont exclues). */
export const availableVehiclesAt = (vehicles, at, data = {}) =>
  (vehicles || []).filter(
    (vehicle) => vehicle.type !== 'location' && isVehicleAvailableAt(vehicle.id, at, data),
  );
