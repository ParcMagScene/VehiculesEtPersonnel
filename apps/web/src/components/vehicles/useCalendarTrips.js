import {
  endOfDay,
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from 'date-fns';
import { useCallback, useEffect, useState } from 'react';

import api from '../../utils/api';
import { loadFromIndexedDB } from '../../utils/indexedDB';
import {
  invalidateModuleCache,
  loadModuleResource,
  subscribeModuleCache,
} from '../../utils/moduleCache';
import { transformTripSnake } from './calendarUtils';

// Cache inter-modules des trajets préchargés : le calendrier demandait un
// `/api/trip-details/:id` par réservation visible à chaque montage (une
// quinzaine d'appels). Les préchargements sont servis par le cache puis
// revalidés en arrière-plan, comme les autres lectures, pour qu'un trajet
// modifié ailleurs remonte sans action de l'utilisateur.
const TRIP_CACHE_PREFIX = 'vehicles:trip-details:';
const TRIP_CACHE_TTL = 5 * 60_000;
const tripCacheKey = (reservationId) => `${TRIP_CACHE_PREFIX}${reservationId}`;

function toTrips(data) {
  return Array.isArray(data) ? data : data?.tripDetails || [];
}

/**
 * Fenêtre de dates réellement affichée par le calendrier, en `yyyy-MM-dd`.
 * Les préchargements s'y limitent : revalider les trajets de toute l'année à
 * chaque retour sur le module n'apporte rien à l'écran.
 */
export function visibleDateRange(view, currentDate) {
  const ref = currentDate instanceof Date ? currentDate : new Date(currentDate || Date.now());
  let start;
  let end;
  switch (view) {
    case 'day':
      start = startOfDay(ref);
      end = endOfDay(ref);
      break;
    case 'month':
      start = startOfMonth(ref);
      end = endOfMonth(ref);
      break;
    case 'year':
      start = startOfYear(ref);
      end = endOfYear(ref);
      break;
    default:
      start = startOfWeek(ref, { weekStartsOn: 1 });
      end = endOfWeek(ref, { weekStartsOn: 1 });
  }
  return { from: format(start, 'yyyy-MM-dd'), to: format(end, 'yyyy-MM-dd') };
}

/** La réservation chevauche-t-elle la fenêtre affichée ? */
export function overlapsRange(reservation, range) {
  const start = String(reservation.date || reservation.startDate || '').slice(0, 10);
  if (!start) return false;
  const end = String(reservation.endDate || reservation.date || reservation.startDate).slice(0, 10);
  return start <= range.to && end >= range.from;
}

/**
 * Réservations dont le trajet doit être préchargé : celles de la fenêtre
 * affichée qui portent une tournée ou un événement Google, hors cache local.
 * @param {Array} reservations
 * @param {Record<string, unknown>} cache trajets déjà connus (`calendarTripCache`)
 * @param {string} view 'day' | 'week' | 'affaire' | 'month' | 'year'
 * @param {Date|string} currentDate
 * @returns {string[]} identifiants de réservations, sans doublon
 */
export function selectPreloadReservationIds(reservations, cache, view, currentDate) {
  if (!Array.isArray(reservations)) return [];
  const range = visibleDateRange(view, currentDate);
  // Ordre des réservations conservé : le préchargement suit ce que l'écran
  // affiche, tournées et événements Google mêlés.
  const ids = reservations
    .filter((r) => overlapsRange(r, range))
    .filter(
      (r) =>
        (r.isTournee || r.is_tournee || r.googleEventId || r.google_event_id) &&
        r.id &&
        !cache[r.id],
    )
    .map((r) => r.id);
  return [...new Set(ids)];
}

/**
 * Hook encapsulating trip modal state, handlers, and config/preloading effects.
 */
export default function useCalendarTrips({
  vehicles,
  googleEvents,
  reservations,
  googleEvent: _googleEvent,
  view,
  currentDate,
}) {
  const [calendarTripModal, setCalendarTripModal] = useState(null);
  const [calendarTripCache, setCalendarTripCache] = useState({});
  const [calendarGoogleMapsApiKey, setCalendarGoogleMapsApiKey] = useState('');
  const [calendarCompanyAddress, setCalendarCompanyAddress] = useState('');

  // Charger les configs Google Maps au montage
  useEffect(() => {
    const loadConfig = async () => {
      try {
        const config = await loadFromIndexedDB('calendarConfig', {});
        if (config.googleMapsApiKey) setCalendarGoogleMapsApiKey(config.googleMapsApiKey);
        if (config.companyAddress) setCalendarCompanyAddress(config.companyAddress);
      } catch (err) {
        console.error('Erreur chargement config calendrier:', err);
      }
    };
    loadConfig();
  }, []);

  // Fetch trip data pour une réservation (avec cache)
  const fetchTripData = useCallback(
    async (reservationId) => {
      if (calendarTripCache[reservationId]) return calendarTripCache[reservationId];
      try {
        // Lecture servie par le cache puis revalidée en arrière-plan : la modale
        // s'ouvre tout de suite, la donnée fraîche arrive ensuite.
        const data = await loadModuleResource(
          tripCacheKey(reservationId),
          () => api.getTripDetails(reservationId),
          { ttl: TRIP_CACHE_TTL },
        );
        const trips = toTrips(data);
        setCalendarTripCache((prev) => ({ ...prev, [reservationId]: trips }));
        return trips;
      } catch (err) {
        console.error('Erreur fetch trip data:', err);
      }
      return [];
    },
    [calendarTripCache],
  );

  // Ouvrir le TripDetailsModal depuis le calendrier
  const handleOpenTripFromCalendar = useCallback(
    async (block, eventIds, mode) => {
      const trips = await fetchTripData(block.id);
      const vehicle = vehicles.find((v) => v.id === block.vehicleId);

      const findOrCreateEvent = (eid) => {
        const found = googleEvents.find((e) => e.id === eid);
        if (found) return found;
        return {
          id: eid,
          summary: block.prestationName || block.clientName || block.affaire || 'Événement',
          affaire: block.affaire,
          start: { date: block.startDate || block.date },
          end: { date: block.endDate || block.date },
        };
      };

      const reservationAffaires =
        Array.isArray(block.affaires) && block.affaires.length > 0
          ? block.affaires
          : block.affaire
            ? [block.affaire]
            : [];

      if (mode === 'combined' && eventIds.length > 1) {
        const combinedEvents = eventIds
          .map((eid) => {
            const event = findOrCreateEvent(eid);
            const td = trips.find((t) => t.event_id === eid);
            return { event, tripDetail: td ? transformTripSnake(td) : undefined };
          })
          .filter((ce) => ce.event);
        if (combinedEvents.length > 0) {
          setCalendarTripModal({
            reservation: block,
            event: combinedEvents[0].event,
            tripDetail: combinedEvents[0].tripDetail,
            combinedEvents: combinedEvents.length > 1 ? combinedEvents : null,
            vehicle,
            affaires: reservationAffaires,
          });
        }
      } else {
        const eid = eventIds[0];
        const event = findOrCreateEvent(eid);
        const td = trips.find((t) => t.event_id === eid);
        if (event) {
          setCalendarTripModal({
            reservation: block,
            event,
            tripDetail: td ? transformTripSnake(td) : undefined,
            combinedEvents: null,
            vehicle,
            affaires: reservationAffaires,
          });
        }
      }
    },
    [fetchTripData, vehicles, googleEvents],
  );

  // Handler de sauvegarde trip
  const handleSaveTripFromCalendar = useCallback(
    async (tripFormData) => {
      if (!calendarTripModal) return null;
      try {
        const savedData = await api.saveTripDetails({
          reservationId: calendarTripModal.reservation.id,
          eventId: calendarTripModal.event.id,
          eventOrder: 0,
          ...tripFormData,
        });
        invalidateModuleCache(tripCacheKey(calendarTripModal.reservation.id));
        setCalendarTripCache((prev) => {
          const updated = { ...prev };
          delete updated[calendarTripModal.reservation.id];
          return updated;
        });
        return savedData;
      } catch (err) {
        console.error('Erreur sauvegarde trip:', err);
      }
      return null;
    },
    [calendarTripModal],
  );

  // Callback après liaison de trajets : invalider le cache et re-fetcher
  const handleTripLinked = useCallback((reservationId) => {
    invalidateModuleCache(tripCacheKey(reservationId));
    setCalendarTripCache((prev) => {
      const u = { ...prev };
      delete u[reservationId];
      return u;
    });
    loadModuleResource(tripCacheKey(reservationId), () => api.getTripDetails(reservationId), {
      ttl: TRIP_CACHE_TTL,
      force: true,
    })
      .then((data) => {
        setCalendarTripCache((prev) => ({ ...prev, [reservationId]: toTrips(data) }));
      })
      .catch(() => {});
  }, []);

  // Revalidation en arrière-plan : un trajet modifié ailleurs met à jour le
  // cache local du calendrier sans nouvelle action de l'utilisateur.
  useEffect(
    () =>
      subscribeModuleCache(TRIP_CACHE_PREFIX, (data, key) => {
        const id = key.slice(TRIP_CACHE_PREFIX.length);
        setCalendarTripCache((prev) => ({ ...prev, [id]: toTrips(data) }));
      }),
    [],
  );

  // Pré-charger les trip data pour les réservations tournée visibles
  useEffect(() => {
    if (!reservations || !Array.isArray(reservations)) return;
    let aborted = false;
    // Uniquement ce qui est affiché : la revalidation de fond ne doit pas
    // parcourir les trajets des semaines/mois hors écran.
    const allIds = selectPreloadReservationIds(reservations, calendarTripCache, view, currentDate);
    const loadBatch = async (ids) => {
      const BATCH_SIZE = 5;
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        if (aborted) return;
        const batch = ids.slice(i, i + BATCH_SIZE);
        await Promise.allSettled(
          batch.map((id) =>
            loadModuleResource(tripCacheKey(id), () => api.getTripDetails(id), {
              ttl: TRIP_CACHE_TTL,
            })
              .then((data) => {
                if (aborted) return;
                setCalendarTripCache((prev) => ({ ...prev, [id]: toTrips(data) }));
              })
              .catch(() => {}),
          ),
        );
        if (i + BATCH_SIZE < ids.length) await new Promise((r) => setTimeout(r, 100));
      }
    };
    if (allIds.length > 0) loadBatch(allIds);
    return () => {
      aborted = true;
    };
  }, [reservations, view, currentDate]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    calendarTripModal,
    setCalendarTripModal,
    calendarTripCache,
    calendarGoogleMapsApiKey,
    calendarCompanyAddress,
    handleOpenTripFromCalendar,
    handleSaveTripFromCalendar,
    handleTripLinked,
  };
}
