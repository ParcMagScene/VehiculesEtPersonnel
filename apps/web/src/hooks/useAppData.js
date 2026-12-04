import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { STATUS } from '../constants';
import api from '../utils/api';
import { getPeriodTimestamp } from '../utils/dateUtils';
import { registerDatasetLoader } from '../utils/demandData';
import { saveToIndexedDB, STORES } from '../utils/indexedDB';
import logger from '../utils/logger';
import { userIsReadOnly } from '../utils/permissions';
import { refreshBus } from '../utils/refresh-bus';

// Maintenance qui impacte le véhicule côté BE :
//  - mileage renseigné -> UPDATE vehicles.kilometrage
//  - technical_inspection completed -> UPDATE vehicles.controles_techniques (nouvelle deadline)
// Voir apps/api/vehicleRoutes.js POST/PUT /api/maintenances.
function maintenanceImpactsVehicle(maintenance) {
  if (!maintenance || maintenance._deleted) return false;
  const mileage = parseInt(maintenance.mileage, 10);
  if (Number.isFinite(mileage) && mileage > 0) return true;
  if (maintenance.type === 'technical_inspection' && maintenance.status === 'completed')
    return true;
  return false;
}

// Reservation utilise historiquement deux representations du lien affaire :
//   - `affaire` (string scalaire) — colonne SQL et champ ecrit par le backend
//   - `affaires` (array de strings) — utilise par le UI (ReservationModal, multi-affaire)
// Le formulaire ReservationModal ne remplit que `affaires`, jamais `affaire`.
// Sans cette normalisation, PUT /api/reservations recevait `affaire: undefined`
// et le fallback backend `reservation.affaire || ''` ecrivait une chaine vide,
// donnant l'impression que la modification du numero d'affaire etait ignoree.
function normalizeReservationAffaireFields(reservation) {
  const firstAffaire =
    reservation?.affaire ||
    (Array.isArray(reservation?.affaires) && reservation.affaires.length > 0
      ? reservation.affaires[0]
      : '');
  return {
    ...reservation,
    affaire: firstAffaire || '',
    affaires: Array.isArray(reservation?.affaires)
      ? reservation.affaires
      : firstAffaire
        ? [firstAffaire]
        : [],
  };
}

// Chargeurs des datasets différés (cf. utils/moduleDataNeeds.js).
const DATASET_LOADERS = {
  reservations: () => api.getReservations(),
  clients: () => api.getAllClients(),
  persons: () => api.getPersons(),
};

/**
 * Hook centralisant les données métier (véhicules, réservations, maintenances, etc.)
 * et les opérations CRUD associées. Extrait d'App.jsx.
 */
export function useAppData({ isAuthenticated, isAuthLoading, currentUser, toast, onAuthError }) {
  const [vehicles, setVehicles] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [clients, setClients] = useState([]);
  const [locations, setLocations] = useState([]);
  const [users, setUsers] = useState([]);
  const [persons, setPersons] = useState([]);
  const [calendarConfig, setCalendarConfig] = useState({ apiKey: '', calendarId: '' });
  const [garages, setGarages] = useState([]);
  const [maintenances, setMaintenances] = useState([]);
  const [isDataLoading, setIsDataLoading] = useState(true);

  // ── Datasets lourds chargés à la demande (cf. utils/moduleDataNeeds.js) ──
  // Évite de télécharger clients/persons/réservations avant le premier écran.
  const loadedDatasetsRef = useRef(new Set());
  const inflightDatasetsRef = useRef(new Map());

  const datasetSetters = useMemo(
    () => ({ reservations: setReservations, clients: setClients, persons: setPersons }),
    [],
  );

  /**
   * Garantit le chargement des datasets demandés (idempotent, dédupliqué).
   * @param {string[]|string} names
   */
  const ensureData = useCallback(
    async (names = []) => {
      const wanted = (Array.isArray(names) ? names : [names]).filter(
        (name) => DATASET_LOADERS[name] && !loadedDatasetsRef.current.has(name),
      );
      await Promise.all(
        wanted.map((name) => {
          const inflight = inflightDatasetsRef.current.get(name);
          if (inflight) return inflight;
          const promise = DATASET_LOADERS[name]()
            .then((value) => {
              datasetSetters[name](Array.isArray(value) ? value : []);
              loadedDatasetsRef.current.add(name);
            })
            .catch((error) => logger.warn(`Chargement différé « ${name} » échoué:`, error?.message))
            .finally(() => inflightDatasetsRef.current.delete(name));
          inflightDatasetsRef.current.set(name, promise);
          return promise;
        }),
      );
    },
    [datasetSetters],
  );

  // Expose ensureData aux composants hors arbre de props (ex. ReservationModal).
  useEffect(() => {
    registerDatasetLoader(ensureData);
    return () => registerDatasetLoader(null);
  }, [ensureData]);

  // ══════ Chargement initial + reset au logout ══════
  useEffect(() => {
    if (!isAuthenticated || isAuthLoading) {
      // Reset au logout ou pendant la vérification auth
      setIsDataLoading(true);
      loadedDatasetsRef.current.clear();
      inflightDatasetsRef.current.clear();
      setVehicles([]);
      setReservations([]);
      setClients([]);
      setLocations([]);
      setGarages([]);
      setMaintenances([]);
      setUsers([]);
      setPersons([]);
      setCalendarConfig({ apiKey: '', calendarId: '' });
      return;
    }

    const loadDataFromAPI = async () => {
      try {
        setIsDataLoading(true);

        // Socle uniquement : les datasets volumineux sont garantis par ensureData()
        // au changement de module (cf. dataNeedsForModule).
        const results = await Promise.allSettled([
          api.getVehicles(),
          api.getLocations(),
          api.getGarages(),
          api.getMaintenances(),
          api.getConfig('googleCalendar'),
          api.getUsersNames(),
        ]);

        const get = (i, fallback = []) =>
          results[i].status === 'fulfilled' ? results[i].value : fallback;
        const failed = results.filter((r) => r.status === 'rejected');

        if (failed.length > 0) {
          logger.warn(`${failed.length}/${results.length} endpoints échoués au chargement initial`);
          // Note: les erreurs 401 sont déjà gérées par api.request() (refresh + retry ou clearAuth + reload).
          // On ne déclenche PAS onAuthError ici pour éviter un double-logout (qui supprime la session en DB
          // pendant que d'autres requêtes tentent encore un refresh).
        }

        setVehicles((get(0) || []).sort((a, b) => (a.order || 0) - (b.order || 0)));
        setLocations(get(1));
        setGarages(get(2));
        setMaintenances(get(3));
        setUsers(get(5));

        const configData = get(4, null);
        if (configData?.value) {
          try {
            setCalendarConfig(JSON.parse(configData.value));
          } catch {
            setCalendarConfig({ apiKey: '', calendarId: '' });
          }
        }
      } catch (error) {
        console.error('❌ Erreur lors du chargement des données:', error);
        // Les erreurs auth (401/403) sont gérées en amont par api.request()
        // On ne déclenche plus onAuthError ici (cf. double-logout fix)
      } finally {
        setIsDataLoading(false);
      }
    };

    loadDataFromAPI();
  }, [isAuthenticated, isAuthLoading, onAuthError]);

  // ══════ Sauvegarde IndexedDB (batch debounced — un seul timer) ══════
  useEffect(() => {
    if (isDataLoading) return;
    const t = setTimeout(() => {
      saveToIndexedDB(STORES.vehicles, vehicles);
      // Ne persister que les datasets réellement chargés (sinon le cache offline
      // serait écrasé par un tableau vide avant le chargement différé).
      if (loadedDatasetsRef.current.has('reservations')) {
        saveToIndexedDB(STORES.reservations, reservations);
      }
      if (loadedDatasetsRef.current.has('clients')) {
        saveToIndexedDB(STORES.clients, clients);
      }
      saveToIndexedDB(STORES.locations, locations);
      if (calendarConfig?.apiKey || calendarConfig?.calendarId) {
        saveToIndexedDB(STORES.calendarConfig, calendarConfig);
      }
      saveToIndexedDB(STORES.garages, garages);
      saveToIndexedDB(STORES.maintenances, maintenances);
      // Sprint 1 audit state : alimenter le store 'persons' (offline fallback).
      if (loadedDatasetsRef.current.has('persons')) {
        saveToIndexedDB(STORES.persons, persons);
      }
    }, 500);
    return () => clearTimeout(t);
  }, [
    vehicles,
    reservations,
    clients,
    locations,
    calendarConfig,
    garages,
    maintenances,
    persons,
    isDataLoading,
  ]);

  // ══════ Mise à jour automatique des statuts de maintenance ══════
  useEffect(() => {
    const updateMaintenanceStatuses = () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      setMaintenances((prev) => {
        let hasChanges = false;
        const updated = prev.map((maintenance) => {
          if (
            maintenance.status === 'reported' ||
            maintenance.status === STATUS.COMPLETED ||
            !maintenance.startDate
          ) {
            return maintenance;
          }
          const startDate = new Date(maintenance.startDate);
          startDate.setHours(0, 0, 0, 0);
          const endDate = new Date(maintenance.endDate || maintenance.startDate);
          endDate.setHours(0, 0, 0, 0);

          let newStatus = maintenance.status;
          if (today < startDate) newStatus = 'scheduled';
          else if (today >= startDate && today <= endDate) newStatus = 'in_progress';
          else if (today > endDate) newStatus = 'completed';

          if (newStatus !== maintenance.status) {
            hasChanges = true;
            return { ...maintenance, status: newStatus };
          }
          return maintenance;
        });
        return hasChanges ? updated : prev;
      });
    };

    if (!isDataLoading) {
      updateMaintenanceStatuses();
      const interval = setInterval(updateMaintenanceStatuses, 3600000);
      return () => clearInterval(interval);
    }
  }, [isDataLoading]);

  // ══════ Vérification chevauchements ══════
  const checkOverlap = useCallback(
    (vehicleId, startDate, startPeriod, endDate, endPeriod, excludeId = null) => {
      const newStart = getPeriodTimestamp(startDate, startPeriod);
      const newEnd = getPeriodTimestamp(endDate, endPeriod);
      const conflicts = [];

      for (const r of reservations) {
        if (excludeId !== null && String(r.id) === String(excludeId)) continue;
        if (String(r.vehicleId) !== String(vehicleId)) continue;
        const existingStart = getPeriodTimestamp(r.date, r.period);
        const existingEnd = getPeriodTimestamp(r.endDate || r.date, r.endPeriod || r.period);
        if (Math.max(newStart, existingStart) <= Math.min(newEnd, existingEnd)) {
          conflicts.push({ date: r.date, period: r.period, reservation: r });
        }
      }
      return conflicts;
    },
    [reservations],
  );

  // ══════ Réservations CRUD ══════
  const addReservation = useCallback(
    async (reservationData) => {
      const reservationsToAdd = Array.isArray(reservationData)
        ? reservationData
        : [reservationData];
      const newReservations = [];

      for (const data of reservationsToAdd) {
        const { vehicleId, date, period, endDate, endPeriod, ...otherData } = data;
        const normalizedOtherData = normalizeReservationAffaireFields(otherData);

        const conflicts = checkOverlap(vehicleId, date, period, endDate, endPeriod);
        if (conflicts.length > 0) {
          const vehicle = vehicles.find((v) => v.id === vehicleId);
          const conflictInfo = conflicts[0];
          toast.warning(
            `Chevauchement : "${vehicle?.name}" déjà réservé le ${format(new Date(conflictInfo.date), 'd MMMM yyyy', { locale: fr })} (${conflictInfo.period})`,
          );
          return false;
        }

        if (!currentUser?.isAdmin) {
          try {
            await api.createReservationRequest({
              id: `${Date.now()}.${Math.random()}`,
              vehicleId,
              startDate: date,
              startPeriod: period,
              endDate,
              endPeriod,
              ...normalizedOtherData,
            });
            toast.success('Demande de réservation envoyée aux administrateurs pour validation.');
            return true;
          } catch (error) {
            console.error('❌ Erreur création demande:', error);
            toast.error(
              error?.message
                ? `Impossible de créer la demande de réservation: ${error.message}`
                : 'Impossible de créer la demande de réservation.',
            );
            return false;
          }
        }

        try {
          const createdReservation = await api.createReservation({
            id: `${Date.now()}.${Math.random()}`,
            vehicleId,
            startDate: date,
            startPeriod: period,
            endDate,
            endPeriod,
            ...normalizedOtherData,
          });
          newReservations.push(createdReservation);
        } catch (error) {
          console.error('❌ Erreur création réservation:', error);
          toast.error(
            error?.message
              ? `Impossible de créer la réservation: ${error.message}`
              : 'Impossible de créer la réservation.',
          );
          return false;
        }
      }

      setReservations((prev) => [...prev, ...newReservations]);
      if (newReservations.length > 0) {
        // Double publication : 'reservations' = sémantique propre,
        // 'affaires' = compat existante (panels affaires/dashboard/mobile).
        refreshBus.publish('reservations');
        refreshBus.publish('affaires');
        toast.success(
          newReservations.length > 1
            ? `${newReservations.length} réservations créées avec succès.`
            : 'Réservation créée avec succès.',
        );
      }
      return true;
    },
    [checkOverlap, vehicles, currentUser, toast],
  );

  const updateReservation = useCallback(
    async (id, updatedReservation) => {
      logger.log('📝 updateReservation appelé - ID:', id, 'Objet:', updatedReservation);

      const canEditReservation = !!(currentUser?.isAdmin || !userIsReadOnly(currentUser));
      if (!canEditReservation) {
        toast.warning('Votre compte est en lecture seule pour les réservations.');
        return false;
      }

      if (!id || (!updatedReservation.id && id)) {
        logger.warn("⚠️ Objet sans ID détecté, ajout de l'ID:", id);
        updatedReservation = { ...updatedReservation, id };
      }

      const oldReservation = reservations.find((r) => r.id === id);
      if (!oldReservation) {
        console.error('❌ Réservation introuvable:', id);
        return false;
      }

      const { vehicleId, date, period, endDate, endPeriod } = updatedReservation;
      if (!vehicleId) {
        console.error('❌ vehicleId manquant dans updatedReservation:', updatedReservation);
        return false;
      }

      const conflicts = checkOverlap(vehicleId, date, period, endDate, endPeriod, id);
      if (conflicts.length > 0) {
        const vehicle = vehicles.find((v) => v.id === vehicleId);
        toast.warning(
          `Chevauchement : "${vehicle?.name}" a ${conflicts.length} réservation(s) sur cette période`,
        );
        return false;
      }

      try {
        const finalReservation = normalizeReservationAffaireFields({
          ...updatedReservation,
          id,
          // Le backend valide start_date/end_date : on normalise depuis date/period du calendrier.
          startDate: updatedReservation.startDate ?? updatedReservation.date,
          startPeriod: updatedReservation.startPeriod ?? updatedReservation.period,
          endDate: updatedReservation.endDate,
          endPeriod: updatedReservation.endPeriod,
        });
        logger.log('✅ Envoi API - Objet final:', finalReservation);
        await api.updateReservation(id, finalReservation);
        setReservations((prev) => prev.map((r) => (r.id === id ? finalReservation : r)));
        refreshBus.publish('reservations');
        refreshBus.publish('affaires');
        toast.success('Réservation mise à jour avec succès.');
        return true;
      } catch (error) {
        console.error('❌ Erreur mise à jour réservation:', error);
        toast.error(
          error?.message
            ? `Impossible de mettre à jour la réservation: ${error.message}`
            : 'Impossible de mettre à jour la réservation.',
        );
        return false;
      }
    },
    [currentUser, reservations, checkOverlap, vehicles, toast],
  );

  const deleteReservation = useCallback(
    async (id) => {
      logger.log('🗑️ deleteReservation appelé - ID:', id);

      if (!currentUser?.isAdmin) {
        toast.warning('Seuls les administrateurs peuvent supprimer des réservations.');
        return false;
      }

      try {
        const result = await api.deleteReservation(id);
        logger.log('✅ Suppression API réussie:', result);
        setReservations((prev) => prev.filter((r) => r.id !== id));
        refreshBus.publish('reservations');
        refreshBus.publish('affaires');
        logger.log('✅ État local mis à jour');
        toast.success('Réservation supprimée avec succès.');
        return true;
      } catch (error) {
        console.error('❌ Erreur suppression réservation:', error);
        toast.error(
          error?.message
            ? `Impossible de supprimer la réservation: ${error.message}`
            : 'Impossible de supprimer la réservation.',
        );
        return false;
      }
    },
    [currentUser, toast],
  );

  // ══════ Maintenances ══════
  const loadMaintenances = useCallback(async () => {
    try {
      const data = await api.getMaintenances();
      setMaintenances(data);
    } catch (error) {
      console.error('Erreur lors du rechargement des maintenances:', error);
      toast.error('Erreur rechargement maintenances');
    }
  }, [toast]);

  // Rechargement véhicules (utilisé par le bus refreshBus pour les invalidations cross-module,
  // ex. après une maintenance qui met à jour kilometrage / controles_techniques côté BE).
  const loadVehicles = useCallback(async () => {
    try {
      const data = await api.getVehicles();
      setVehicles((data || []).sort((a, b) => (a.order || 0) - (b.order || 0)));
    } catch (error) {
      console.error('Erreur lors du rechargement des véhicules:', error);
    }
  }, []);

  // Rechargement réservations (clé 'reservations' du bus, distincte d''affaires').
  const loadReservations = useCallback(async () => {
    try {
      const data = await api.getReservations();
      setReservations(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Erreur lors du rechargement des réservations:', error);
    }
  }, []);

  // Rechargement personnes (clé 'persons' du bus — mutations dans PersonnelPanel / UserManagement).
  const loadPersons = useCallback(async () => {
    try {
      const data = await api.getPersons();
      setPersons(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Erreur lors du rechargement des personnes:', error);
    }
  }, []);

  // Abonnement au bus d'invalidation cross-module.
  useEffect(() => {
    if (!isAuthenticated || isAuthLoading) return undefined;
    const unsubVehicles = refreshBus.subscribe('vehicles', loadVehicles);
    const unsubMaintenances = refreshBus.subscribe('maintenances', loadMaintenances);
    const unsubReservations = refreshBus.subscribe('reservations', loadReservations);
    const unsubPersons = refreshBus.subscribe('persons', loadPersons);
    return () => {
      unsubVehicles();
      unsubMaintenances();
      unsubReservations();
      unsubPersons();
    };
  }, [
    isAuthenticated,
    isAuthLoading,
    loadVehicles,
    loadMaintenances,
    loadReservations,
    loadPersons,
  ]);

  const handleMaintenanceSave = useCallback(
    async (maintenance) => {
      try {
        logger.log('🔧 handleMaintenanceSave appelé avec:', maintenance);

        if (maintenance._deleted) {
          await api.deleteMaintenance(maintenance.id);
          setMaintenances((prev) => prev.filter((m) => String(m.id) !== String(maintenance.id)));
        } else if (maintenances.find((m) => String(m.id) === String(maintenance.id))) {
          logger.log('✅ Mise à jour de la maintenance existante:', maintenance.id);
          await api.updateMaintenance(maintenance.id, maintenance);
          const maintenancesData = await api.getMaintenances();
          setMaintenances(maintenancesData);
        } else {
          logger.log("➕ Création d'une nouvelle maintenance:", maintenance.id);
          await api.createMaintenance(maintenance);
          const maintenancesData = await api.getMaintenances();
          setMaintenances(maintenancesData);
        }

        if (maintenanceImpactsVehicle(maintenance)) {
          refreshBus.publish('vehicles');
        }
      } catch (error) {
        console.error('❌ Erreur gestion maintenance:', error);
        toast.error(`Erreur: ${error.message}`);
      }
    },
    [maintenances, toast],
  );

  const updateMaintenanceFromResize = useCallback(
    async (id, updatedData) => {
      try {
        const existingMaintenance = maintenances.find((m) => m.id === id);
        if (!existingMaintenance) {
          console.error('❌ Maintenance introuvable:', id);
          return false;
        }

        const fullMaintenance = {
          ...existingMaintenance,
          ...updatedData,
          id,
          date: updatedData.startDate || updatedData.date,
          end_date: updatedData.endDate,
        };

        logger.log('🔄 Mise à jour maintenance - Dates:', {
          avant: { date: existingMaintenance.date, endDate: existingMaintenance.endDate },
          après: { date: fullMaintenance.date, endDate: fullMaintenance.endDate },
        });

        await handleMaintenanceSave(fullMaintenance);
        return true;
      } catch (error) {
        console.error('❌ Erreur mise à jour maintenance:', error);
        toast.error(`Erreur mise à jour maintenance: ${error.message}`);
        return false;
      }
    },
    [maintenances, handleMaintenanceSave, toast],
  );

  const handleUpdateIntervention = useCallback(
    async (updatedIntervention) => {
      try {
        logger.log('🔧 Mise à jour intervention:', updatedIntervention);
        await api.updateMaintenance(updatedIntervention.id, updatedIntervention);
        setMaintenances((prev) =>
          prev.map((m) => (m.id === updatedIntervention.id ? updatedIntervention : m)),
        );
        const maintenancesData = await api.getMaintenances();
        setMaintenances(maintenancesData);

        if (maintenanceImpactsVehicle(updatedIntervention)) {
          refreshBus.publish('vehicles');
        }
        return true;
      } catch (error) {
        console.error('❌ Erreur mise à jour intervention:', error);
        toast.error(`Erreur mise à jour intervention: ${error.message}`);
        return false;
      }
    },
    [toast],
  );

  const handleDeleteIntervention = useCallback(
    async (interventionId) => {
      try {
        logger.log('🗑️ Suppression intervention:', interventionId);
        await api.deleteMaintenance(interventionId);
        setMaintenances((prev) => prev.filter((m) => m.id !== interventionId));
        refreshBus.publish('vehicles');
        return true;
      } catch (error) {
        console.error('❌ Erreur suppression intervention:', error);
        toast.error(`Erreur suppression intervention: ${error.message}`);
        return false;
      }
    },
    [toast],
  );

  return useMemo(
    () => ({
      // State
      vehicles,
      setVehicles,
      reservations,
      setReservations,
      clients,
      setClients,
      locations,
      setLocations,
      users,
      persons,
      calendarConfig,
      setCalendarConfig,
      garages,
      setGarages,
      maintenances,
      setMaintenances,
      isDataLoading,
      // Chargement différé par module
      ensureData,
      // Réservations
      addReservation,
      updateReservation,
      deleteReservation,
      // Maintenances
      handleMaintenanceSave,
      updateMaintenanceFromResize,
      handleUpdateIntervention,
      handleDeleteIntervention,
      loadMaintenances,
      loadVehicles,
    }),
    [
      vehicles,
      reservations,
      clients,
      locations,
      users,
      persons,
      calendarConfig,
      garages,
      maintenances,
      isDataLoading,
      ensureData,
      addReservation,
      updateReservation,
      deleteReservation,
      handleMaintenanceSave,
      updateMaintenanceFromResize,
      handleUpdateIntervention,
      handleDeleteIntervention,
      loadMaintenances,
      loadVehicles,
    ],
  );
}
