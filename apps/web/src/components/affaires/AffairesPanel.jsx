import './AffairesPanel.css';

import { addMonths, endOfMonth, format, startOfMonth, subMonths } from 'date-fns';
import { fr } from 'date-fns/locale';
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Circle,
  DollarSign,
  FileText,
  Filter,
  LinkIcon,
  PackagePlus,
  Paperclip,
  Plus,
  Printer,
} from 'lucide-react';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  Checkbox,
  Divider,
  EmptyState,
  InlineAlert,
  SearchBar,
  Spinner,
  Toolbar,
  ToolbarGroup,
  Tooltip,
  useResizableColumns,
} from '@/design-system';

import { STATUS } from '../../constants';
import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import { useTableKeyboardNav } from '../../hooks/useTableKeyboardNav';
import { AFFAIRE_TYPES, getTypeInfo } from '../../utils/affaireConstants';
import { fetchAffaires } from '../../utils/affairesLoader';
import { AFFAIRE_TASK_STATES, getAffaireTaskState } from '../../utils/affaireTaskState';
import { AFFAIRE_STATUS_MAP } from '../../utils/affaireWorkflow';
import api from '../../utils/api';
import { capitalizeText } from '../../utils/dateUtils';
import { fetchGoogleEvents } from '../../utils/googleEventsCache';
import { usePrintPreview } from '../ui/PrintPreviewProvider';
import AffaireDashboard from './AffaireDashboard';
import { AffaireDetailModal, AffaireSlidePanel } from './AffaireDetailPanel';
import AffairesDateGrid from './AffairesDateGrid';
import { buildAffairesBatchHtml } from './buildAffairesBatchHtml';
import { periodShift, shiftISODate } from './datePeriodShift';

const EMPTY_TASK_STATE = getAffaireTaskState([]);

const BLBatchAnalysis = lazy(() => import('./BLBatchAnalysis'));
const BLImportModal = lazy(() => import('./BLImportModal'));

const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr + (dateStr.includes('T') ? '' : 'T00:00:00'));
    return format(d, 'dd MMM yyyy', { locale: fr });
  } catch {
    return dateStr;
  }
};

// Extraire le numéro d'affaire d'un titre d'événement Google
const extractAffaireNumber = (title) => {
  if (!title) return null;
  const match = title.match(/\baf\s*(\d+)\b/i);
  return match ? `AF${match[1]}` : null;
};

// Nettoyer le titre en retirant le numéro d'affaire
const cleanEventTitle = (title, numero) => {
  if (!title || !numero) return title || '';
  const digits = numero.replace(/^AF/i, '');
  const pattern = new RegExp(`\\s*\\baf\\s*${digits}\\b\\s*`, 'gi');
  return title.replace(pattern, ' ').trim();
};

// Calculer le statut temporel d'une affaire
const getAffaireStatus = (affaire, today) => {
  const debut = affaire.dateDebut || '';
  const fin = affaire.dateFin || affaire.dateDebut || '';
  if (!debut) return 'unknown';
  if (fin < today) return 'past';
  if (debut <= today && fin >= today) return 'active';
  return 'upcoming';
};

const AffairesPanel = ({ reservations = [], onNavigateToEntity, currentUser }) => {
  const isAdmin =
    currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.role === 'manager';
  const [dbAffaires, setDbAffaires] = useState([]);
  const [googleAffaires, setGoogleAffaires] = useState([]);
  const [googleEventIdsMap, setGoogleEventIdsMap] = useState({}); // { AF32844: ['eventId1', 'eventId2', ...] }
  const [attachmentsIndex, setAttachmentsIndex] = useState({ affaires: [], counts: {} }); // index des pièces jointes locales
  const [personnelCountsMap, setPersonnelCountsMap] = useState({}); // { AF32512: 2, AF32854: 1, ... }
  const [tasksByAffaire, setTasksByAffaire] = useState({}); // Tâches groupées par affaire
  const [isLoading, setIsLoading] = useState(true);

  // Filtres internes (anciennement dans App.jsx / Header)
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('');
  // Filtre multi-choix sur la colonne État (aucune sélection = tous les états).
  const [filterEtats, setFilterEtats] = useState(() => new Set());
  const [etatFilterOpen, setEtatFilterOpen] = useState(false);
  const [etatFilterPos, setEtatFilterPos] = useState({ top: 0, left: 0 });
  const etatFilterBtnRef = useRef(null);
  const etatFilterMenuRef = useRef(null);
  const [filterDateStart, setFilterDateStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  });
  const [filterDateEnd, setFilterDateEnd] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 6);
    return d.toISOString().slice(0, 10);
  });
  const [showArchived, setShowArchived] = useState(false);
  // Impression par lot : sélection d'affaires → un document unique.
  const [printMode, setPrintMode] = useState(false);
  const [printSelection, setPrintSelection] = useState(() => new Set());
  const printPreview = usePrintPreview();
  const [gridMode, setGridMode] = useState('week'); // 'week' | 'month' | 'year'
  const [gridAnchor, setGridAnchor] = useState(() => new Date());
  const [isLoadingGoogle, setIsLoadingGoogle] = useState(false);
  const [error, setError] = useState(null);
  const [googleError, setGoogleError] = useState(null);
  const [sortBy, setSortBy] = useState('dateDebut');
  const [sortOrder, setSortOrder] = useState('desc');
  const _googleCalendarIdRef = useRef(null);

  // Largeurs de colonnes redimensionnables (persistées en localStorage)
  const AFFAIRES_COLS = useMemo(
    () => ({
      status: 20,
      numero: 80,
      type: 100,
      etat: 96,
      dates: 200,
      client: 240,
      titre: 360,
      lieu: 240,
      bl: 26,
      orders: 30,
      icons: 50,
      tasks: 90,
      resa: 35,
      'resa-vehicle': 220,
      pers: 35,
    }),
    [],
  );
  // « État » ne descend pas sous 90 px : badge « Déchargée » (83 px) et en-tête lisibles.
  const AFFAIRES_COL_MIN_WIDTHS = useMemo(() => ({ etat: 90 }), []);
  const { widths: affaireColWidths, getResizerProps } = useResizableColumns(
    'affaires-list',
    AFFAIRES_COLS,
    AFFAIRES_COL_MIN_WIDTHS,
  );
  const colStyle = useCallback(
    (key) => {
      const w = affaireColWidths[key];
      if (!w) return undefined;
      return { flex: `0 0 ${w}px`, width: `${w}px`, maxWidth: `${w}px`, minWidth: `${w}px` };
    },
    [affaireColWidths],
  );

  // Sélection / détail affaire
  const [selectedAffaire, setSelectedAffaire] = useState(null);
  const [dialogAffaire, setDialogAffaire] = useState(null);
  const clickTimerRef = useRef(null);

  // BL Import modal
  const [showBatchAnalysis, setShowBatchAnalysis] = useState(false);
  const [showMultiImport, setShowMultiImport] = useState(false);
  const [showDashboard, _setShowDashboard] = useState(false);

  const listRef = useRef(null);

  // Charger les affaires depuis l'API (DB serveur + auto-détection réservations).
  // Sprint 2 audit state : délègue à fetchAffaires (cache IDB + fallback offline
  // factorisés avec MobileAffaires/DashboardTasksSidebar). Signature préservée :
  // lève toujours en cas d'erreur dure (sans cache disponible) pour que les
  // appelants (refresh manuel après upload, etc.) puissent réagir.
  const loadDbAffaires = useCallback(async () => {
    const { affaires, error } = await fetchAffaires();
    setDbAffaires(affaires);
    if (error && affaires.length === 0) {
      console.error('Erreur chargement affaires DB:', error);
      throw error;
    }
  }, []);

  // Charger les événements Google Calendar et en extraire les affaires
  const loadGoogleAffaires = useCallback(async () => {
    setIsLoadingGoogle(true);
    setGoogleError(null);
    try {
      // Vérifier si le Service Account Google est configuré côté serveur
      const serviceStatus = await api.getCalendarServiceStatus();
      if (!serviceStatus?.configured) {
        setGoogleAffaires([]);
        return;
      }

      // Plage large : 6 mois en arrière, 6 mois en avant
      const now = new Date();
      const timeMin = startOfMonth(subMonths(now, 6));
      const timeMax = endOfMonth(addMonths(now, 6));

      // Chargement via le cache partagé : une seule requête réseau par
      // fenêtre de 12 mois, les visites suivantes du module sont servies
      // depuis le cache (mémoire puis IndexedDB).
      const entry = await fetchGoogleEvents({
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: true,
        maxResults: 2500,
        orderBy: 'startTime',
      });

      const events = entry.events;

      // Extraire les affaires des événements
      const affaireMap = new Map(); // numeroAffaire → affaire data
      const eventIdsMap = {}; // numeroAffaire → [googleEventId, ...]

      for (const event of events) {
        const numero = extractAffaireNumber(event.summary);
        if (!numero) continue;

        // Accumuler les IDs d'événement Google par affaire
        if (!eventIdsMap[numero]) eventIdsMap[numero] = [];
        eventIdsMap[numero].push(event.id);

        const startDate =
          event.start?.date || (event.start?.dateTime ? event.start.dateTime.split('T')[0] : '');
        const endDate =
          event.end?.date || (event.end?.dateTime ? event.end.dateTime.split('T')[0] : '');
        // Pour les événements "all-day", Google donne la date de fin exclusive => reculer d'1j
        let adjustedEndDate = endDate;
        if (event.end?.date && !event.end?.dateTime && endDate) {
          const d = new Date(endDate + 'T00:00:00');
          d.setDate(d.getDate() - 1);
          adjustedEndDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        const existing = affaireMap.get(numero);
        if (existing) {
          // Fusionner : étendre la plage de dates, accumuler les events
          if (startDate && (!existing.dateDebut || startDate < existing.dateDebut))
            existing.dateDebut = startDate;
          if (adjustedEndDate && (!existing.dateFin || adjustedEndDate > existing.dateFin))
            existing.dateFin = adjustedEndDate;
          existing.googleEventCount = (existing.googleEventCount || 1) + 1;
          // Garder le client détecté si pas encore trouvé
          if (!existing.eventName && event.summary) {
            existing.eventName = cleanEventTitle(event.summary, numero);
          }
        } else {
          // Détecter le type depuis le titre de l'événement
          const titleLower = (event.summary || '').toLowerCase();
          const detectedType = /\bvente\b/.test(titleLower)
            ? 'Vente'
            : /\bpresta(?:tion)?\b/.test(titleLower)
              ? 'Prestation'
              : 'Location';
          affaireMap.set(numero, {
            id: null,
            numeroAffaire: numero,
            type: detectedType,
            client: '',
            interlocuteur: '',
            tel: '',
            fax: '',
            dateDebut: startDate,
            dateFin: adjustedEndDate || startDate,
            devis: '',
            adresseLivraison: event.location || '',
            titre: cleanEventTitle(event.summary, numero),
            description: event.description || '',
            googleEventId: event.id,
            eventName: cleanEventTitle(event.summary, numero),
            reservationCount: 0,
            vehicleCount: 0,
            personnelCount: 0,
            googleEventCount: 1,
            source: 'google',
          });
        }
      }

      setGoogleAffaires(Array.from(affaireMap.values()));
      setGoogleEventIdsMap(eventIdsMap);
    } catch (err) {
      console.error('Erreur chargement affaires Google:', err);
      setGoogleError('Impossible de charger les événements Google Calendar');
      setGoogleAffaires([]);
    } finally {
      setIsLoadingGoogle(false);
    }
  }, []);

  // Charger l'index des pièces jointes locales
  const loadAttachmentsIndex = useCallback(async () => {
    try {
      const data = await api.getAttachmentsIndex();
      setAttachmentsIndex(data || { affaires: [], counts: {} });
    } catch {
      setAttachmentsIndex({ affaires: [], counts: {} });
    }
  }, []);

  // Charger les comptages de personnel par affaire
  const loadPersonnelCounts = useCallback(async () => {
    try {
      const data = await api.getAffairesPersonnelCounts();
      setPersonnelCountsMap(data || {});
    } catch {
      setPersonnelCountsMap({});
    }
  }, []);

  // Charger les tâches groupées par affaire — endpoint dédié et léger
  // (remplace api.getTasks() sans filtre, qui renvoyait ~907 Ko de payload complet).
  const loadTaskCounts = useCallback(async () => {
    try {
      setTasksByAffaire((await api.getAffaireTaskCounts()) || {});
    } catch {
      setTasksByAffaire({});
    }
  }, []);

  // Chargement initial
  useEffect(() => {
    const loadAll = async () => {
      setIsLoading(true);
      setError(null);
      const results = await Promise.allSettled([
        loadDbAffaires(),
        loadGoogleAffaires(),
        loadAttachmentsIndex(),
        loadPersonnelCounts(),
        loadTaskCounts(),
      ]);

      if (results[0]?.status === 'rejected') {
        setError('Impossible de charger les affaires depuis le serveur');
      }
      setIsLoading(false);
    };
    loadAll();
  }, [
    loadDbAffaires,
    loadGoogleAffaires,
    loadAttachmentsIndex,
    loadPersonnelCounts,
    loadTaskCounts,
  ]);

  // Refresh automatique quand une mutation cross-module invalide les affaires
  // (ex. création/modif/suppression de réservation publiée via refreshBus depuis useAppData).
  useRefreshSubscription('affaires', loadDbAffaires);
  // Modification de tâche (planning, fiche affaire, mobile) : recharger seulement
  // les tâches liées. Les états sont recalculés sans recharger la liste des affaires.
  useRefreshSubscription('planning', loadTaskCounts);

  // [2.7] Deep link depuis Google Calendar badge → sélectionne/filtre l'affaire
  useEffect(() => {
    const handler = (e) => {
      const { affaireNum } = e.detail || {};
      if (!affaireNum) return;
      setSearchTerm(affaireNum);
    };
    window.addEventListener('emag:navigate-affaire', handler);
    return () => window.removeEventListener('emag:navigate-affaire', handler);
  }, []);

  // Fusionner les affaires : DB prend priorité, puis réservations (source: 'auto'), puis Google
  const affaires = useMemo(() => {
    const merged = new Map();

    // 1. D'abord les affaires DB (priorité max)
    for (const a of dbAffaires) {
      merged.set(a.numeroAffaire, { ...a });
    }

    // 2. Ensuite les affaires Google (compléter/ajouter)
    for (const ga of googleAffaires) {
      const existing = merged.get(ga.numeroAffaire);
      if (existing) {
        // L'affaire existe en DB — enrichir avec les infos Google manquantes
        if (!existing.adresseLivraison && ga.adresseLivraison)
          existing.adresseLivraison = ga.adresseLivraison;
        if (!existing.eventName && ga.eventName) existing.eventName = ga.eventName;
        if (!existing.titre && ga.titre) existing.titre = ga.titre;
        if (!existing.description && ga.description) existing.description = ga.description;
        // Étendre les dates si Google a une plus grande plage
        if (ga.dateDebut && (!existing.dateDebut || ga.dateDebut < existing.dateDebut))
          existing.dateDebut = ga.dateDebut;
        if (ga.dateFin && (!existing.dateFin || ga.dateFin > existing.dateFin))
          existing.dateFin = ga.dateFin;
        existing.googleEventCount = ga.googleEventCount || 1;
      } else {
        // Nouvelle affaire connue uniquement de Google
        merged.set(ga.numeroAffaire, { ...ga });
      }
    }

    return Array.from(merged.values());
  }, [dbAffaires, googleAffaires]);

  // Enrichir les affaires avec les indicateurs (event Google, pièces jointes, liens Drive)
  // + récupérer client, prestation et lieu depuis les réservations liées si manquants
  const enrichedAffaires = useMemo(() => {
    return affaires.map((a) => {
      const num = a.numeroAffaire;
      const hasGoogleEvent = !!(googleEventIdsMap[num] && googleEventIdsMap[num].length > 0);
      const localAttachmentCount = attachmentsIndex.counts?.[num] || 0;
      const eventIdSet = new Set(googleEventIdsMap[num] || []);
      let driveLinksCount = 0;
      let resaCount = 0;
      const reservationVehicleMap = new Map();
      let resaClient = '';
      let resaPrestation = '';
      let resaLieu = '';
      for (const r of reservations) {
        if (
          (r.affaire && r.affaire.toUpperCase() === num?.toUpperCase()) ||
          (r.googleEventId && eventIdSet.has(r.googleEventId))
        ) {
          resaCount++;
          const vehicleName =
            r.vehicleName ||
            r.vehicle_name ||
            r.vehicleLabel ||
            r.vehicle_label ||
            (r.vehicleId || r.vehicle_id ? `Véhicule #${r.vehicleId || r.vehicle_id}` : '');
          const vehicleRegistration =
            r.immatriculation ||
            r.registration ||
            r.vehicleRegistration ||
            r.vehicle_registration ||
            '';
          if (vehicleName || vehicleRegistration) {
            const vehicleKey = `${vehicleName}__${vehicleRegistration}`;
            if (!reservationVehicleMap.has(vehicleKey)) {
              reservationVehicleMap.set(vehicleKey, {
                name: vehicleName || 'Véhicule',
                registration: vehicleRegistration,
              });
            }
          }
          if (r.googleDriveLinks && r.googleDriveLinks.length > 0)
            driveLinksCount += r.googleDriveLinks.length;
          else if (r.googleDriveLink && r.googleDriveLink.trim()) driveLinksCount += 1;
          if (!resaClient && r.clientName) resaClient = r.clientName;
          if (!resaPrestation && r.prestationName) resaPrestation = r.prestationName;
          if (!resaLieu && r.locationName) resaLieu = r.locationName;
        }
      }
      // Mettre à jour personnelCount depuis le map backend (plus fiable que le count statique)
      const persCount = personnelCountsMap[num?.toUpperCase()] || a.personnelCount || 0;
      return {
        ...a,
        hasGoogleEvent,
        localAttachmentCount,
        driveLinksCount,
        totalPieces: localAttachmentCount + driveLinksCount,
        reservationCount: resaCount,
        reservationVehicles: Array.from(reservationVehicleMap.values()),
        personnelCount: persCount,
        client: a.client || resaClient,
        titre: a.titre || resaPrestation,
        adresseLivraison: a.adresseLivraison || resaLieu,
      };
    });
  }, [affaires, googleEventIdsMap, attachmentsIndex, reservations, personnelCountsMap]);

  // Aujourd'hui au format YYYY-MM-DD
  const today = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  // ═══ Navigation dates (anciennement dans Header) ═══
  // NB : on formate en local (pas via toISOString) pour éviter le décalage
  // d'un jour quand la date est à minuit en timezone positive (Paris UTC+1/+2).
  const fmtDateISO = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Handler appelé par le widget grille pour appliquer la sélection visuelle au filtre
  const handleGridFilterChange = useCallback((start, end) => {
    setFilterDateStart(start || '');
    setFilterDateEnd(end || '');
  }, []);

  // Navigation dans la frise (semaine / mois / année) : la sélection glisse du
  // même pas que la période affichée, pour rester dans la période active. Elle
  // garde sa durée et sa position relative (ex. 3 → 10 décembre, puis semaine
  // suivante : 10 → 17 décembre).
  const handleGridAnchorChange = useCallback(
    (nextAnchor) => {
      const prevAnchor = gridAnchor;
      setGridAnchor(nextAnchor);
      if (!filterDateStart || !filterDateEnd) return;
      const shift = periodShift(gridMode, prevAnchor, nextAnchor);
      if (!shift.days && !shift.months && !shift.years) return;
      setFilterDateStart((start) => shiftISODate(start, shift));
      setFilterDateEnd((end) => shiftISODate(end, shift));
    },
    [gridAnchor, gridMode, filterDateStart, filterDateEnd],
  );

  // Quand on change de mode dans la grille, on aligne la sélection sur la fenêtre du mode :
  // — Sem : 7 jours de la semaine (lundi → dimanche) contenant l'ancre
  // — Mois : tous les jours du mois courant
  // — Année : du 1er janvier au 31 décembre
  // Cela donne une sélection par défaut cohérente avec la vue choisie.
  const handleGridModeChange = useCallback(
    (newMode) => {
      setGridMode(newMode);
      const ref = gridAnchor || new Date();
      let start;
      let end;
      if (newMode === 'week') {
        start = new Date(ref);
        start.setHours(0, 0, 0, 0);
        const dow = start.getDay();
        const offset = dow === 0 ? -6 : 1 - dow;
        start.setDate(start.getDate() + offset);
        end = new Date(start);
        end.setDate(start.getDate() + 6);
      } else if (newMode === 'month') {
        start = new Date(ref.getFullYear(), ref.getMonth(), 1);
        end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
      } else {
        start = new Date(ref.getFullYear(), 0, 1);
        end = new Date(ref.getFullYear(), 11, 31);
      }
      setFilterDateStart(fmtDateISO(start));
      setFilterDateEnd(fmtDateISO(end));
    },
    [gridAnchor],
  );

  // États calculés une seule fois par affaire (tri + rendu).
  const affaireTaskStates = useMemo(() => {
    const states = {};
    for (const [numero, tasks] of Object.entries(tasksByAffaire)) {
      states[numero] = getAffaireTaskState(tasks);
    }
    return states;
  }, [tasksByAffaire]);

  const toggleEtatFilter = useCallback((key) => {
    setFilterEtats((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleEtatFilterMenu = useCallback(
    (e) => {
      e.stopPropagation();
      if (etatFilterOpen) {
        setEtatFilterOpen(false);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const menuWidth = 184;
      setEtatFilterPos({
        top: rect.bottom + 4,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8)),
      });
      setEtatFilterOpen(true);
    },
    [etatFilterOpen],
  );

  // Ferme le menu État au clic extérieur, avec Échap ou au défilement.
  useEffect(() => {
    if (!etatFilterOpen) return undefined;
    const handleMouseDown = (e) => {
      if (etatFilterBtnRef.current?.contains(e.target)) return;
      if (etatFilterMenuRef.current?.contains(e.target)) return;
      setEtatFilterOpen(false);
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setEtatFilterOpen(false);
    };
    const close = () => setEtatFilterOpen(false);
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [etatFilterOpen]);

  // Filtrer et trier
  const filteredAffaires = useMemo(() => {
    let result = [...enrichedAffaires];
    const _today = new Date().toISOString().slice(0, 10);
    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
    const archiveThreshold = oneWeekAgo.toISOString().slice(0, 10);

    // Seuil "création récente" : affaires créées dans les dernières 48h
    const recentCreation = new Date();
    recentCreation.setDate(recentCreation.getDate() - 2);
    const recentThreshold = recentCreation.toISOString().slice(0, 10);

    // Marquer les affaires archivées (terminées depuis + d'1 semaine)
    // Exception : les affaires créées récemment ne sont jamais archivées
    result = result.map((a) => {
      const createdDate = (a.createdAt || '').slice(0, 10);
      const isRecent = createdDate >= recentThreshold;
      const isArchived = !isRecent && a.dateFin ? a.dateFin < archiveThreshold : false;
      return { ...a, isArchived };
    });

    // Filtrer les archivées sauf si showArchived ou filtre type actif
    if (!showArchived && !filterType) {
      result = result.filter((a) => !a.isArchived);
    }
    // Filtre recherche texte
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      result = result.filter(
        (a) =>
          (a.numeroAffaire || '').toLowerCase().includes(term) ||
          (a.client || '').toLowerCase().includes(term) ||
          (a.eventName || '').toLowerCase().includes(term) ||
          (a.titre || '').toLowerCase().includes(term) ||
          (a.adresseLivraison || '').toLowerCase().includes(term),
      );
    }

    // Filtre par type
    if (filterType) {
      result = result.filter((a) => a.type === filterType);
    }

    // Filtre par état (multi-choix) : aucune sélection = tous les états.
    if (filterEtats.size > 0) {
      result = result.filter((a) => {
        const state = affaireTaskStates[a.numeroAffaire?.toUpperCase()] || EMPTY_TASK_STATE;
        return filterEtats.has(state.key);
      });
    }

    // Filtre par période : chevauchement strict [dateDebut, dateFin] ∩ [filterDateStart, filterDateEnd]
    // Les affaires sans aucune date sont toujours incluses
    // Quand un filtre de type est actif, on désactive le filtre de dates pour tout afficher
    if ((filterDateStart || filterDateEnd) && !filterType) {
      result = result.filter((a) => {
        if (!a.dateDebut && !a.dateFin) return true;
        const debut = a.dateDebut || '0000-00-00';
        const fin = a.dateFin || '9999-12-31';
        if (filterDateEnd && debut > filterDateEnd) return false;
        if (filterDateStart && fin < filterDateStart) return false;
        return true;
      });
    }

    // Tri
    result.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'dateDebut') {
        cmp = (a.dateDebut || '').localeCompare(b.dateDebut || '');
      } else if (sortBy === 'type') {
        cmp = (a.type || '').localeCompare(b.type || '');
      } else if (sortBy === 'etat') {
        const stateA = affaireTaskStates[a.numeroAffaire?.toUpperCase()] || EMPTY_TASK_STATE;
        const stateB = affaireTaskStates[b.numeroAffaire?.toUpperCase()] || EMPTY_TASK_STATE;
        cmp = stateA.order - stateB.order;
      } else if (sortBy === 'numero') {
        cmp = (a.numeroAffaire || '').localeCompare(b.numeroAffaire || '');
      } else if (sortBy === 'client') {
        cmp = (a.client || '').localeCompare(b.client || '');
      } else if (sortBy === 'titre') {
        cmp = (a.eventName || a.titre || '').localeCompare(b.eventName || b.titre || '');
      } else if (sortBy === 'lieu') {
        cmp = (a.adresseLivraison || '').localeCompare(b.adresseLivraison || '');
      } else if (sortBy === 'tasks') {
        cmp =
          (tasksByAffaire[a.numeroAffaire?.toUpperCase()]?.length || 0) -
          (tasksByAffaire[b.numeroAffaire?.toUpperCase()]?.length || 0);
      } else if (sortBy === 'resa') {
        cmp = (a.reservationCount || 0) - (b.reservationCount || 0);
      } else if (sortBy === 'pers') {
        cmp = (a.personnelCount || 0) - (b.personnelCount || 0);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });

    return result;
  }, [
    enrichedAffaires,
    searchTerm,
    filterType,
    filterEtats,
    filterDateStart,
    filterDateEnd,
    sortBy,
    sortOrder,
    showArchived,
    tasksByAffaire,
    affaireTaskStates,
  ]);

  // Si la liste devient vide, l'en-tête disparaît : ferme le menu État.
  useEffect(() => {
    if (filteredAffaires.length === 0) setEtatFilterOpen(false);
  }, [filteredAffaires.length]);

  // Navigation clavier de la liste : flèches = ligne sélectionnée, Entrée = fiche.
  const affaireKeys = useMemo(
    () => filteredAffaires.map((a) => a.id || a.numeroAffaire),
    [filteredAffaires],
  );
  const activeAffaireKey = selectedAffaire
    ? selectedAffaire.id || selectedAffaire.numeroAffaire
    : null;
  const findAffaireByKey = useCallback(
    (key) => filteredAffaires.find((a) => String(a.id || a.numeroAffaire) === String(key)) || null,
    [filteredAffaires],
  );
  const handleAffaireSelect = useCallback(
    (key) => setSelectedAffaire(findAffaireByKey(key)),
    [findAffaireByKey],
  );
  const handleAffaireActivate = useCallback(
    (key) => {
      const affaire = findAffaireByKey(key);
      if (affaire) setDialogAffaire(affaire);
    },
    [findAffaireByKey],
  );
  const affairesNav = useTableKeyboardNav({
    keys: affaireKeys,
    activeKey: activeAffaireKey,
    onSelect: handleAffaireSelect,
    onActivate: handleAffaireActivate,
    containerRef: listRef,
  });

  // Impression par lot — une affaire par page dans un document unique
  const togglePrintSelection = useCallback((key) => {
    setPrintSelection((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handlePrintSelection = useCallback(() => {
    const chosen = filteredAffaires.filter((a) => printSelection.has(a.id || a.numeroAffaire));
    const html = buildAffairesBatchHtml(chosen);
    if (!html) return;
    printPreview.showHtml(html, {
      title: `Affaires — ${chosen.length} sélectionnée(s)`,
      filename: 'affaires-selection.html',
      documentType: 'affaires-lot',
    });
    setPrintSelection(new Set());
    setPrintMode(false);
  }, [filteredAffaires, printSelection, printPreview]);

  // Scroll initial vers la première affaire active (aujourd'hui) au chargement
  const hasScrolledInitRef = useRef(false);
  useEffect(() => {
    if (
      hasScrolledInitRef.current ||
      isLoading ||
      filteredAffaires.length === 0 ||
      !listRef.current
    )
      return;
    hasScrolledInitRef.current = true;
    const firstActive =
      filteredAffaires.find((a) => getAffaireStatus(a, today) === STATUS.ACTIVE) ||
      filteredAffaires.find((a) => getAffaireStatus(a, today) === 'upcoming');
    if (!firstActive) return;
    const key = firstActive.id || firstActive.numeroAffaire;
    const row = listRef.current.querySelector(`[data-affaire-id="${CSS.escape(String(key))}"]`);
    if (row) requestAnimationFrame(() => row.scrollIntoView({ behavior: 'auto', block: 'center' }));
  }, [isLoading, filteredAffaires, today]);

  const toggleSort = (field) => {
    if (sortBy === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortOrder('asc');
    }
  };

  const hasActiveFilters =
    filterType || filterDateStart || filterDateEnd || searchTerm || filterEtats.size > 0;

  const handleRefresh = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const results = await Promise.allSettled([
        loadDbAffaires(),
        loadGoogleAffaires(),
        loadTaskCounts(),
      ]);
      if (results[0]?.status === 'rejected') {
        setError('Impossible de charger les affaires depuis le serveur');
      }
    } finally {
      setIsLoading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="affaires-panel">
        <div className="affaires-loading">
          <Spinner size="lg" />
          <p>Chargement des affaires...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="affaires-panel">
      {error && (
        <InlineAlert
          action={
            <Button variant="ghost" onClick={handleRefresh}>
              Réessayer
            </Button>
          }
        >
          {error}
        </InlineAlert>
      )}
      {googleError && <InlineAlert variant="warning">{googleError}</InlineAlert>}
      {isLoadingGoogle && (
        <div className="affaires-google-loading">
          <div className="loading-spinner small"></div>
          <span>Synchronisation Google Calendar...</span>
        </div>
      )}

      {/* Grille de navigation + sélection visuelle de la période */}
      {showDashboard && <AffaireDashboard />}
      <div className="affaires-info-bar">
        <AffairesDateGrid
          mode={gridMode}
          onModeChange={handleGridModeChange}
          anchor={gridAnchor}
          onAnchorChange={handleGridAnchorChange}
          filterStart={filterDateStart}
          filterEnd={filterDateEnd}
          onFilterChange={handleGridFilterChange}
        />
      </div>

      {/* Toolbar : recherche + filtres + navigation dates */}
      <Toolbar className="affaires-toolbar-bar" label="Navigation des affaires">
        <ToolbarGroup className="affaires-toolbar-actions" grow wrap>
          {/* Recherche */}
          <SearchBar
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Rechercher affaire..."
            size="sm"
          />

          {/* Type — sélecteur horizontal */}
          <div className="affaires-type-selector">
            <Tooltip content="Tous les types" position="bottom">
              <Button
                variant="ghost"
                className={`affaires-type-btn${!filterType ? ' active' : ''}`}
                onClick={() => setFilterType('')}
              >
                Tous
              </Button>
            </Tooltip>
            {AFFAIRE_TYPES.map((t) => (
              <Button
                variant="ghost"
                key={t.value}
                className={`affaires-type-btn${filterType === t.value ? ' active' : ''}`}
                style={filterType === t.value ? { '--type-color': t.color } : {}}
                onClick={() => setFilterType(filterType === t.value ? '' : t.value)}
                title={t.label}
              >
                <span className="affaires-type-icon">{t.icon}</span>
                <span className="affaires-type-label">{t.label}</span>
              </Button>
            ))}
          </div>

          <Divider orientation="vertical" />

          {/* Archivées */}
          <Tooltip
            content="Afficher les affaires terminées depuis plus d'une semaine"
            position="bottom"
          >
            <label className="affaires-tb-toggle">
              <Checkbox
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <span>Archivées</span>
            </label>
          </Tooltip>

          <Divider orientation="vertical" />

          {/* Boutons d'actions */}
          <Button
            variant="ghost"
            className="affaires-new-btn"
            onClick={async () => {
              try {
                const newAffaire = {
                  numeroAffaire: `AF${Date.now().toString().slice(-5)}`,
                  nom: '',
                  client: '',
                  interlocuteur: '',
                  tel: '',
                  type: 'Prestation',
                  dateDebut: format(new Date(), 'yyyy-MM-dd'),
                  dateFin: '',
                  adresseLivraison: '',
                  description: '',
                  devis: '',
                  source: 'db',
                };
                const created = await api.createOrUpdateAffaire(newAffaire);
                await loadDbAffaires();
                setDialogAffaire({ ...newAffaire, id: created.id, ...created });
              } catch (err) {
                console.error('Erreur création affaire:', err);
              }
            }}
            title="Nouvelle affaire"
          >
            <Plus size={14} />
            <span>Nouvelle affaire</span>
          </Button>
          {/* Import BL/BP unifié */}
          <Tooltip content="Importer un ou plusieurs BL / BP" position="bottom">
            <Button
              variant="ghost"
              className="affaires-tb-bl-import-btn multi-import u-gap-1"
              onClick={() => setShowMultiImport(true)}
            >
              <PackagePlus size={14} /> Import BL/BP
            </Button>
          </Tooltip>

          {/* Impression par lot : une affaire par page */}
          <Tooltip
            content={
              printMode
                ? 'Quitter la sélection'
                : 'Sélectionner des affaires à imprimer dans un même document'
            }
            position="bottom"
          >
            <Button
              variant="ghost"
              className="affaires-tb-print-btn u-gap-1"
              onClick={() => {
                setPrintMode((prev) => !prev);
                setPrintSelection(new Set());
              }}
            >
              <Printer size={14} /> {printMode ? 'Annuler' : 'Imprimer par lot'}
            </Button>
          </Tooltip>

          {printMode && (
            <Button
              variant="primary"
              disabled={printSelection.size === 0}
              onClick={handlePrintSelection}
            >
              <Printer size={14} /> Imprimer ({printSelection.size})
            </Button>
          )}

          <Divider orientation="vertical" />

          <span
            className="affaires-tb-count"
            title={`${filteredAffaires.length} affaire(s) affichée(s) sur ${enrichedAffaires.length} total`}
          >
            {filteredAffaires.length}/{enrichedAffaires.length}
          </span>
        </ToolbarGroup>
      </Toolbar>

      {/* Corps : liste + volet détail côte à côte */}
      <div className="affaires-body">
        {/* Liste des affaires */}
        <div className="affaires-list" ref={listRef} onKeyDown={affairesNav.onKeyDown}>
          {filteredAffaires.length === 0 ? (
            <EmptyState
              icon={<Briefcase size={48} strokeWidth={1} />}
              title={
                hasActiveFilters
                  ? 'Aucune affaire ne correspond aux critères'
                  : 'Aucune affaire trouvée'
              }
              action={
                filterEtats.size > 0 ? (
                  <Button variant="ghost" size="sm" onClick={() => setFilterEtats(new Set())}>
                    Effacer le filtre État
                  </Button>
                ) : null
              }
            />
          ) : (
            <>
              {/* En-tête du tableau (cliquable pour trier) */}
              <div className="affaire-table-header">
                <span className="ath-status" style={colStyle('status')}>
                  <span className="app-col-resize-handle" {...getResizerProps('status')} />
                </span>
                <span
                  className="ath-numero sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('numero')}
                  style={colStyle('numero')}
                >
                  N° Affaire{' '}
                  {sortBy === 'numero' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('numero')} />
                </span>
                <span
                  className="ath-type sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('type')}
                  style={colStyle('type')}
                >
                  Type{' '}
                  {sortBy === 'type' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('type')} />
                </span>
                <span
                  className="ath-etat sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('etat')}
                  style={colStyle('etat')}
                >
                  État{' '}
                  {sortBy === 'etat' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <Button
                    ref={etatFilterBtnRef}
                    variant="ghost"
                    size="sm"
                    iconOnly
                    className={`ath-etat-filter-btn${filterEtats.size > 0 ? ' active' : ''}`}
                    aria-label={
                      filterEtats.size > 0
                        ? `Filtrer par état (${filterEtats.size} sélectionné${filterEtats.size > 1 ? 's' : ''})`
                        : 'Filtrer par état'
                    }
                    aria-haspopup="true"
                    aria-expanded={etatFilterOpen}
                    title="Filtrer par état"
                    onClick={toggleEtatFilterMenu}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') e.stopPropagation();
                    }}
                  >
                    <Filter size={11} />
                  </Button>
                  <span className="app-col-resize-handle" {...getResizerProps('etat')} />
                </span>
                <span
                  className="ath-dates sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('dateDebut')}
                  style={colStyle('dates')}
                >
                  Période{' '}
                  {sortBy === 'dateDebut' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('dates')} />
                </span>
                <span
                  className="ath-client sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('client')}
                  style={colStyle('client')}
                >
                  Client{' '}
                  {sortBy === 'client' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('client')} />
                </span>
                <span
                  className="ath-titre sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('titre')}
                  style={colStyle('titre')}
                >
                  Titre / Événement{' '}
                  {sortBy === 'titre' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('titre')} />
                </span>
                <span
                  className="ath-lieu sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('lieu')}
                  style={colStyle('lieu')}
                >
                  Lieu{' '}
                  {sortBy === 'lieu' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('lieu')} />
                </span>
                <span className="ath-bl" style={colStyle('bl')}>
                  BL
                  <span className="app-col-resize-handle" {...getResizerProps('bl')} />
                </span>
                <span className="ath-orders" style={colStyle('orders')}>
                  Cmd
                  <span className="app-col-resize-handle" {...getResizerProps('orders')} />
                </span>
                <span className="ath-icons" style={colStyle('icons')}>
                  <span className="app-col-resize-handle" {...getResizerProps('icons')} />
                </span>
                <span
                  className="ath-tasks sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('tasks')}
                  style={colStyle('tasks')}
                >
                  Tâches{' '}
                  {sortBy === 'tasks' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('tasks')} />
                </span>
                <span
                  className="ath-resa sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('resa')}
                  style={colStyle('resa')}
                >
                  Résa{' '}
                  {sortBy === 'resa' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('resa')} />
                </span>
                <span className="ath-resa-vehicle" style={colStyle('resa-vehicle')}>
                  Véhicule
                  <span className="app-col-resize-handle" {...getResizerProps('resa-vehicle')} />
                </span>
                <span
                  className="ath-pers sortable"
                  role="columnheader"
                  tabIndex={0}
                  onClick={() => toggleSort('pers')}
                  style={colStyle('pers')}
                >
                  Pers{' '}
                  {sortBy === 'pers' && (
                    <span className="sort-arrow">{sortOrder === 'asc' ? '▲' : '▼'}</span>
                  )}
                  <span className="app-col-resize-handle" {...getResizerProps('pers')} />
                </span>
              </div>
              {etatFilterOpen && (
                <div
                  ref={etatFilterMenuRef}
                  className="etat-filter-menu"
                  style={{ top: etatFilterPos.top, left: etatFilterPos.left }}
                  role="group"
                  aria-label="Filtrer par état"
                >
                  <div className="etat-filter-menu-head">
                    <span>Filtrer par état</span>
                    {filterEtats.size > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="etat-filter-clear"
                        onClick={() => setFilterEtats(new Set())}
                      >
                        Effacer
                      </Button>
                    )}
                  </div>
                  {AFFAIRE_TASK_STATES.map((state) => (
                    <label key={state.key} className="etat-filter-option">
                      <Checkbox
                        checked={filterEtats.has(state.key)}
                        onChange={() => toggleEtatFilter(state.key)}
                      />
                      <span
                        className="ar-etat-badge etat-filter-badge u-dyn-background u-dyn-color"
                        style={{ '--u-background': state.bg, '--u-color': state.color }}
                      >
                        {state.label}
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {/* Lignes */}
              {filteredAffaires.map((affaire) => {
                const typeInfo = getTypeInfo(affaire.type);
                const status = getAffaireStatus(affaire, today);
                const taskState =
                  affaireTaskStates[affaire.numeroAffaire?.toUpperCase()] || EMPTY_TASK_STATE;
                const affaireKey = affaire.id || affaire.numeroAffaire;
                return (
                  <div
                    key={affaireKey}
                    data-affaire-id={affaireKey}
                    {...affairesNav.getRowProps(affaireKey)}
                    className={`affaire-row status-${status}${affaire.isArchived ? ' archived' : ''}${selectedAffaire && (selectedAffaire.id || selectedAffaire.numeroAffaire) === affaireKey ? ' selected' : ''}${printSelection.has(affaireKey) ? ' print-selected' : ''}`}
                    onClick={() => {
                      if (printMode) {
                        togglePrintSelection(affaireKey);
                        return;
                      }
                      clearTimeout(clickTimerRef.current);
                      clickTimerRef.current = setTimeout(() => {
                        setSelectedAffaire((prev) =>
                          prev && (prev.id || prev.numeroAffaire) === affaireKey ? null : affaire,
                        );
                      }, 200);
                    }}
                    onDoubleClick={() => {
                      clearTimeout(clickTimerRef.current);
                      setDialogAffaire(affaire);
                    }}
                  >
                    <span className="ar-status" style={colStyle('status')}>
                      {printMode ? (
                        <span
                          className="ar-print-check"
                          role="checkbox"
                          tabIndex={0}
                          aria-checked={printSelection.has(affaireKey)}
                          aria-label={`Sélectionner l'affaire ${affaire.numeroAffaire || ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePrintSelection(affaireKey);
                          }}
                        >
                          {printSelection.has(affaireKey) ? (
                            <CheckCircle2 size={15} />
                          ) : (
                            <Circle size={15} />
                          )}
                        </span>
                      ) : (
                        (() => {
                          const wfStatus = AFFAIRE_STATUS_MAP[affaire.status || 'brouillon'];
                          if (wfStatus) {
                            return (
                              <Tooltip content={wfStatus.label} position="bottom">
                                <span
                                  className={[
                                    'status-dot',
                                    wfStatus.color ? 'u-dyn-background' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ')}
                                  style={{ '--u-background': wfStatus.color }}
                                  title={wfStatus.label}
                                />
                              </Tooltip>
                            );
                          }
                          return affaire.isArchived ? (
                            <Tooltip content="Archivée" position="bottom">
                              <span className="status-dot archived" />
                            </Tooltip>
                          ) : (
                            <span
                              className={`status-dot ${status}`}
                              title={
                                status === STATUS.ACTIVE
                                  ? 'En cours'
                                  : status === 'upcoming'
                                    ? 'À venir'
                                    : 'Terminée'
                              }
                            />
                          );
                        })()
                      )}
                    </span>
                    <span className="ar-numero" style={colStyle('numero')}>
                      {affaire.numeroAffaire || '—'}
                    </span>
                    <span className="ar-type" style={colStyle('type')}>
                      <span
                        className={['affaire-type-tag', typeInfo.color ? 'u-dyn-background' : '']
                          .filter(Boolean)
                          .join(' ')}
                        style={{ '--u-background': typeInfo.color }}
                      >
                        {typeInfo.label}
                      </span>
                    </span>
                    <span className="ar-etat" style={colStyle('etat')}>
                      <span
                        className="ar-etat-badge u-dyn-background u-dyn-color"
                        style={{ '--u-background': taskState.bg, '--u-color': taskState.color }}
                        title={`État : ${taskState.label}`}
                      >
                        {taskState.label}
                      </span>
                    </span>
                    <span className="ar-dates" style={colStyle('dates')}>
                      {formatDate(affaire.dateDebut)}
                      {affaire.dateFin && affaire.dateFin !== affaire.dateDebut && (
                        <> → {formatDate(affaire.dateFin)}</>
                      )}
                    </span>
                    <span
                      className="ar-client"
                      title={affaire.client || ''}
                      style={colStyle('client')}
                    >
                      {capitalizeText(affaire.client) || '—'}
                    </span>
                    <span
                      className="ar-titre"
                      title={affaire.eventName || affaire.titre || ''}
                      style={colStyle('titre')}
                    >
                      {affaire.hasGoogleEvent && (
                        <Calendar
                          size={11}
                          className="ar-event-icon"
                          title={`${affaire.googleEventCount || 1} événement(s) Google`}
                        />
                      )}
                      {capitalizeText(affaire.eventName || affaire.titre) || '—'}
                    </span>
                    <span
                      className="ar-lieu"
                      title={affaire.adresseLivraison || ''}
                      style={colStyle('lieu')}
                    >
                      {capitalizeText(affaire.adresseLivraison) || '—'}
                    </span>
                    <span className="ar-bl" style={colStyle('bl')}>
                      {affaire.blImportCount > 0 && (
                        <span
                          className="ar-bl-dot"
                          title={`${affaire.blImportCount} BL/BP importé(s)`}
                        >
                          <FileText size={12} />
                        </span>
                      )}
                    </span>
                    <span className="ar-orders" style={colStyle('orders')}>
                      {affaire.orderCount > 0 && (
                        <span className="ar-orders-dot" title={`${affaire.orderCount} commande(s)`}>
                          <DollarSign size={12} />
                        </span>
                      )}
                    </span>
                    <span className="ar-icons" style={colStyle('icons')}>
                      {affaire.localAttachmentCount > 0 && (
                        <span
                          className="ar-icon-badge file-badge"
                          title={`${affaire.localAttachmentCount} fichier(s)`}
                        >
                          <Paperclip size={11} />
                          <span className="badge-count">{affaire.localAttachmentCount}</span>
                        </span>
                      )}
                      {affaire.driveLinksCount > 0 && (
                        <span
                          className="ar-icon-badge link-badge"
                          title={`${affaire.driveLinksCount} lien(s) Drive`}
                        >
                          <LinkIcon size={11} />
                          <span className="badge-count">{affaire.driveLinksCount}</span>
                        </span>
                      )}
                    </span>
                    <span className="ar-tasks" style={colStyle('tasks')}>
                      {(() => {
                        const tasks = tasksByAffaire[affaire.numeroAffaire?.toUpperCase()] || [];
                        if (!tasks.length) return null;
                        // Grouper par section
                        const groups = {};
                        for (const t of tasks) {
                          const s = t.section || 'manual';
                          if (!groups[s]) groups[s] = { count: 0, done: 0 };
                          groups[s].count++;
                          if (t.status === STATUS.DONE) groups[s].done++;
                        }
                        const SECTION_META = {
                          prep_locations: { e: '📦', c: STATUS_COLORS.warning, l: 'Prép. Loc' },
                          prep_prestations: { e: '🎤', c: STATUS_COLORS.info, l: 'Prép. Presta' },
                          prep_ventes: { e: '🏷️', c: STATUS_COLORS.success, l: 'Prép. Ventes' },
                          prep_installations: {
                            e: '⚙️',
                            c: ACCENT_COLORS.violet,
                            l: 'Prép. Instal.',
                          },
                          prep_tournees: { e: '🚐', c: ACCENT_COLORS.pink, l: 'Prép. Tournées' },
                          chargement: { e: '📦', c: STATUS_COLORS.warning, l: 'Chargement' },
                          depart: { e: '🚀', c: STATUS_COLORS.info, l: 'Départ' },
                          installation: { e: '🛠️', c: STATUS_COLORS.success, l: 'Installation' },
                          montage: { e: '🔩', c: ACCENT_COLORS.cyanDark, l: 'Montage' },
                          demontage: { e: '🔧', c: STATUS_COLORS.dangerDark, l: 'Démontage' },
                          courses: { e: '🚗', c: ACCENT_COLORS.violet, l: 'Courses' },
                          taches_prioritaires: {
                            e: '🔴',
                            c: STATUS_COLORS.danger,
                            l: 'Prioritaire',
                          },
                          taches_secondaires: {
                            e: '🟡',
                            c: STATUS_COLORS.warning,
                            l: 'Secondaire',
                          },
                          manual: { e: '📋', c: STATUS_COLORS.neutral, l: 'Autre' },
                          rdv: { e: '📅', c: '#059669', l: 'RDV' },
                          evenements: { e: '📌', c: STATUS_COLORS.neutral, l: 'Événement' },
                        };
                        return Object.entries(groups).map(([sec, { count, done }]) => {
                          const meta = SECTION_META[sec] || {
                            e: '📋',
                            c: STATUS_COLORS.neutral,
                            l: sec,
                          };
                          const allDone = done === count;
                          return (
                            <span
                              key={sec}
                              className={[
                                `ar-task-chip${allDone ? ' done' : ''}`,
                                'u-dyn-background u-dyn-border-color',
                                meta.c ? 'u-dyn-color' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              style={{
                                '--u-background': `${meta.c}18`,
                                '--u-color': meta.c,
                                '--u-border-color': `${meta.c}40`,
                              }}
                              title={`${meta.l}: ${done}/${count} terminée(s)`}
                            >
                              {meta.e}
                              {count > 1 && <span className="ar-task-count">×{count}</span>}
                            </span>
                          );
                        });
                      })()}
                    </span>
                    <span className="ar-resa" style={colStyle('resa')}>
                      {affaire.reservationCount || 0}
                    </span>
                    <span className="ar-resa-vehicle" style={colStyle('resa-vehicle')}>
                      {(affaire.reservationVehicles || []).length > 0 ? (
                        affaire.reservationVehicles.map((vehicle, idx) => (
                          <span
                            key={`${vehicle.name}-${vehicle.registration || 'no-reg'}-${idx}`}
                            className="ar-resa-vehicle-badge"
                            title={
                              vehicle.registration
                                ? `${vehicle.name} (${vehicle.registration})`
                                : vehicle.name
                            }
                          >
                            {vehicle.name}
                            {vehicle.registration ? ` ${vehicle.registration}` : ''}
                          </span>
                        ))
                      ) : (
                        <span className="ar-resa-vehicle-empty">—</span>
                      )}
                    </span>
                    <span className="ar-pers" style={colStyle('pers')}>
                      {affaire.personnelCount || 0}
                    </span>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Volet de détail (clic simple) */}
        <AffaireSlidePanel
          affaire={selectedAffaire}
          reservations={reservations}
          googleEventIds={
            selectedAffaire ? googleEventIdsMap[selectedAffaire.numeroAffaire] || [] : []
          }
          onClose={() => setSelectedAffaire(null)}
          onOpenDialog={(aff) => {
            setSelectedAffaire(null);
            setDialogAffaire(aff);
          }}
          onNavigateToEntity={onNavigateToEntity}
          onRefresh={handleRefresh}
          onDataChanged={(updatedAffaire) => {
            // Aligne le comportement du SlidePanel sur celui du DetailModal :
            // met à jour l'affaire sélectionnée avec la version renvoyée par le
            // save (sinon le volet garde l'ancien type/nom/etc. en mémoire),
            // puis rafraîchit la liste et les tâches.
            if (updatedAffaire) setSelectedAffaire(updatedAffaire);
            loadDbAffaires();
            loadTaskCounts();
          }}
          currentUser={currentUser}
        />
      </div>

      {/* Dialog de détail (double-clic) */}
      <AffaireDetailModal
        affaire={dialogAffaire}
        reservations={reservations}
        googleEventIds={dialogAffaire ? googleEventIdsMap[dialogAffaire.numeroAffaire] || [] : []}
        onClose={() => setDialogAffaire(null)}
        onDataChanged={(updatedAffaire) => {
          if (updatedAffaire) setDialogAffaire(updatedAffaire);
          loadDbAffaires();
          loadTaskCounts();
        }}
        onNavigateToEntity={onNavigateToEntity}
        currentUser={currentUser}
      />

      {/* FAB création rapide d'affaire */}
      {isAdmin && (
        <Button
          variant="ghost"
          className="affaire-fab-create"
          onClick={async () => {
            try {
              const newAffaire = {
                numeroAffaire: `AF${Date.now().toString().slice(-5)}`,
                nom: '',
                client: '',
                interlocuteur: '',
                tel: '',
                type: 'Prestation',
                dateDebut: format(new Date(), 'yyyy-MM-dd'),
                dateFin: '',
                adresseLivraison: '',
                description: '',
                devis: '',
                source: 'db',
              };
              const created = await api.createOrUpdateAffaire(newAffaire);
              await loadDbAffaires();
              setDialogAffaire({ ...newAffaire, id: created.id, ...created });
            } catch (err) {
              console.error('Erreur création affaire:', err);
            }
          }}
          title="Nouvelle affaire"
        >
          <Plus size={22} />
        </Button>
      )}

      {/* Batch Analysis Modal */}
      {showBatchAnalysis && (
        <Suspense fallback={null}>
          <BLBatchAnalysis onClose={() => setShowBatchAnalysis(false)} />
        </Suspense>
      )}

      {/* Multi Import Modal */}
      {showMultiImport && (
        <Suspense fallback={null}>
          <BLImportModal
            onClose={() => setShowMultiImport(false)}
            onImported={() => {
              setShowMultiImport(false);
              handleRefresh();
            }}
            defaultAffaireType={filterType}
          />
        </Suspense>
      )}
    </div>
  );
};

export default React.memo(AffairesPanel);
