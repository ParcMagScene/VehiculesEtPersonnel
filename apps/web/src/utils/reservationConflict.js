/**
 * Chevauchement entre la période d'une tâche et celle d'une réservation.
 *
 * Tout est converti en minutes depuis un jour de référence : jour × 1440 +
 * minutes. Deux périodes se chevauchent si `début A < fin B` et
 * `début B < fin A`.
 */

// Début d'une demi-journée : AM = 0 h, PM = 12 h.
export const periodStartMin = (period) => (String(period || 'AM').toUpperCase() === 'PM' ? 720 : 0);

// Fin d'une demi-journée : AM = 12 h, PM = 24 h.
export const periodEndMin = (period) =>
  String(period || 'PM').toUpperCase() === 'AM' ? 720 : 1440;

// Numéro du jour, sans heure : insensible aux changements d'heure.
export const dayIndex = (dateStr) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000;
};

const hhmmToMinutes = (value) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** Période en minutes : de la date et la demi-journée de début à celles de fin. */
const minutesRange = (startDate, endDate, startPeriod, endPeriod) => {
  const startDay = dayIndex(startDate);
  if (startDay == null) return null;
  const endDay = dayIndex(endDate) ?? startDay;
  return [startDay * 1440 + periodStartMin(startPeriod), endDay * 1440 + periodEndMin(endPeriod)];
};

const overlaps = (a, b) => !!a && !!b && a[0] < b[1] && b[0] < a[1];

/**
 * Période demandée par la tâche : les heures si elles existent, sinon la
 * demi-journée. Renvoie `[début, fin]` en minutes, ou `null` sans date.
 */
export const taskRange = ({ date, time, endTime, period }) => {
  const startMin = hhmmToMinutes(time);
  if (startMin == null) return minutesRange(date, date, period, period);

  const day = dayIndex(date);
  if (day == null) return null;
  const start = day * 1440 + startMin;
  const endMin = hhmmToMinutes(endTime) ?? periodEndMin(period);
  // Une fin avant le début ne supprime pas la tâche : au moins une minute.
  return [start, Math.max(day * 1440 + endMin, start + 1)];
};

/**
 * Réservations qui couvrent la date de la tâche, avec `conflict` quand le
 * véhicule est déjà pris sur la période de la tâche.
 * Les réservations sans conflit passent en tête, puis tri par véhicule.
 */
export const dayReservationsWithConflict = (reservations, taskDate, range) => {
  if (!taskDate) return [];
  return (reservations || [])
    .filter((r) => {
      const start = r.startDate || '';
      const end = r.endDate || start;
      return start && start <= taskDate && end >= taskDate;
    })
    .map((r) => ({
      ...r,
      conflict: overlaps(
        range,
        minutesRange(r.startDate, r.endDate || r.startDate, r.startPeriod, r.endPeriod),
      ),
    }))
    .sort((a, b) => {
      if (a.conflict !== b.conflict) return a.conflict ? 1 : -1;
      const an = `${a.vehicleName || ''}${a.immatriculation || ''}`;
      const bn = `${b.vehicleName || ''}${b.immatriculation || ''}`;
      return an.localeCompare(bn);
    });
};
