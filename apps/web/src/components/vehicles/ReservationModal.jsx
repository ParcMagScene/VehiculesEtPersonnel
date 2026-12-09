import './ReservationModal.css';

import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { Link2, MapPin, Paperclip, Search, Trash2, Unlink } from 'lucide-react';
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  Checkbox,
  FormField,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  SectionHeader,
  Select,
  Textarea,
} from '@/design-system';

import { STATUS } from '../../constants';
import { STATUS_COLORS } from '../../constants/colors';
import { useAutocomplete } from '../../hooks/useAutocomplete';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useDirtyForm } from '../../hooks/useDirtyForm';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { requestDatasets } from '../../utils/demandData';
import { loadFromIndexedDB } from '../../utils/indexedDB';
import AffaireBadge from '../AffaireBadge';
import DriverSelect from './DriverSelect';
import LocationDialog from './LocationDialog';
import TripDetailsModal from './TripDetailsModal';
import VehiclePickerCards from './VehiclePickerCards';

const ReservationEquipment = lazy(() => import('./ReservationEquipment'));

const ReservationModal = ({
  slot,
  reservation,
  vehicles,
  clients,
  drivers,
  persons = [],
  locations,
  onSave,
  onDelete,
  onClose,
  googleEvent, // Événement Google pour mode multi-véhicules
  googleEvents = [], // Liste de tous les événements Google disponibles
  currentUser,
  onRequestViewEvent, // Callback pour ouvrir l'EventDetailsModal
  affaireOperations = [],
  affaireOperationsNumber = '',
}) => {
  const isEdit = !!reservation;
  const isMultiVehicle = !!googleEvent && !isEdit; // Mode multi-véhicules seulement en création

  // Mode lecture seule : non-admin qui consulte une réservation existante
  const isReadOnly = isEdit && !currentUser?.isAdmin;

  // Helper pour formater une date en YYYY-MM-DD sans décalage de fuseau horaire
  const formatDateForInput = (date) => {
    if (!date) return '';
    const d = new Date(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const activateOnEnterOrSpace = (event, callback) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      callback();
    }
  };

  // Initialiser les affaires en tant que tableau (compatibilité avec l'ancien format)
  const initAffaires = () => {
    if (reservation?.affaires && Array.isArray(reservation.affaires)) {
      return reservation.affaires;
    } else if (reservation?.affaire) {
      return [reservation.affaire];
    } else if (googleEvent?.affaire) {
      return [googleEvent.affaire];
    } else if (slot?.affaire) {
      return [slot.affaire];
    }
    return [];
  };

  // Initialiser les événements liés
  const initLinkedEvents = () => {
    if (reservation?.linkedEventIds && Array.isArray(reservation.linkedEventIds)) {
      return reservation.linkedEventIds;
    } else if (reservation?.googleEventId) {
      return [reservation.googleEventId];
    } else if (googleEvent?.id) {
      return [googleEvent.id];
    }
    return [];
  };

  const toast = useToast();

  const [formData, setFormData] = useState({
    vehicleId: reservation?.vehicleId || slot?.vehicle?.id || '',
    date: reservation?.date || formatDateForInput(slot?.startDate || slot?.date) || '',
    period: reservation?.period || slot?.startPeriod || slot?.period || 'AM',
    endDate: reservation?.endDate || formatDateForInput(slot?.endDate || slot?.date) || '',
    endPeriod: reservation?.endPeriod || slot?.endPeriod || slot?.period || 'AM',
    clientName: reservation?.clientName || googleEvent?.detectedClient || '',
    driverName: reservation?.driverName || '',
    locationName:
      reservation?.locationName || googleEvent?.detectedLocation || googleEvent?.location || '',
    prestationName: reservation?.prestationName || googleEvent?.summary || '',
    notes: reservation?.notes || '',
    googleEventId: reservation?.googleEventId || googleEvent?.id || '', // Pour compatibilité
    linkedEventIds: initLinkedEvents(), // Nouveau tableau pour les événements multiples
    affaires: initAffaires(),
    operationId: reservation?.operationId || slot?.operationId || '',
    isTournee: reservation?.isTournee || false, // Nouvelle option Tournée
  });

  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const { isDirty } = useDirtyForm(formData);

  // Fermeture sécurisée avec avertissement si modifications
  const handleSafeClose = () => {
    const triggerWarning = () =>
      confirm({
        title: 'Modifications non enregistrées',
        message: 'Vous avez des modifications non enregistrées. Que souhaitez-vous faire ?',
        variant: 'warning',
        confirmLabel: 'Ne pas enregistrer',
        cancelLabel: "Continuer l'édition",
        onConfirm: onClose,
      });
    // En mode création, vérifier si des champs ont été remplis
    if (!isEdit) {
      const hasContent =
        formData.clientName ||
        formData.driverName ||
        formData.locationName ||
        formData.prestationName ||
        formData.notes ||
        formData.affaires.length > 0;
      if (hasContent) {
        triggerWarning();
        return;
      }
    } else if (isDirty) {
      triggerWarning();
      return;
    }
    onClose();
  };

  // Ref pour le champ lieu (autocomplétion custom sur les lieux enregistrés)
  const locationInputRef = React.useRef(null);

  // Hooks pour l'autocomplétion
  const { suggestions: clientSuggestions, addToHistory: addClient } = useAutocomplete('clients');
  const { suggestions: driverSuggestions, addToHistory: addDriver } = useAutocomplete('drivers');
  const { suggestions: _locationSuggestions, addToHistory: addLocation } =
    useAutocomplete('locations');
  const { suggestions: prestationSuggestions, addToHistory: addPrestation } =
    useAutocomplete('prestations');
  const { suggestions: _affaireSuggestions, addToHistory: addAffaire } =
    useAutocomplete('affaires');

  // États pour TripDetailsModal
  const [selectedEventForTrip, setSelectedEventForTrip] = useState(null);
  const [selectedEventsForCombinedTrip, setSelectedEventsForCombinedTrip] = useState(null);
  const [tripDetails, setTripDetails] = useState({});
  const [googleMapsApiKey, setGoogleMapsApiKey] = useState('');

  // État pour la liaison de trajets
  const [linkEventComboboxOpen, setLinkEventComboboxOpen] = useState(null); // eventId source ou null

  // Recherche d'affaire
  const [allAffaires, setAllAffaires] = useState([]);
  const [affaireSearch, setAffaireSearch] = useState('');
  const [affaireOpen, setAffaireOpen] = useState(false);
  const affaireRef = useRef(null);

  // Index des affaires ayant des pièces jointes
  const [affairesWithAttachments, setAffairesWithAttachments] = useState([]);
  const [attachmentCounts, setAttachmentCounts] = useState({});

  // État pour LocationDialog
  const [isLocationDialogOpen, setIsLocationDialogOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState(null);

  // État pour le calcul de prix de location
  const [rentalPrice, setRentalPrice] = useState(null);

  // Clients / réservations ne sont plus chargés au démarrage : on les demande à l'ouverture.
  useEffect(() => {
    requestDatasets(['clients', 'reservations']);
  }, []);

  // Charger toutes les affaires pour la recherche
  useEffect(() => {
    api
      .getAffaires()
      .then((data) => setAllAffaires(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, []);

  // Filtre de recherche affaires
  const filteredAffaires = useMemo(() => {
    if (!affaireSearch.trim()) return allAffaires.slice(0, 30);
    const q = affaireSearch.toLowerCase();
    return allAffaires
      .filter(
        (a) =>
          (a.numeroAffaire || '').toLowerCase().includes(q) ||
          (a.client || '').toLowerCase().includes(q) ||
          (a.nom || '').toLowerCase().includes(q) ||
          (a.titre || '').toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [allAffaires, affaireSearch]);

  // L'affaire actuellement sélectionnée (première du tableau)
  const selectedAffaireObj = useMemo(() => {
    const num = formData.affaires[0];
    return num ? allAffaires.find((a) => a.numeroAffaire === num) : null;
  }, [allAffaires, formData.affaires]);

  const fillFromAffaireIfMissing = (baseData, affaireNum) => {
    if (!affaireNum) return baseData;
    const affaireObj = allAffaires.find((a) => a.numeroAffaire === affaireNum);
    if (!affaireObj) return baseData;

    const defaultClient = affaireObj.client || affaireObj.nom || '';
    const defaultPrestation = affaireObj.titre || affaireObj.nom || '';

    return {
      ...baseData,
      clientName: baseData.clientName || defaultClient,
      prestationName: baseData.prestationName || defaultPrestation,
    };
  };

  // Fermer dropdown affaire au clic extérieur
  useEffect(() => {
    if (!affaireOpen) return;
    const handle = (e) => {
      if (affaireRef.current && !affaireRef.current.contains(e.target)) setAffaireOpen(false);
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [affaireOpen]);

  // État pour l'adresse du siège
  const [companyAddress, setCompanyAddress] = useState('');
  const [allLocations, setAllLocations] = useState(locations);

  // État pour l'autocomplétion lieu custom (sans accents)
  const [locationSearch, setLocationSearch] = useState('');
  const [showLocationDropdown, setShowLocationDropdown] = useState(false);
  const [locationTypeFilter, setLocationTypeFilter] = useState('');
  const locationDropdownRef = React.useRef(null);

  const normalize = (str) =>
    str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  // Types uniques extraits des lieux
  const locationTypes = React.useMemo(() => {
    const types = new Set();
    allLocations.forEach((l) => {
      if (l.type) types.add(l.type);
    });
    return [...types].sort();
  }, [allLocations]);

  // Conducteurs possibles : tout le personnel actif, sans filtre de compétence.
  // Le sélecteur les groupe par catégorie et propose une recherche.
  const driverOptions = React.useMemo(() => {
    if (!persons || persons.length === 0) return [];
    return persons
      .filter((p) => p.status === STATUS.ACTIVE)
      .map((p) => ({
        id: p.id,
        name:
          `${p.firstName || p.first_name || ''} ${p.lastName || p.last_name || ''}`.trim() ||
          `Personnel #${p.id}`,
        photo: p.photo || null,
        type: p.type || '',
        skills: p.skills?.filter((s) => s.category === 'conduite').map((s) => s.name) || [],
      }));
  }, [persons]);

  const filteredLocations = React.useMemo(() => {
    let result = allLocations;
    if (locationTypeFilter) {
      result = result.filter((l) => l.type === locationTypeFilter);
    }
    if (locationSearch) {
      const search = normalize(locationSearch);
      result = result.filter(
        (l) =>
          normalize(l.name).includes(search) ||
          (l.address && normalize(l.address).includes(search)),
      );
    }
    return result;
  }, [locationSearch, locationTypeFilter, allLocations]);

  // Calcul du prix de location en temps réel
  useEffect(() => {
    const selectedVehicle = vehicles.find((v) => v.id === parseInt(formData.vehicleId));
    if (!selectedVehicle?.isLocation || !formData.date || !formData.endDate) {
      setRentalPrice(null);
      return;
    }
    let cancelled = false;
    api
      .getRentalPrice({
        vehicleId: formData.vehicleId,
        startDate: formData.date,
        startPeriod: formData.period,
        endDate: formData.endDate,
        endPeriod: formData.endPeriod,
      })
      .then((data) => {
        if (!cancelled) setRentalPrice(data);
      })
      .catch(() => {
        if (!cancelled) setRentalPrice(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    formData.vehicleId,
    formData.date,
    formData.period,
    formData.endDate,
    formData.endPeriod,
    vehicles,
  ]);

  // Fermer le dropdown lieu quand on clique en dehors
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (
        locationDropdownRef.current &&
        !locationDropdownRef.current.contains(e.target) &&
        locationInputRef.current &&
        !locationInputRef.current.contains(e.target)
      ) {
        setShowLocationDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Charger l'adresse du siège et créer la liste complète des lieux
  useEffect(() => {
    const fetchCompanyAddress = async () => {
      try {
        // Charger depuis IndexedDB au lieu de l'API
        const config = await loadFromIndexedDB('calendarConfig', {});
        const address = config.companyAddress || '';

        setCompanyAddress(address);

        // Créer un lieu virtuel pour le siège si une adresse existe
        if (address) {
          // Vérifier si le siège n'est pas déjà dans la liste
          const hasCompanyHQ = locations.some((l) => l.id === 'company-hq' || l.id === 'mag-scene');

          if (!hasCompanyHQ) {
            const companyLocation = {
              id: 'company-hq',
              name: 'Siège',
              address: address,
              type: 'Dépôt',
            };
            setAllLocations([companyLocation, ...locations]);
          } else {
            setAllLocations(locations);
          }
        } else {
          setAllLocations(locations);
        }
      } catch (error) {
        console.error('📝 ReservationModal: Erreur lors du chargement:', error);
        setAllLocations(locations);
      }
    };

    fetchCompanyAddress();
  }, [locations]);

  // Charger la clé API Google Maps
  useEffect(() => {
    const fetchGoogleMapsApiKey = async () => {
      try {
        const config = await loadFromIndexedDB('calendarConfig', {});
        const apiKey = config.googleMapsApiKey || '';
        setGoogleMapsApiKey(apiKey);
      } catch (error) {
        console.error('Erreur lors du chargement de la clé API Google Maps:', error);
      }
    };

    fetchGoogleMapsApiKey();
  }, []);

  // Charger l'index des pièces jointes
  useEffect(() => {
    const loadAttachmentsIndex = async () => {
      try {
        const data = await api.getAttachmentsIndex();
        setAffairesWithAttachments(data.affaires || []);
        setAttachmentCounts(data.counts || {});
      } catch (e) {
        // silencieux
      }
    };
    loadAttachmentsIndex();
  }, []);

  // Charger les détails de trajet existants lors de l'édition
  useEffect(() => {
    const loadTripDetails = async () => {
      if (isEdit && reservation?.id) {
        try {
          const details = await api.getTripDetails(reservation.id);
          if (details) {
            const detailsMap = {};
            details.forEach((detail) => {
              // Transformer les noms snake_case en camelCase
              detailsMap[detail.event_id] = {
                ...detail,
                departureLocation: detail.departure_location,
                departureDate: detail.departure_date,
                departureTime: detail.departure_time,
                arrivalLocation: detail.arrival_location,
                arrivalDate: detail.arrival_date,
                arrivalTime: detail.arrival_time,
                returnDepartureLocation: detail.return_departure_location,
                returnDepartureDate: detail.return_departure_date,
                returnDepartureTime: detail.return_departure_time,
                returnArrivalLocation: detail.return_arrival_location,
                returnArrivalDate: detail.return_arrival_date,
                returnArrivalTime: detail.return_arrival_time,
                driverName: detail.driver_name,
                hasJunctionWithNext: detail.has_junction_with_next,
                junctionLocation: detail.junction_location,
                outboundDuration: detail.outbound_duration,
                returnDuration: detail.return_duration,
                tripGroupId: detail.trip_group_id,
              };
            });
            setTripDetails(detailsMap);
          }
        } catch (error) {
          console.error('Erreur lors du chargement des détails de trajet:', error);
        }
      }
    };

    loadTripDetails();
  }, [isEdit, reservation?.id]);

  // État pour la sélection multiple de véhicules
  const [selectedVehicleIds, setSelectedVehicleIds] = useState(isMultiVehicle ? [] : []);

  // État pour le dropdown personnalisé des événements Google
  const [isEventDropdownOpen, setIsEventDropdownOpen] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const _handleGoogleEventSelect = (e) => {
    const eventId = e.target.value;
    if (eventId) {
      const selectedEvent = googleEvents.find((ev) => ev.id === eventId);
      if (selectedEvent) {
        setFormData((prev) => {
          const newAffaires = [...prev.affaires];
          if (selectedEvent.affaire && !newAffaires.includes(selectedEvent.affaire)) {
            newAffaires.push(selectedEvent.affaire);
          }
          return {
            ...prev,
            googleEventId: selectedEvent.id,
            googleEventTitle: selectedEvent.summary || '(Sans titre)',
            locationName:
              selectedEvent.detectedLocation || selectedEvent.location || prev.locationName,
            prestationName: prev.prestationName || selectedEvent.summary || '',
            clientName: selectedEvent.detectedClient || prev.clientName,
            affaires: newAffaires,
          };
        });
      }
    } else {
      // Désélectionner l'événement
      setFormData((prev) => ({
        ...prev,
        googleEventId: '',
        googleEventTitle: '',
      }));
    }
    setIsEventDropdownOpen(false);
  };

  const selectGoogleEvent = (event) => {
    if (event) {
      setFormData((prev) => {
        if (prev.isTournee) {
          // Mode tournée : ajouter/retirer l'événement de la liste
          const newLinkedEventIds = [...prev.linkedEventIds];
          const eventIndex = newLinkedEventIds.indexOf(event.id);

          if (eventIndex > -1) {
            // L'événement est déjà sélectionné, le retirer
            newLinkedEventIds.splice(eventIndex, 1);
          } else {
            // Ajouter l'événement
            newLinkedEventIds.push(event.id);
          }

          // Mettre à jour les affaires
          const newAffaires = [];
          newLinkedEventIds.forEach((eventId) => {
            const e = googleEvents.find((ev) => ev.id === eventId);
            if (e?.affaire && !newAffaires.includes(e.affaire)) {
              newAffaires.push(e.affaire);
            }
          });

          return {
            ...prev,
            linkedEventIds: newLinkedEventIds,
            googleEventId: newLinkedEventIds[0] || '',
            affaires: newAffaires,
          };
        } else {
          // Mode normal : un seul événement
          const newAffaires = [...prev.affaires];
          if (event.affaire && !newAffaires.includes(event.affaire)) {
            newAffaires.push(event.affaire);
          }

          setIsEventDropdownOpen(false);

          return {
            ...prev,
            linkedEventIds: [event.id],
            googleEventId: event.id,
            locationName: event.detectedLocation || event.location || prev.locationName,
            prestationName: prev.prestationName || event.summary,
            clientName: prev.clientName || event.detectedClient,
            affaires: newAffaires,
          };
        }
      });
      // Ne fermer le dropdown qu'en mode normal
    } else {
      // Désélectionner tous les événements
      setFormData((prev) => ({
        ...prev,
        googleEventId: '',
        linkedEventIds: [],
      }));
      setIsEventDropdownOpen(false);
    }
  };

  const handleVehicleToggle = (vehicleId) => {
    setSelectedVehicleIds((prev) =>
      prev.includes(vehicleId) ? prev.filter((id) => id !== vehicleId) : [...prev, vehicleId],
    );
  };

  // Fonctions pour gérer les détails de trajet
  const handleOpenTripDetails = (event, eventIndex) => {
    setSelectedEventForTrip({ event, eventIndex });
  };

  const handleSaveTripDetails = async (tripData) => {
    try {
      if (!reservation?.id) {
        toast.warning(
          "Vous devez d'abord enregistrer la réservation avant d'ajouter des détails du trajet.",
        );
        return null;
      }

      const savedData = await api.saveTripDetails({
        reservationId: reservation?.id,
        eventId: selectedEventForTrip.event.id,
        eventOrder: selectedEventForTrip.eventIndex,
        ...tripData,
      });

      // Transformer les noms snake_case en camelCase pour cohérence
      const transformedData = {
        ...savedData,
        departureLocation: savedData.departure_location,
        departureDate: savedData.departure_date,
        departureTime: savedData.departure_time,
        arrivalLocation: savedData.arrival_location,
        arrivalDate: savedData.arrival_date,
        arrivalTime: savedData.arrival_time,
        returnDepartureLocation: savedData.return_departure_location,
        returnDepartureDate: savedData.return_departure_date,
        returnDepartureTime: savedData.return_departure_time,
        returnArrivalLocation: savedData.return_arrival_location,
        returnArrivalDate: savedData.return_arrival_date,
        returnArrivalTime: savedData.return_arrival_time,
        driverName: savedData.driver_name,
        hasJunctionWithNext: savedData.has_junction_with_next,
        junctionLocation: savedData.junction_location,
        outboundDuration: savedData.outbound_duration,
        returnDuration: savedData.return_duration,
        tripGroupId: savedData.trip_group_id,
      };

      // Mettre à jour l'état local avec les données transformées
      setTripDetails((prev) => {
        const updated = {
          ...prev,
          [selectedEventForTrip.event.id]: transformedData,
        };
        return updated;
      });

      toast.success('Détails du trajet enregistrés avec succès.');

      // Retourner les données sauvegardées (déjà en snake_case pour TripDetailsModal)
      return savedData;
    } catch (error) {
      console.error('Erreur sauvegarde trip details:', error);
      toast.error(
        error?.message
          ? `Impossible d'enregistrer les détails du trajet: ${error.message}`
          : "Impossible d'enregistrer les détails du trajet.",
      );
      return null;
    }
  };

  // Helper: convertir les trip_details snake_case en camelCase
  const transformTripDetail = (detail) => ({
    ...detail,
    departureLocation: detail.departure_location,
    departureDate: detail.departure_date,
    departureTime: detail.departure_time,
    arrivalLocation: detail.arrival_location,
    arrivalDate: detail.arrival_date,
    arrivalTime: detail.arrival_time,
    returnDepartureLocation: detail.return_departure_location,
    returnDepartureDate: detail.return_departure_date,
    returnDepartureTime: detail.return_departure_time,
    returnArrivalLocation: detail.return_arrival_location,
    returnArrivalDate: detail.return_arrival_date,
    returnArrivalTime: detail.return_arrival_time,
    driverName: detail.driver_name,
    hasJunctionWithNext: detail.has_junction_with_next,
    junctionLocation: detail.junction_location,
    outboundDuration: detail.outbound_duration,
    returnDuration: detail.return_duration,
    tripGroupId: detail.trip_group_id,
  });

  // Lier deux événements (leurs trajets partagent le même groupe)
  const handleLinkTrips = async (eventId1, eventId2) => {
    if (!reservation?.id) {
      toast.warning("Vous devez d'abord enregistrer la réservation.");
      return false;
    }

    try {
      const data = await api.linkTrips({
        reservationId: reservation.id,
        eventId1,
        eventId2,
      });
      // Mettre à jour tripDetails avec les données retournées
      const detailsMap = {};
      data.tripDetails.forEach((detail) => {
        detailsMap[detail.event_id] = transformTripDetail(detail);
      });
      setTripDetails(detailsMap);
      toast.success('Trajets liés avec succès.');
      return true;
    } catch (error) {
      console.error('Erreur liaison trajets:', error);
      toast.error('Impossible de lier les trajets.');
      return false;
    }
  };

  // Délier un événement de son groupe
  const handleUnlinkTrip = async (eventId) => {
    if (!reservation?.id) return;

    try {
      const data = await api.unlinkTrip({
        reservationId: reservation.id,
        eventId,
      });
      const detailsMap = {};
      data.tripDetails.forEach((detail) => {
        detailsMap[detail.event_id] = transformTripDetail(detail);
      });
      setTripDetails(detailsMap);
      toast.success('Trajet délié avec succès.');
    } catch (error) {
      console.error('Erreur déliaison trajet:', error);
      toast.error('Impossible de délier le trajet.');
    }
  };

  // Lier un événement du banner (et l'ajouter à la tournée si nécessaire)
  const handleLinkBannerEvent = async (sourceEventId, targetEvent) => {
    // Vérifier si l'événement cible est déjà dans la tournée
    if (!formData.linkedEventIds.includes(targetEvent.id)) {
      // L'ajouter à la tournée
      setFormData((prev) => {
        const newLinkedEventIds = [...prev.linkedEventIds, targetEvent.id];
        const newAffaires = [...prev.affaires];
        if (targetEvent.affaire && !newAffaires.includes(targetEvent.affaire)) {
          newAffaires.push(targetEvent.affaire);
        }
        return {
          ...prev,
          linkedEventIds: newLinkedEventIds,
          affaires: newAffaires,
          isTournee: true,
        };
      });
    }

    // Puis lier les trajets
    let linkSuccess = true;
    if (reservation?.id) {
      linkSuccess = await handleLinkTrips(sourceEventId, targetEvent.id);
    }

    if (linkSuccess) {
      setLinkEventComboboxOpen(null);
    }
  };

  // Obtenir les groupes de trajets liés
  const getTripGroups = () => {
    const groups = {};
    const ungrouped = [];

    const sortedEventIds = formData.linkedEventIds
      .map((eventId) => {
        const event = googleEvents.find((e) => e.id === eventId);
        if (!event) return null;
        const startDate = event.start?.dateTime
          ? new Date(event.start.dateTime)
          : event.start?.date
            ? new Date(event.start.date)
            : null;
        return { eventId, event, startDate };
      })
      .filter((item) => item !== null)
      .sort((a, b) => {
        if (!a.startDate) return 1;
        if (!b.startDate) return -1;
        return a.startDate - b.startDate;
      });

    sortedEventIds.forEach((item) => {
      const td = tripDetails[item.eventId];
      const groupId = td?.tripGroupId || td?.trip_group_id;

      if (groupId) {
        if (!groups[groupId]) groups[groupId] = [];
        groups[groupId].push(item);
      } else {
        ungrouped.push(item);
      }
    });

    return { groups, ungrouped, sortedEventIds };
  };

  // Ouvrir le trajet de la réservation elle-même (sans événement Google lié)
  const handleOpenOwnTripDetails = () => {
    if (!reservation?.id) return;
    setSelectedEventForTrip({
      event: {
        id: `reservation:${reservation.id}`,
        summary: formData.prestationName || formData.clientName || 'Réservation',
        affaire: formData.affaires[0] || '',
        start: { date: formData.date },
        end: { date: formData.endDate },
      },
      eventIndex: 0,
    });
  };

  // Ouvrir le modal de trajet combiné pour un groupe
  const handleOpenCombinedTripDetails = (groupEventItems) => {
    setSelectedEventsForCombinedTrip(
      groupEventItems.map((item, _index) => ({
        event: item.event,
        eventIndex: formData.linkedEventIds.indexOf(item.eventId),
      })),
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();

    // Bloquer la soumission en mode lecture seule
    if (isReadOnly) return;

    // Ajouter les valeurs à l'historique d'autocomplétion
    if (formData.clientName) addClient(formData.clientName);
    if (formData.driverName) addDriver(formData.driverName);
    if (formData.locationName) addLocation(formData.locationName);
    if (formData.prestationName) addPrestation(formData.prestationName);
    formData.affaires.forEach((affaire) => addAffaire(affaire));

    const primaryAffaire = formData.affaires?.[0] || '';
    const enrichedFormData = {
      ...fillFromAffaireIfMissing(formData, primaryAffaire),
      affaire: primaryAffaire,
    };

    if (isMultiVehicle) {
      // Mode multi-véhicules : créer une réservation par véhicule sélectionné
      if (selectedVehicleIds.length === 0) {
        toast.warning('Veuillez sélectionner au moins un véhicule.');
        return;
      }

      const reservations = selectedVehicleIds.map((vehicleId) => ({
        ...enrichedFormData,
        vehicleId,
      }));

      onSave(reservations);
    } else {
      // Mode normal : une seule réservation
      onSave(enrichedFormData);
    }
  };

  // Handlers pour LocationDialog
  const handleOpenLocationDialog = () => {
    // Si un lieu est déjà sélectionné, le charger pour édition
    const existingLocation = allLocations.find((l) => l.name === formData.locationName);
    setEditingLocation(existingLocation || null);
    setIsLocationDialogOpen(true);
  };

  const handleLocationSave = async (locationData) => {
    try {
      // LocationDialog gère maintenant la sauvegarde en interne
      // On reçoit juste l'objet sauvegarder pour mettre à jour la liste locale
      const savedLocation = locationData;

      // Mettre à jour la liste des lieux localement
      if (editingLocation) {
        setAllLocations((prev) => prev.map((l) => (l.id === savedLocation.id ? savedLocation : l)));
      } else {
        setAllLocations((prev) => [...prev, savedLocation]);
      }

      // Mettre à jour le formulaire avec le nom du lieu
      setFormData((prev) => ({
        ...prev,
        locationName: savedLocation.name,
      }));

      // Ne PAS fermer le dialog - LocationDialog le gère lui-même
    } catch (error) {
      console.error('Erreur lors de la mise à jour locale:', error);
      toast.error('Erreur lors de la mise à jour du lieu.');
    }
  };

  const handleLocationDialogClose = () => {
    setIsLocationDialogOpen(false);
    setEditingLocation(null);
  };

  // Filtrer les événements Google qui couvrent la période de réservation
  const getFilteredGoogleEvents = () => {
    if (!formData.date || !formData.endDate) return googleEvents;

    const reservationStart = new Date(formData.date);
    const reservationEnd = new Date(formData.endDate);

    // Ajouter un jour après la fin de réservation pour inclure les événements adjacents
    const extendedEnd = new Date(reservationEnd);
    extendedEnd.setDate(extendedEnd.getDate() + 1);

    return googleEvents.filter((event) => {
      const eventStart = event.start?.dateTime
        ? new Date(event.start.dateTime)
        : event.start?.date
          ? new Date(event.start.date)
          : null;

      const eventEnd = event.end?.dateTime
        ? new Date(event.end.dateTime)
        : event.end?.date
          ? new Date(event.end.date)
          : null;

      if (!eventStart || !eventEnd) return false;

      // Vérifier si les périodes se chevauchent ou si l'événement est le lendemain
      return eventStart <= extendedEnd && eventEnd >= reservationStart;
    });
  };

  const _formatEventOption = (event) => {
    const startDate = event.start?.dateTime
      ? new Date(event.start.dateTime)
      : event.start?.date
        ? new Date(event.start.date)
        : null;

    const endDate = event.end?.dateTime
      ? new Date(event.end.dateTime)
      : event.end?.date
        ? new Date(event.end.date)
        : null;

    const dateRange =
      startDate && endDate
        ? `${format(startDate, 'dd/MM', { locale: fr })} → ${format(endDate, 'dd/MM', { locale: fr })}`
        : '';

    const title = event.summary || '(Sans titre)';
    const affaire = event.affaire ? ` [${event.affaire}]` : '';
    const client = event.detectedClient ? ` • ${event.detectedClient}` : '';
    const location = event.detectedLocation ? ` • ${event.detectedLocation}` : '';

    return `${dateRange} | ${title}${affaire}${client}${location}`;
  };

  // Obtenir la couleur de l'événement
  const getEventColor = (event) => {
    const googleColorMap = {
      1: '#a4bdfc',
      2: '#7ae7bf',
      3: '#dbadff',
      4: '#ff887c',
      5: '#fbd75b',
      6: '#ffb878',
      7: '#46d6db',
      8: '#e1e1e1',
      9: '#5484ed',
      10: '#51b749',
      11: '#dc2127',
    };

    return event.colorId && googleColorMap[event.colorId]
      ? googleColorMap[event.colorId]
      : STATUS_COLORS.info;
  };

  const _selectedVehicle = vehicles.find((v) => v.id === parseInt(formData.vehicleId));
  const isRentalVehicle = _selectedVehicle?.isLocation;
  const displayDate = formData.date
    ? format(new Date(formData.date), 'EEEE d MMMM yyyy', { locale: fr })
    : '';

  return (
    <Modal open onClose={handleSafeClose} size="lg" className="reservation-modal">
      <ModalHeader onClose={handleSafeClose}>
        <div className="modal-header-content">
          <span>
            {isReadOnly
              ? '📋 Détails de la réservation'
              : formData.prestationName ||
                (currentUser?.isAdmin ? 'Nouvelle réservation' : 'Nouvelle demande')}{' '}
            {formData.isTournee && '🚐'}
          </span>
          {(formData.date || formData.endDate) && (
            <div className="reservation-header-subtitle">
              {formData.date &&
                format(new Date(formData.date + 'T00:00:00'), 'dd MMMM yyyy', { locale: fr })}
              {formData.endDate && formData.endDate !== formData.date && (
                <>
                  {' '}
                  →{' '}
                  {format(new Date(formData.endDate + 'T00:00:00'), 'dd MMMM yyyy', {
                    locale: fr,
                  })}
                </>
              )}
            </div>
          )}
          {formData.affaires.length > 0 && (
            <div className="modal-affaires-badges">
              {formData.affaires.map((affaire, index) => (
                <AffaireBadge key={index} numero={affaire} size="sm" className="inverted" />
              ))}
            </div>
          )}
        </div>
        <label
          className="checkbox-label reservation-tournee-toggle"
          title="En mode tournée, les détails (client, conducteur, lieu) seront définis individuellement pour chaque événement lié."
        >
          <Checkbox
            checked={formData.isTournee}
            onChange={(e) =>
              setFormData((prev) => ({
                ...prev,
                isTournee: e.target.checked,
                operationId: e.target.checked ? '' : prev.operationId,
              }))
            }
            className={`reservation-tournee-checkbox ${isReadOnly ? 'is-read-only' : ''}`}
            disabled={isReadOnly}
          />
          <span className="reservation-tournee-label">🚐 Tournée</span>
        </label>
      </ModalHeader>
      <ModalBody className="reservation-body">
        <form id="reservation-form" onSubmit={handleSubmit} className="modal-form">
          <fieldset disabled={isReadOnly} className="reservation-fieldset">
            {googleEvent && (
              <div className="google-event-badge">
                📅 Lié à : <strong>{googleEvent.summary}</strong>
                {googleEvent.location && <span> - {googleEvent.location}</span>}
              </div>
            )}

            {/* SECTION RÉSERVATION */}
            <div className="form-section">
              <SectionHeader title="📋 Réservation" className="section-title" />

              {isMultiVehicle ? (
                <FormField
                  className="form-group"
                  label="Véhicules * (Sélectionnez un ou plusieurs véhicules)"
                >
                  <VehiclePickerCards
                    vehicles={vehicles}
                    selectedIds={selectedVehicleIds}
                    onSelect={(id) => !isReadOnly && handleVehicleToggle(id)}
                    multiple
                    disabled={isReadOnly}
                    variant="desktop"
                  />
                  {selectedVehicleIds.length > 0 && (
                    <div className="multi-vehicle-preview">
                      <strong>{selectedVehicleIds.length}</strong> véhicule(s) sélectionné(s)
                    </div>
                  )}
                </FormField>
              ) : (
                <>
                  <FormField className="form-group" label="Véhicule" htmlFor="vehicleId" required>
                    <VehiclePickerCards
                      vehicles={vehicles}
                      selectedId={formData.vehicleId}
                      onSelect={(id) =>
                        !isReadOnly && handleChange({ target: { name: 'vehicleId', value: id } })
                      }
                      disabled={isReadOnly}
                      variant="desktop"
                    />
                  </FormField>

                  <FormField className="form-group" label="Conducteur" htmlFor="driverName">
                    <DriverSelect
                      value={formData.driverName}
                      onChange={(name) =>
                        handleChange({ target: { name: 'driverName', value: name } })
                      }
                      drivers={driverOptions}
                      historySuggestions={driverSuggestions}
                      disabled={isReadOnly}
                    />
                  </FormField>
                </>
              )}

              {/* Champs conditionnels (masqués si tournée) */}
              {!formData.isTournee && (
                <>
                  {/* Champ Affaires : plusieurs affaires par réservation */}
                  <FormField className="form-group" label="Affaires" htmlFor="affaireSearch">
                    <div className="rm-affaire-field" ref={affaireRef}>
                      {formData.affaires.length > 0 && (
                        <div className="rm-affaires-list">
                          {formData.affaires.map((numero, index) => {
                            const affaireObj = allAffaires.find((a) => a.numeroAffaire === numero);
                            return (
                              <div className="rm-affaire-selected" key={numero}>
                                <span className="rm-affaire-rank">{index + 1}</span>
                                <AffaireBadge numero={numero} type={affaireObj?.type} size="sm" />
                                <span className="rm-affaire-client">
                                  {affaireObj?.client || ''}
                                </span>
                                {!isReadOnly && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    title="Retirer cette affaire"
                                    onClick={() => {
                                      setFormData((prev) => ({
                                        ...prev,
                                        affaires: prev.affaires.filter((a) => a !== numero),
                                        operationId:
                                          prev.affaires[0] === numero ? '' : prev.operationId,
                                      }));
                                    }}
                                  >
                                    <Unlink size={12} />
                                  </Button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {!isReadOnly && (
                        <div className="rm-affaire-wrap">
                          <Search size={13} className="rm-affaire-icon" />
                          <Input
                            id="affaireSearch"
                            value={affaireSearch}
                            onChange={(e) => {
                              setAffaireSearch(e.target.value);
                              setAffaireOpen(true);
                            }}
                            onFocus={() => setAffaireOpen(true)}
                            placeholder={
                              formData.affaires.length > 0
                                ? 'Ajouter une autre affaire…'
                                : 'N° affaire, client, nom…'
                            }
                          />
                          {affaireOpen && (
                            <div className="rm-affaire-dropdown">
                              {filteredAffaires.length === 0 ? (
                                <div className="rm-affaire-empty">Aucune affaire trouvée</div>
                              ) : (
                                filteredAffaires.map((a) => (
                                  <Button
                                    type="button"
                                    className="rm-affaire-option"
                                    key={a.numeroAffaire}
                                    disabled={formData.affaires.includes(a.numeroAffaire)}
                                    onClick={() => {
                                      setFormData((prev) => {
                                        if (prev.affaires.includes(a.numeroAffaire)) return prev;
                                        const wasEmpty = prev.affaires.length === 0;
                                        return fillFromAffaireIfMissing(
                                          {
                                            ...prev,
                                            affaires: [...prev.affaires, a.numeroAffaire],
                                            operationId: wasEmpty ? '' : prev.operationId,
                                          },
                                          a.numeroAffaire,
                                        );
                                      });
                                      setAffaireSearch('');
                                      setAffaireOpen(false);
                                    }}
                                  >
                                    <span className="rm-affaire-opt-num">{a.numeroAffaire}</span>
                                    <span className="rm-affaire-opt-client">
                                      {a.client || a.nom || ''}
                                    </span>
                                    {a.titre && (
                                      <span className="rm-affaire-opt-titre">{a.titre}</span>
                                    )}
                                    {formData.affaires.includes(a.numeroAffaire) && (
                                      <span className="rm-affaire-opt-linked">liée</span>
                                    )}
                                  </Button>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <small className="help-text">
                      Ajoutez plusieurs affaires pour les livrer avec le même véhicule.
                    </small>
                    {isEdit && !isReadOnly && formData.affaires.length > 0 && (
                      <Button
                        variant="ghost"
                        type="button"
                        className="rm-open-trip-btn"
                        onClick={handleOpenOwnTripDetails}
                      >
                        <MapPin size={16} />
                        Trajet et étapes de livraison
                      </Button>
                    )}
                  </FormField>

                  {affaireOperations.length > 0 &&
                    selectedAffaireObj?.numeroAffaire === affaireOperationsNumber &&
                    !formData.isTournee && (
                      <FormField className="form-group" label="Opération">
                        <Select
                          value={formData.operationId || ''}
                          onChange={(event) =>
                            setFormData((prev) => ({ ...prev, operationId: event.target.value }))
                          }
                          disabled={isReadOnly}
                        >
                          <option value="">Aucune opération</option>
                          {affaireOperations.map((operation) => (
                            <option key={operation.id} value={operation.id}>
                              {operation.name}
                              {operation.blFilename ? ` — ${operation.blFilename}` : ''}
                            </option>
                          ))}
                        </Select>
                      </FormField>
                    )}

                  <FormField className="form-group" label="Client" htmlFor="clientName">
                    <Input
                      id="clientName"
                      type="text"
                      name="clientName"
                      value={formData.clientName}
                      onChange={handleChange}
                      placeholder="Nom du client"
                      list="clients-autocomplete"
                    />
                    <datalist id="clients-autocomplete">
                      {clientSuggestions.map((suggestion, idx) => (
                        <option key={idx} value={suggestion} />
                      ))}
                      {clients.map((client) => (
                        <option key={client.id} value={client.name} />
                      ))}
                    </datalist>
                  </FormField>

                  <FormField
                    className="form-group"
                    label="Nom de la réservation / prestation"
                    htmlFor="prestationName"
                  >
                    <Input
                      id="prestationName"
                      type="text"
                      name="prestationName"
                      value={formData.prestationName}
                      onChange={handleChange}
                      placeholder="Nom de la réservation"
                      list="prestations-autocomplete"
                    />
                    <datalist id="prestations-autocomplete">
                      {prestationSuggestions.map((suggestion, idx) => (
                        <option key={idx} value={suggestion} />
                      ))}
                    </datalist>
                  </FormField>

                  <div className="form-row">
                    <FormField
                      className="form-group"
                      label="Lieu"
                      htmlFor="locationName"
                      style={{ flex: 'initial', width: 'auto' }}
                    >
                      {/* Filtre par type de lieu */}
                      {locationTypes.length > 1 && (
                        <div className="reservation-location-filter-wrap">
                          <Select
                            value={locationTypeFilter}
                            onChange={(e) => setLocationTypeFilter(e.target.value)}
                            className="reservation-location-filter-select"
                          >
                            <option value="">Tous les types</option>
                            {locationTypes.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </Select>
                        </div>
                      )}
                      <div className="reservation-location-row">
                        <div className="reservation-location-search-wrap">
                          <Input
                            ref={locationInputRef}
                            id="locationName"
                            type="text"
                            name="locationName"
                            value={showLocationDropdown ? locationSearch : formData.locationName}
                            onChange={(e) => {
                              setLocationSearch(e.target.value);
                              setShowLocationDropdown(true);
                              setFormData((prev) => ({ ...prev, locationName: e.target.value }));
                            }}
                            onFocus={() => {
                              setLocationSearch(formData.locationName || '');
                              setShowLocationDropdown(true);
                            }}
                            placeholder="Rechercher un lieu..."
                            autoComplete="off"
                            className="reservation-location-input-full"
                          />
                          {showLocationDropdown && filteredLocations.length > 0 && (
                            <div
                              ref={locationDropdownRef}
                              className="reservation-location-dropdown"
                            >
                              {filteredLocations.map((location) => (
                                <div
                                  key={location.id}
                                  onClick={() => {
                                    setFormData((prev) => ({
                                      ...prev,
                                      locationName: location.name,
                                    }));
                                    setLocationSearch('');
                                    setShowLocationDropdown(false);
                                  }}
                                  className="reservation-location-item"
                                  role="button"
                                  tabIndex={0}
                                  onKeyDown={(event) =>
                                    activateOnEnterOrSpace(event, () => {
                                      setFormData((prev) => ({
                                        ...prev,
                                        locationName: location.name,
                                      }));
                                      setLocationSearch('');
                                      setShowLocationDropdown(false);
                                    })
                                  }
                                >
                                  <div className="reservation-location-item-name">
                                    {location.name}
                                  </div>
                                  {location.address && (
                                    <div className="reservation-location-item-address">
                                      {location.address}
                                    </div>
                                  )}
                                  {location.type && (
                                    <div className="reservation-location-item-type">
                                      {location.type}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={handleOpenLocationDialog}
                          className="add-location-button reservation-add-location-btn"
                          title="Créer ou rechercher un lieu avec Google Maps"
                        >
                          <MapPin size={16} />
                          Nouveau lieu
                        </Button>
                      </div>
                      {formData.locationName &&
                        (() => {
                          const location = locations.find((l) => l.name === formData.locationName);
                          if (location && location.lat && location.lng) {
                            return (
                              <div className="location-map-preview">
                                <a
                                  href={`https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="map-preview-link"
                                >
                                  🗺️ Voir sur Google Maps
                                </a>
                                {location.address && (
                                  <span className="location-address">📍 {location.address}</span>
                                )}
                              </div>
                            );
                          }
                          return null;
                        })()}
                    </FormField>
                  </div>
                </>
              )}

              {/* Dates et périodes */}
              <div className="form-row">
                <FormField className="form-group" label="Date de début" htmlFor="date" required>
                  <Input
                    id="date"
                    type="date"
                    name="date"
                    value={formData.date}
                    onChange={handleChange}
                    required
                    aria-required="true"
                  />
                  {displayDate && <div className="date-display">{displayDate}</div>}
                </FormField>

                <FormField
                  className="form-group"
                  label="Période de début"
                  htmlFor="period"
                  required
                >
                  <Select
                    id="period"
                    name="period"
                    value={formData.period}
                    onChange={handleChange}
                    required
                    aria-required="true"
                  >
                    <option value="AM">🌅 AM</option>
                    <option value="PM">🌆 PM</option>
                  </Select>
                </FormField>
              </div>

              <div className="form-row">
                <FormField className="form-group" label="Date de fin" htmlFor="endDate" required>
                  <Input
                    id="endDate"
                    type="date"
                    name="endDate"
                    value={formData.endDate}
                    onChange={handleChange}
                    required
                    aria-required="true"
                    min={formData.date}
                  />
                </FormField>

                <FormField
                  className="form-group"
                  label="Période de fin"
                  htmlFor="endPeriod"
                  required
                >
                  <Select
                    id="endPeriod"
                    name="endPeriod"
                    value={formData.endPeriod}
                    onChange={handleChange}
                    required
                    aria-required="true"
                  >
                    <option value="AM">🌅 AM</option>
                    <option value="PM">🌆 PM</option>
                  </Select>
                </FormField>
              </div>

              {/* Aperçu du prix de location */}
              {isRentalVehicle && rentalPrice?.price != null && (
                <div className="rental-price-preview">
                  <div className="rental-price-amount">💰 {rentalPrice.price.toFixed(2)} €</div>
                  <div className="rental-price-detail">
                    {rentalPrice.days} jour(s) — Tarif : {_selectedVehicle.dailyRate || 0}€/j
                    {_selectedVehicle.weeklyRate > 0 && ` · ${_selectedVehicle.weeklyRate}€/sem`}
                    {_selectedVehicle.monthlyRate > 0 && ` · ${_selectedVehicle.monthlyRate}€/mois`}
                  </div>
                </div>
              )}
            </div>
            {/* Fin de la section RÉSERVATION */}

            {/* SECTION ÉVÉNEMENTS LIÉS */}
            <div className="form-section">
              <SectionHeader title="🔗 Événements liés" className="section-title" />

              {!isMultiVehicle && googleEvents.length > 0 && (
                <FormField
                  className="form-group"
                  label="Lier à un événement Google (optionnel)"
                  htmlFor="googleEventSelect"
                >
                  <div className="custom-dropdown">
                    <div
                      className="custom-dropdown-trigger"
                      onClick={() => setIsEventDropdownOpen(!isEventDropdownOpen)}
                      role="button"
                      tabIndex={0}
                      aria-expanded={isEventDropdownOpen}
                      onKeyDown={(event) =>
                        activateOnEnterOrSpace(event, () =>
                          setIsEventDropdownOpen(!isEventDropdownOpen),
                        )
                      }
                    >
                      {formData.isTournee ? (
                        // Mode tournée : afficher tous les événements liés
                        formData.linkedEventIds.length > 0 ? (
                          <div className="reservation-tournee-events">
                            {formData.linkedEventIds.map((eventId) => {
                              const event = googleEvents.find((e) => e.id === eventId);
                              if (!event) return null;

                              const startDate = event.start?.dateTime
                                ? new Date(event.start.dateTime)
                                : event.start?.date
                                  ? new Date(event.start.date)
                                  : null;

                              const dateRange = startDate
                                ? format(startDate, 'dd/MM', { locale: fr })
                                : '';

                              return (
                                <div
                                  key={eventId}
                                  className="selected-event-display clickable-event reservation-tournee-selected-event"
                                  style={{ '--reservation-event-color': getEventColor(event) }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (onRequestViewEvent) {
                                      onRequestViewEvent(event);
                                      onClose(); // Fermer le modal de réservation
                                    }
                                  }}
                                  title="Cliquer pour voir l'événement"
                                  role="button"
                                  tabIndex={0}
                                  onKeyDown={(keyboardEvent) =>
                                    activateOnEnterOrSpace(keyboardEvent, () => {
                                      if (onRequestViewEvent) {
                                        onRequestViewEvent(event);
                                        onClose();
                                      }
                                    })
                                  }
                                >
                                  <span className="event-dates reservation-event-date-xs">
                                    {dateRange}
                                  </span>
                                  {event.affaire && (
                                    <span className="event-affaire reservation-event-date-xs">
                                      {event.affaire}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="placeholder">Aucun événement sélectionné</span>
                        )
                      ) : // Mode normal : un seul événement
                      formData.googleEventId ? (
                        (() => {
                          const event = googleEvents.find((e) => e.id === formData.googleEventId);
                          if (!event) return <span className="placeholder">Aucun événement</span>;

                          const startDate = event.start?.dateTime
                            ? new Date(event.start.dateTime)
                            : event.start?.date
                              ? new Date(event.start.date)
                              : null;

                          const endDate = event.end?.dateTime
                            ? new Date(event.end.dateTime)
                            : event.end?.date
                              ? new Date(event.end.date)
                              : null;

                          const dateRange =
                            startDate && endDate
                              ? `${format(startDate, 'dd/MM', { locale: fr })} → ${format(endDate, 'dd/MM', { locale: fr })}`
                              : '';

                          let cleanTitle = event.summary || '(Sans titre)';
                          if (event.affaire) {
                            cleanTitle = cleanTitle.replace(/\baf\s*\d+\b/gi, '').trim();
                            cleanTitle = cleanTitle
                              .replace(/\s+/g, ' ')
                              .replace(/^\s*-\s*|\s*-\s*$/g, '')
                              .trim();
                          }
                          if (!cleanTitle) cleanTitle = '(Sans titre)';

                          return (
                            <div
                              className="selected-event-display clickable-event reservation-tournee-selected-event"
                              style={{ '--reservation-event-color': getEventColor(event) }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onRequestViewEvent) {
                                  onRequestViewEvent(event);
                                  onClose(); // Fermer le modal de réservation
                                }
                              }}
                              title="Cliquer pour voir l'événement"
                              role="button"
                              tabIndex={0}
                              onKeyDown={(keyboardEvent) =>
                                activateOnEnterOrSpace(keyboardEvent, () => {
                                  if (onRequestViewEvent) {
                                    onRequestViewEvent(event);
                                    onClose();
                                  }
                                })
                              }
                            >
                              <span className="event-dates">{dateRange}</span>
                              <span className="event-title">{cleanTitle}</span>
                              {event.affaire && (
                                <span className="event-affaire">{event.affaire}</span>
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        <span className="placeholder">Aucun événement</span>
                      )}
                      <span className="dropdown-arrow">▼</span>
                    </div>

                    {isEventDropdownOpen && (
                      <div className="custom-dropdown-menu">
                        <div
                          className="custom-dropdown-item"
                          onClick={() => selectGoogleEvent(null)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(event) =>
                            activateOnEnterOrSpace(event, () => selectGoogleEvent(null))
                          }
                        >
                          <span className="event-dates">—</span>
                          <span className="event-title">Aucun événement</span>
                        </div>

                        <div className="dropdown-header">
                          <span className="header-dates">Dates</span>
                          <span className="header-title">Titre</span>
                          <span className="header-affaire">Affaire</span>
                        </div>

                        {getFilteredGoogleEvents().map((event) => {
                          const startDate = event.start?.dateTime
                            ? new Date(event.start.dateTime)
                            : event.start?.date
                              ? new Date(event.start.date)
                              : null;

                          const endDate = event.end?.dateTime
                            ? new Date(event.end.dateTime)
                            : event.end?.date
                              ? new Date(event.end.date)
                              : null;

                          const dateRange =
                            startDate && endDate
                              ? `${format(startDate, 'dd/MM', { locale: fr })} → ${format(endDate, 'dd/MM', { locale: fr })}`
                              : '';

                          // Nettoyer le titre en retirant le numéro d'affaire
                          let cleanTitle = event.summary || '(Sans titre)';
                          if (event.affaire) {
                            // Retirer toutes les occurrences du pattern "af XXXXX" ou "af XXXXX" (case insensitive)
                            cleanTitle = cleanTitle.replace(/\baf\s*\d+\b/gi, '').trim();
                            // Nettoyer les espaces multiples et les tirets orphelins
                            cleanTitle = cleanTitle
                              .replace(/\s+/g, ' ')
                              .replace(/^\s*-\s*|\s*-\s*$/g, '')
                              .trim();
                          }
                          if (!cleanTitle) cleanTitle = '(Sans titre)';

                          const isEventLinked = formData.linkedEventIds.includes(event.id);

                          return (
                            <div
                              key={event.id}
                              className={`custom-dropdown-item ${isEventLinked ? 'affaire-added' : ''}`}
                              onClick={() => selectGoogleEvent(event)}
                              style={{ '--reservation-event-color': getEventColor(event) }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(keyboardEvent) =>
                                activateOnEnterOrSpace(keyboardEvent, () =>
                                  selectGoogleEvent(event),
                                )
                              }
                            >
                              <span className="event-dates">{dateRange}</span>
                              <span className="event-title">
                                {isEventLinked && '✓ '}
                                {cleanTitle}
                              </span>
                              <span className="event-affaire">{event.affaire || '—'}</span>
                            </div>
                          );
                        })}

                        <div className="dropdown-footer">
                          <Button
                            variant="ghost"
                            type="button"
                            className="dropdown-close-button"
                            onClick={() => setIsEventDropdownOpen(false)}
                          >
                            Terminé
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </FormField>
              )}

              {formData.isTournee &&
                formData.linkedEventIds.length > 0 &&
                (() => {
                  const { _groups, _ungrouped, sortedEventIds } = getTripGroups();

                  // Préparer les données enrichies pour chaque event
                  const enrichedEvents = sortedEventIds.map((item, idx) => {
                    const { eventId, event, startDate } = item;
                    const endDate = event.end?.dateTime
                      ? new Date(event.end.dateTime)
                      : event.end?.date
                        ? new Date(event.end.date)
                        : null;

                    const dateRange =
                      startDate && endDate
                        ? `${format(startDate, 'dd/MM/yy', { locale: fr })} → ${format(endDate, 'dd/MM/yy', { locale: fr })}`
                        : startDate
                          ? format(startDate, 'dd/MM/yy', { locale: fr })
                          : '';

                    let cleanTitle = event.summary || '(Sans titre)';
                    if (event.affaire) {
                      cleanTitle = cleanTitle.replace(/\baf\s*\d+\b/gi, '').trim();
                      cleanTitle = cleanTitle
                        .replace(/\s+/g, ' ')
                        .replace(/^\s*-\s*|\s*-\s*$/g, '')
                        .trim();
                    }
                    if (!cleanTitle) cleanTitle = '(Sans titre)';

                    const td = tripDetails[eventId];
                    const groupId = td?.tripGroupId || td?.trip_group_id;

                    return { ...item, dateRange, cleanTitle, groupId, originalIndex: idx };
                  });

                  // Construire les segments : chaque segment est soit un groupe, soit un item solo
                  const segments = [];
                  let currentGroupId = null;
                  let currentGroupItems = [];

                  enrichedEvents.forEach((item, _idx) => {
                    if (item.groupId) {
                      if (item.groupId === currentGroupId) {
                        currentGroupItems.push(item);
                      } else {
                        // Terminer le groupe précédent
                        if (currentGroupId && currentGroupItems.length > 0) {
                          segments.push({
                            type: 'group',
                            groupId: currentGroupId,
                            items: currentGroupItems,
                          });
                        }
                        currentGroupId = item.groupId;
                        currentGroupItems = [item];
                      }
                    } else {
                      // Terminer le groupe précédent si nécessaire
                      if (currentGroupId && currentGroupItems.length > 0) {
                        segments.push({
                          type: 'group',
                          groupId: currentGroupId,
                          items: currentGroupItems,
                        });
                        currentGroupId = null;
                        currentGroupItems = [];
                      }
                      segments.push({ type: 'solo', items: [item] });
                    }
                  });
                  // Terminer le dernier groupe
                  if (currentGroupId && currentGroupItems.length > 0) {
                    segments.push({
                      type: 'group',
                      groupId: currentGroupId,
                      items: currentGroupItems,
                    });
                  }

                  // Fonction pour rendre une event card
                  const renderEventCard = (item, isInGroup = false) => {
                    const { eventId, event, dateRange, cleanTitle, originalIndex } = item;
                    const hasTripDetails = !!tripDetails[event.id];

                    return (
                      <div
                        key={eventId}
                        className={`event-card-with-trip reservation-event-card ${isInGroup ? 'in-group' : ''} ${hasTripDetails ? 'has-trip-details' : 'is-event-colored'}`}
                        style={{
                          '--reservation-event-color': getEventColor(event),
                          '--reservation-success-color': STATUS_COLORS.success,
                        }}
                      >
                        <div
                          className="clickable-event reservation-event-clickable"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onRequestViewEvent) {
                              onRequestViewEvent(event);
                              onClose();
                            }
                          }}
                          title="Cliquer pour voir l'événement"
                          role="button"
                          tabIndex={0}
                          onKeyDown={(keyboardEvent) =>
                            activateOnEnterOrSpace(keyboardEvent, () => {
                              if (onRequestViewEvent) {
                                onRequestViewEvent(event);
                                onClose();
                              }
                            })
                          }
                        >
                          <div className="reservation-event-header">
                            <span className="reservation-event-date-badge">📅 {dateRange}</span>
                            {event.affaire && (
                              <span className="reservation-event-affaire-badge">
                                {affairesWithAttachments.includes(event.affaire) && (
                                  <Paperclip
                                    size={11}
                                    className="u-opacity-70"
                                    title={`${attachmentCounts[event.affaire] || ''} pièce(s) jointe(s)`}
                                  />
                                )}
                                {affairesWithAttachments.includes(event.affaire) &&
                                  attachmentCounts[event.affaire] && (
                                    <span className="u-opacity-70" style={{ fontSize: '0.6rem' }}>
                                      {attachmentCounts[event.affaire]}
                                    </span>
                                  )}
                                {event.affaire}
                              </span>
                            )}
                          </div>
                          <div className="reservation-event-title">{cleanTitle}</div>
                          {event.location && (
                            <div className="reservation-event-location">📍 {event.location}</div>
                          )}
                        </div>
                        {/* Bouton trajet solo (seulement si pas dans un groupe) */}
                        {!isInGroup && (
                          <Button
                            variant="ghost"
                            type="button"
                            className="trip-details-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenTripDetails(event, originalIndex);
                            }}
                          >
                            <MapPin size={16} />
                            Détails du trajet
                          </Button>
                        )}
                        {/* Boutons de liaison (seulement si solo et en mode édition) */}
                        {!isInGroup && isEdit && (
                          <div className="trip-link-actions">
                            {originalIndex < sortedEventIds.length - 1 && (
                              <Button
                                variant="ghost"
                                type="button"
                                className="link-next-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const nextItem = sortedEventIds[originalIndex + 1];
                                  handleLinkTrips(eventId, nextItem.eventId);
                                }}
                                title="Lier à l'événement suivant de la tournée"
                              >
                                <Link2 size={14} />
                                Lier au suivant
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              type="button"
                              className="link-event-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setLinkEventComboboxOpen(
                                  linkEventComboboxOpen === eventId ? null : eventId,
                                );
                              }}
                              title="Lier à un autre événement du calendrier"
                            >
                              <Link2 size={14} />
                              Lier à un événement
                            </Button>
                            {linkEventComboboxOpen === eventId && (
                              <div className="link-event-combobox">
                                <div className="combobox-header">Choisir un événement à lier</div>
                                <div className="combobox-list">
                                  {/* Événements déjà dans la tournée mais pas liés */}
                                  {formData.linkedEventIds
                                    .filter((eid) => eid !== eventId)
                                    .map((eid) => googleEvents.find((e) => e.id === eid))
                                    .filter(Boolean)
                                    .filter((ge) => {
                                      const geTd = tripDetails[ge.id];
                                      const geGroup = geTd?.tripGroupId || geTd?.trip_group_id;
                                      const myTd = tripDetails[eventId];
                                      const myGroup = myTd?.tripGroupId || myTd?.trip_group_id;
                                      return !(geGroup && myGroup && geGroup === myGroup);
                                    })
                                    .map((ge) => {
                                      let geTitle = ge.summary || '(Sans titre)';
                                      if (ge.affaire)
                                        geTitle = geTitle
                                          .replace(/\baf\s*\d+\b/gi, '')
                                          .trim()
                                          .replace(/\s+/g, ' ')
                                          .replace(/^\s*-\s*|\s*-\s*$/g, '')
                                          .trim();
                                      if (!geTitle) geTitle = '(Sans titre)';
                                      const geStart = ge.start?.dateTime
                                        ? new Date(ge.start.dateTime)
                                        : ge.start?.date
                                          ? new Date(ge.start.date)
                                          : null;

                                      return (
                                        <div
                                          key={ge.id}
                                          className="combobox-item combobox-item-tournee"
                                          onClick={() => {
                                            handleLinkTrips(eventId, ge.id);
                                            setLinkEventComboboxOpen(null);
                                          }}
                                          role="button"
                                          tabIndex={0}
                                          onKeyDown={(keyboardEvent) =>
                                            activateOnEnterOrSpace(keyboardEvent, () => {
                                              handleLinkTrips(eventId, ge.id);
                                              setLinkEventComboboxOpen(null);
                                            })
                                          }
                                        >
                                          <span className="combobox-date">
                                            🚐{' '}
                                            {geStart
                                              ? format(geStart, 'dd/MM', { locale: fr })
                                              : ''}
                                          </span>
                                          <span className="combobox-title">{geTitle}</span>
                                          {ge.affaire && (
                                            <span className="combobox-affaire">{ge.affaire}</span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  {/* Séparateur si les deux listes ont des éléments */}
                                  {formData.linkedEventIds.filter((eid) => eid !== eventId).length >
                                    0 &&
                                    googleEvents.filter(
                                      (ge) =>
                                        ge.id !== eventId &&
                                        !formData.linkedEventIds.includes(ge.id),
                                    ).length > 0 && (
                                      <div className="combobox-separator">Autres événements</div>
                                    )}
                                  {/* Événements du banner pas encore dans la tournée */}
                                  {googleEvents
                                    .filter(
                                      (ge) =>
                                        ge.id !== eventId &&
                                        !formData.linkedEventIds.includes(ge.id),
                                    )
                                    .slice(0, 10)
                                    .map((ge) => {
                                      const geStart = ge.start?.dateTime
                                        ? new Date(ge.start.dateTime)
                                        : ge.start?.date
                                          ? new Date(ge.start.date)
                                          : null;
                                      let geTitle = ge.summary || '(Sans titre)';
                                      if (ge.affaire)
                                        geTitle = geTitle
                                          .replace(/\baf\s*\d+\b/gi, '')
                                          .trim()
                                          .replace(/\s+/g, ' ')
                                          .replace(/^\s*-\s*|\s*-\s*$/g, '')
                                          .trim();
                                      if (!geTitle) geTitle = '(Sans titre)';

                                      return (
                                        <div
                                          key={ge.id}
                                          className="combobox-item"
                                          onClick={() => handleLinkBannerEvent(eventId, ge)}
                                          role="button"
                                          tabIndex={0}
                                          onKeyDown={(keyboardEvent) =>
                                            activateOnEnterOrSpace(keyboardEvent, () =>
                                              handleLinkBannerEvent(eventId, ge),
                                            )
                                          }
                                        >
                                          <span className="combobox-date">
                                            {geStart
                                              ? format(geStart, 'dd/MM', { locale: fr })
                                              : '—'}
                                          </span>
                                          <span className="combobox-title">{geTitle}</span>
                                          {ge.affaire && (
                                            <span className="combobox-affaire">{ge.affaire}</span>
                                          )}
                                        </div>
                                      );
                                    })}
                                </div>
                                <Button
                                  variant="ghost"
                                  type="button"
                                  className="combobox-close"
                                  onClick={() => setLinkEventComboboxOpen(null)}
                                >
                                  Fermer
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  };

                  // Rendu d'un bouton de liaison entre deux segments
                  const renderLinkButton = (lastEventId, firstEventId, key) => {
                    const td1 = tripDetails[lastEventId];
                    const td2 = tripDetails[firstEventId];
                    const g1 = td1?.tripGroupId || td1?.trip_group_id;
                    const g2 = td2?.tripGroupId || td2?.trip_group_id;
                    const areLinked = g1 && g1 === g2;

                    return (
                      <div key={key} className="trip-link-separator">
                        {areLinked ? (
                          <Button
                            variant="ghost"
                            type="button"
                            className="unlink-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleUnlinkTrip(firstEventId);
                            }}
                            title="Délier ces événements"
                          >
                            <Unlink size={14} />
                            <span className="link-label">Liés</span>
                          </Button>
                        ) : isEdit ? (
                          <Button
                            variant="ghost"
                            type="button"
                            className="link-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleLinkTrips(lastEventId, firstEventId);
                            }}
                            title="Lier les trajets de ces événements"
                          >
                            <Link2 size={14} />
                            <span className="link-label">Lier</span>
                          </Button>
                        ) : (
                          <div className="link-separator-line" />
                        )}
                      </div>
                    );
                  };

                  return (
                    <div className="linked-events-display reservation-linked-section">
                      <div className="reservation-linked-header">
                        <span>🗓️ Événements liés à cette tournée</span>
                        <span className="reservation-linked-count">
                          ({formData.linkedEventIds.length})
                        </span>
                      </div>
                      <div className="reservation-events-stack">
                        {segments.map((segment, segIdx) => {
                          const elements = [];

                          // Bouton de liaison entre segments
                          if (segIdx > 0) {
                            const prevSegment = segments[segIdx - 1];
                            const prevLastEventId =
                              prevSegment.items[prevSegment.items.length - 1].eventId;
                            const currFirstEventId = segment.items[0].eventId;
                            elements.push(
                              renderLinkButton(
                                prevLastEventId,
                                currFirstEventId,
                                `link-seg-${segIdx}`,
                              ),
                            );
                          }

                          if (segment.type === 'group') {
                            // Rendu d'un groupe lié
                            elements.push(
                              <div key={`group-${segment.groupId}`} className="trip-group-wrapper">
                                <div className="trip-group-header">
                                  <Link2 size={14} />
                                  <span>Trajets liés</span>
                                </div>
                                <div className="trip-group-cards">
                                  {segment.items.map((item, itemIdx) => (
                                    <React.Fragment key={item.eventId}>
                                      {itemIdx > 0 && (
                                        <div className="group-inner-separator">
                                          <Unlink size={12} />
                                          <Button
                                            variant="ghost"
                                            type="button"
                                            className="unlink-inner-btn"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleUnlinkTrip(item.eventId);
                                            }}
                                            title="Délier cet événement du groupe"
                                          >
                                            Délier
                                          </Button>
                                        </div>
                                      )}
                                      {renderEventCard(item, true)}
                                    </React.Fragment>
                                  ))}
                                </div>
                                <Button
                                  variant="ghost"
                                  type="button"
                                  className="trip-details-btn combined-trip-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenCombinedTripDetails(segment.items);
                                  }}
                                >
                                  <MapPin size={16} />
                                  Détails du trajet combiné ({segment.items.length} événements)
                                </Button>
                              </div>,
                            );
                          } else {
                            // Rendu d'un event solo
                            elements.push(renderEventCard(segment.items[0], false));
                          }

                          return <React.Fragment key={`seg-${segIdx}`}>{elements}</React.Fragment>;
                        })}
                      </div>
                    </div>
                  );
                })()}
            </div>
            {/* Fin de la section ÉVÉNEMENTS LIÉS */}

            {/* SECTION NOTES */}
            <FormField className="form-group" label="Notes" htmlFor="notes">
              <Textarea
                id="notes"
                name="notes"
                value={formData.notes}
                onChange={handleChange}
                placeholder="Notes supplémentaires..."
                rows="3"
              />
            </FormField>

            {/* SECTION MATÉRIEL (uniquement en édition) */}
            {isEdit && reservation?.id && (
              <>
                <Suspense
                  fallback={
                    <div className="reservation-loading-fallback">Chargement matériel...</div>
                  }
                >
                  <ReservationEquipment reservationId={reservation.id} currentUser={currentUser} />
                </Suspense>
              </>
            )}
          </fieldset>
        </form>
      </ModalBody>

      <ModalFooter className="modal-actions">
        {isEdit && currentUser?.isAdmin && (
          <Button variant="danger" type="button" onClick={onDelete}>
            <Trash2 size={18} />
            Supprimer
          </Button>
        )}
        <Button variant="ghost" onClick={isReadOnly ? onClose : handleSafeClose}>
          {isReadOnly ? 'Fermer' : 'Annuler'}
        </Button>
        {!isEdit && (
          <Button variant="success" type="submit" form="reservation-form">
            {currentUser?.isAdmin ? 'Créer' : 'Demander'}
          </Button>
        )}
        {isEdit && !isReadOnly && (isDirty || formData.isTournee) && (
          <Button variant="success" type="submit" form="reservation-form">
            Valider les modifications
          </Button>
        )}
      </ModalFooter>

      {selectedEventForTrip &&
        (() => {
          const selectedVehicle = vehicles.find((v) => v.id === formData.vehicleId);
          return (
            <TripDetailsModal
              event={selectedEventForTrip.event}
              tripDetail={tripDetails[selectedEventForTrip.event.id]}
              onSave={handleSaveTripDetails}
              onClose={() => setSelectedEventForTrip(null)}
              drivers={drivers}
              vehicle={selectedVehicle}
              nextEvent={(() => {
                const eventIds = formData.linkedEventIds || [];
                const currentIdx = selectedEventForTrip.eventIndex;
                return currentIdx < eventIds.length - 1 ? eventIds[currentIdx + 1] : null;
              })()}
              googleMapsApiKey={googleMapsApiKey}
              companyAddress={companyAddress}
              initialLocations={allLocations}
              affaires={formData.affaires}
            />
          );
        })()}

      {/* Modal trajet combiné pour les événements liés */}
      {selectedEventsForCombinedTrip &&
        (() => {
          const selectedVehicle = vehicles.find((v) => v.id === formData.vehicleId);
          // Le premier événement du groupe sert d'événement principal
          const primaryEvent = selectedEventsForCombinedTrip[0].event;

          return (
            <TripDetailsModal
              event={primaryEvent}
              tripDetail={tripDetails[primaryEvent.id]}
              onSave={handleSaveTripDetails}
              onClose={() => setSelectedEventsForCombinedTrip(null)}
              drivers={drivers}
              vehicle={selectedVehicle}
              nextEvent={
                selectedEventsForCombinedTrip.length > 1
                  ? selectedEventsForCombinedTrip[1].event
                  : null
              }
              googleMapsApiKey={googleMapsApiKey}
              companyAddress={companyAddress}
              initialLocations={allLocations}
              affaires={formData.affaires}
              combinedEvents={selectedEventsForCombinedTrip.map((item) => ({
                event: item.event,
                tripDetail: tripDetails[item.event.id],
              }))}
            />
          );
        })()}

      {isLocationDialogOpen && (
        <LocationDialog
          location={editingLocation}
          onSave={handleLocationSave}
          onClose={handleLocationDialogClose}
          companyAddress={companyAddress}
        />
      )}

      {ConfirmDialogRenderer}
    </Modal>
  );
};

export default React.memo(ReservationModal);
