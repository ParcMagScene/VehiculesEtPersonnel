import './TaskPlanningPanel.css';

import {
  Briefcase,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileDown,
  LayoutList,
  Plus,
  Settings,
  SkipForward,
} from 'lucide-react';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  DateField,
  SegmentedControl,
  Toolbar,
  ToolbarGroup,
  Tooltip,
} from '@/design-system';

import { STATUS } from '../../constants';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { safeParseDate } from '../../utils/dateUtils';
import { formatDateFr } from '../../utils/formatUtils';
import {
  invalidateModuleCache,
  loadModuleResource,
  subscribeModuleCache,
} from '../../utils/moduleCache';
import { userIsReadOnly } from '../../utils/permissions';
import { refreshBus } from '../../utils/refresh-bus';
import AddTaskModal from './AddTaskModal';
import AssociateAffaireModal from './AssociateAffaireModal';
import EventTaskModal from './EventTaskModal';
import { PLANNING_CACHE_TTL, planningCacheKey, planningRangeKey } from './planningCacheKeys';
import { usePlanningModal } from './PlanningModalContext';
import TaskEditModal from './TaskEditModal';
const TaskPDFExportModal = lazy(() => import('./TaskPDFExportModal'));
const TripDetailsModal = lazy(() => import('../vehicles/TripDetailsModal'));

// Listes partagées par l'app (cf. moduleDataNeeds.js) : identité stable quand
// le parent n'en fournit pas, pour ne pas relancer les mémos à chaque rendu.
const EMPTY_LIST = [];

/** Index des statuts d'événements, clé `type:id`. */
function buildEventStatusMap(list) {
  const map = new Map();
  (Array.isArray(list) ? list : []).forEach((s) =>
    map.set(`${s.eventType}:${s.eventId}`, s.status),
  );
  return map;
}

import useCalendarTrips from '../vehicles/useCalendarTrips';
import {
  addDays,
  extractAffaireNum,
  filterTasksAssignedToPerson,
  formatDateShort,
  getWeekDays,
  isPermanentPersonType,
  mapAffaireToSection,
  normalizeSection,
  SECTIONS,
  todayStr,
} from './planningConstants';
import { PlanningDayView, PlanningRecurringPanel } from './PlanningDayView';
import { GoogleRdvRow, IcalEventRow, MultiAssignWidget, RdvRow } from './PlanningEventRows';
import { PlanningTaskRow } from './PlanningTaskRow';
import { PlanningWeekView } from './PlanningWeekView';

// Ordre du workflow d'une affaire : préparation → chargement → départ → livraison…
const WORKFLOW_RANK = {
  prep_locations: 10,
  prep_prestations: 11,
  prep_ventes: 12,
  prep_installations: 13,
  prep_tournees: 14,
  chargement: 20,
  depart: 30,
  courses: 40,
  enlevement: 41,
  retour: 42,
  recuperation: 43,
  retrait_client: 44,
  retour_client: 45,
  installation: 50,
  montage: 60,
  demontage: 61,
  intervention: 70,
  depot: 80,
  taches_prioritaires: 90,
  taches_secondaires: 91,
  evenements: 95,
  manual: 99,
};

// ==============================================================
// TaskPlanningPanel — lean container (data + state + routing)
// ==============================================================
function TaskPlanningPanel({
  currentUser,
  refreshKey,
  googleEvents = [],
  onNavigateToEntity,
  personId = null,
  isPersonalMode = false,
  _onPersonalDataSaved = null,
  // Données déjà garanties par useAppData pour le module Planning : plus de
  // rechargement local (persons ~680 Ko, réservations ~309 Ko, véhicules).
  persons: personsProp = EMPTY_LIST,
  vehicles: vehiclesProp = EMPTY_LIST,
  reservations: reservationsProp = EMPTY_LIST,
}) {
  const { modal, openModal, closeModal } = usePlanningModal();
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const readOnly = userIsReadOnly(currentUser);
  const [_editingTask, setEditingTask] = useState(null);
  const [associateTasks, setAssociateTasks] = useState(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set());
  const [tasks, setTasks] = useState([]),
    [affaires, setAffaires] = useState([]);
  const [loading, setLoading] = useState(true),
    [selectedDate, setSelectedDate] = useState(todayStr()),
    [viewMode, setViewMode] = useState('day');
  const [expandedWeekDay, setExpandedWeekDay] = useState(null),
    [wkSplitRatio, setWkSplitRatio] = useState(50);
  const wkSplitDragging = useRef(false),
    wkSplitContentRef = useRef(null);
  const [showPdfExport, setShowPdfExport] = useState(false),
    [displayEvents, setDisplayEvents] = useState([]);
  // Véhicules/réservations viennent de useAppData ; l'état local ne sert qu'à
  // refléter une réservation créée depuis la modale d'ajout de tâche.
  const [vehicles, setVehicles] = useState(vehiclesProp),
    [reservations, setReservations] = useState(reservationsProp);

  // Trajet et étapes de livraison depuis une tâche : même panneau que le
  // calendrier des véhicules (cache, config Google Maps, sauvegarde).
  const {
    calendarTripModal,
    setCalendarTripModal,
    calendarGoogleMapsApiKey,
    calendarCompanyAddress,
    handleOpenTripFromCalendar,
    handleSaveTripFromCalendar,
  } = useCalendarTrips({
    vehicles,
    googleEvents,
    reservations,
    view: viewMode === 'week' ? 'week' : 'day',
    currentDate: selectedDate,
  });
  const [planningAssignments, setPlanningAssignments] = useState([]),
    [assigningEntity, setAssigningEntity] = useState(null);
  const [expandedRdv, setExpandedRdv] = useState(null),
    [_eventTaskModalEvent, setEventTaskModalEvent] = useState(null);
  // Les états modaux sont maintenant gérés par le contexte
  const [showRecurring, setShowRecurring] = useState(false),
    [recurringTasks, setRecurringTasks] = useState([]),
    [recurringForm, setRecurringForm] = useState(null);

  // Patch : ferme tous les autres modaux avant d’ouvrir EventTaskModal
  // Ouvre un modal de façon centralisée
  const openEventTaskModal = useCallback(
    (event, affaireTasks) => {
      openModal('event-task', { event, affaireTasks });
    },
    [openModal],
  );

  const openAddTaskModal = useCallback(() => {
    openModal('add-task', {});
  }, [openModal]);

  const openTaskEditModal = useCallback(
    (task) => {
      openModal('edit-task', { task });
    },
    [openModal],
  );

  // Remplacer tous les usages de setEventTaskModalEvent(event) par openEventTaskModal(event)
  // Sections repliées par défaut (Événements Google en tête de liste).
  const [collapsedSections, setCollapsedSections] = useState({ evenements: true });
  const toggleSectionCollapse = useCallback(
    (key) => setCollapsedSections((p) => ({ ...p, [key]: !p[key] })),
    [],
  );
  const [collapsedPastEvents, setCollapsedPastEvents] = useState(true),
    [collapsedFutureEvents, setCollapsedFutureEvents] = useState(true);
  const [_eventStatuses, setEventStatuses] = useState(new Map());
  const [icalCalendars, setIcalCalendars] = useState([]),
    [icalEvents, setIcalEvents] = useState([]);
  const [showIcalManager, setShowIcalManager] = useState(false),
    [icalForm, setIcalForm] = useState(null),
    [icalLoading, setIcalLoading] = useState(false);
  const [linkingEvent, setLinkingEvent] = useState(null),
    [linkSearchQuery, setLinkSearchQuery] = useState('');
  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const unlinkedTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          !(
            t.affaireNum ||
            t.affaire_num ||
            extractAffaireNum(t.title || '') ||
            extractAffaireNum(t.googleEventTitle || t.google_event_title || '')
          ),
      ),
    [tasks],
  );

  // Personnes actives des types permanents, filtrées comme avant localement.
  const persons = useMemo(
    () =>
      (personsProp || []).filter(
        (p) =>
          isPermanentPersonType(p.type) &&
          ![STATUS.INACTIVE, 'inactif'].includes(String(p.status || '').toLowerCase()) &&
          p.isActive !== false &&
          p.is_active !== false &&
          p.is_active !== 0,
      ),
    [personsProp],
  );

  // ═══ Data loading ═══
  const initialLoadDone = useRef(false);
  // Affectations courantes, pour re-filtrer une liste de tâches revalidée.
  const assignmentsRef = useRef([]);
  const loadTasks = useCallback(
    async (silent = false) => {
      if (!silent && !initialLoadDone.current) setLoading(true);
      try {
        const range =
          viewMode === 'week'
            ? { dateFrom: weekDays[0], dateTo: weekDays[6] }
            : { date: selectedDate };
        // Cache inter-modules : toutes les listes du planning sont servies
        // immédiatement au retour sur le module, puis revalidées en
        // arrière-plan (cf. utils/moduleCache.js). La clé inclut la période,
        // donc deux composants qui demandent la même plage partagent la
        // requête (cf. planningCacheKeys.js).
        const rangeKey = planningRangeKey(viewMode, weekDays, selectedDate);
        const [data, events, affairesData] = await Promise.all([
          loadModuleResource(planningCacheKey('tasks', rangeKey), () => api.getTasks(range), {
            ttl: PLANNING_CACHE_TTL,
          }),
          loadModuleResource(
            planningCacheKey('display-events', rangeKey),
            () => api.getDisplayEvents(range),
            { ttl: PLANNING_CACHE_TTL },
          ),
          loadModuleResource(
            planningCacheKey('affaires', rangeKey),
            () => api.getPlanningAffaires(range),
            { ttl: PLANNING_CACHE_TTL },
          ),
        ]);
        setDisplayEvents(Array.isArray(events) ? events : []);
        setAffaires(Array.isArray(affairesData) ? affairesData : []);
        let allAssignments = [];
        try {
          const [statuses, assignments] = await Promise.all([
            loadModuleResource('planning:event-statuses', () => api.getPlanningEventStatuses(), {
              ttl: PLANNING_CACHE_TTL,
            }).catch(() => []),
            loadModuleResource('planning:assignments', () => api.getPlanningAssignments(), {
              ttl: PLANNING_CACHE_TTL,
            }).catch(() => []),
          ]);
          setEventStatuses(buildEventStatusMap(statuses));
          allAssignments = Array.isArray(assignments) ? assignments : [];
          assignmentsRef.current = allAssignments;
          setPlanningAssignments(
            isPersonalMode && personId
              ? allAssignments.filter((a) => String(a.personId) === String(personId))
              : allAssignments,
          );
        } catch {
          /* ignore */
        }
        const filteredTasks =
          isPersonalMode && personId
            ? filterTasksAssignedToPerson(data, allAssignments, personId)
            : data;
        setTasks(filteredTasks);
        initialLoadDone.current = true;
      } catch {
        setTasks([]);
        setDisplayEvents([]);
        setAffaires([]);
      } finally {
        setLoading(false);
      }
    },
    [selectedDate, viewMode, weekDays, isPersonalMode, personId],
  );

  useEffect(() => {
    setSelectedTaskIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(unlinkedTasks.map((t) => String(t.id)));
      const next = new Set([...prev].filter((id) => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [unlinkedTasks]);

  const openAssociateForTask = useCallback((task) => {
    if (!task) return;
    setAssociateTasks([task]);
  }, []);

  const toggleSelectTask = useCallback((taskId) => {
    const id = String(taskId);
    setSelectedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAllUnlinked = useCallback(() => {
    setSelectedTaskIds(new Set(unlinkedTasks.map((t) => String(t.id))));
  }, [unlinkedTasks]);

  const openAssociateForSelection = useCallback(() => {
    const selected = unlinkedTasks.filter((t) => selectedTaskIds.has(String(t.id)));
    if (selected.length === 0) {
      toast.warning('Sélectionnez au moins une tâche sans affaire.');
      return;
    }
    setAssociateTasks(selected);
  }, [unlinkedTasks, selectedTaskIds, toast]);

  const handleAssociateDone = useCallback(() => {
    setAssociateTasks(null);
    setSelectionMode(false);
    setSelectedTaskIds(new Set());
    invalidateModuleCache('planning:');
    refreshBus.publish('planning');
    loadTasks(true);
  }, [loadTasks]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks, refreshKey]);

  // Revalidation en arrière-plan : une liste rafraîchie après coup met à jour
  // l'affichage sans repasser par le chargement bloquant.
  useEffect(
    () =>
      subscribeModuleCache('planning:', (next, key) => {
        const list = Array.isArray(next) ? next : [];
        if (key.startsWith('planning:tasks:')) {
          setTasks(
            isPersonalMode && personId
              ? filterTasksAssignedToPerson(list, assignmentsRef.current, personId)
              : list,
          );
        } else if (key.startsWith('planning:display-events:')) setDisplayEvents(list);
        else if (key.startsWith('planning:affaires:')) setAffaires(list);
        else if (key === 'planning:event-statuses') setEventStatuses(buildEventStatusMap(next));
        else if (key === 'planning:assignments') {
          setPlanningAssignments(
            isPersonalMode && personId
              ? list.filter((a) => String(a.personId) === String(personId))
              : list,
          );
        }
      }),
    [isPersonalMode, personId],
  );

  // Auto-refresh quand le planning change ailleurs (modals, mobile, dashboard, autres tabs).
  useRefreshSubscription(
    'planning',
    useCallback(() => {
      // Mutation ailleurs : le cache du module devient obsolète.
      invalidateModuleCache('planning:');
      loadTasks(true);
    }, [loadTasks]),
  );

  useEffect(() => {
    setVehicles(vehiclesProp);
  }, [vehiclesProp]);
  useEffect(() => {
    setReservations(reservationsProp);
  }, [reservationsProp]);

  // Relecture après création d'une réservation depuis la modale de tâche.
  const loadVehiclesAndReservations = useCallback(async () => {
    try {
      const [vehs, rezs] = await Promise.all([api.getVehicles(), api.getReservations()]);
      setVehicles(vehs || []);
      setReservations(rezs || []);
    } catch {
      /* ignore */
    }
  }, []);

  const loadIcalCalendars = useCallback(async () => {
    try {
      const res = await api.getIcalCalendars();
      setIcalCalendars(res.calendars || []);
    } catch {
      setIcalCalendars([]);
    }
  }, []);

  const loadIcalEvents = useCallback(async () => {
    setIcalLoading(true);
    try {
      const res = await api.getIcalEvents({
        dateFrom: addDays(selectedDate, -14),
        dateTo: addDays(selectedDate, 14),
      });
      setIcalEvents(
        (res.events || []).sort((a, b) => (a.start || '').localeCompare(b.start || '')),
      );
      if (res.syncErrors?.length) res.syncErrors.forEach((e) => toast.warning(`iCal: ${e}`));
    } catch {
      setIcalEvents([]);
    } finally {
      setIcalLoading(false);
    }
  }, [selectedDate, toast]);

  useEffect(() => {
    loadIcalCalendars();
  }, [loadIcalCalendars]);
  useEffect(() => {
    loadIcalEvents();
  }, [loadIcalEvents, icalCalendars]);

  const loadRecurringTasks = useCallback(async () => {
    try {
      const res = await api.getRecurringTasks();
      setRecurringTasks(res.recurringTasks || []);
    } catch {
      setRecurringTasks([]);
    }
  }, []);
  useEffect(() => {
    if (showRecurring) loadRecurringTasks();
  }, [showRecurring, loadRecurringTasks]);

  // ═══ Week-view split drag ═══
  const handleWkSplitMouseDown = useCallback((e) => {
    e.preventDefault();
    wkSplitDragging.current = true;
    wkSplitContentRef.current = e.target.closest('.wk-day-content');
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    const onMove = (e) => {
      if (!wkSplitDragging.current || !wkSplitContentRef.current) return;
      const rect = wkSplitContentRef.current.getBoundingClientRect();
      setWkSplitRatio(
        Math.round(Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100))),
      );
    };
    const onUp = () => {
      if (wkSplitDragging.current) {
        wkSplitDragging.current = false;
        wkSplitContentRef.current = null;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, []);

  // ═══ Recurring CRUD ═══
  const handleSaveRecurring = async () => {
    if (!recurringForm) return;
    if (!recurringForm.title?.trim()) {
      toast.warning('Titre requis');
      return;
    }
    const payload = {
      ...recurringForm,
      day_of_week: recurringForm.dayOfWeek,
      day_of_month: recurringForm.dayOfMonth,
    };
    try {
      if (recurringForm.id) await api.updateRecurringTask(recurringForm.id, payload);
      else await api.createRecurringTask(payload);
      refreshBus.publish('planning');
      toast.success(recurringForm.id ? 'Tâche récurrente modifiée' : 'Tâche récurrente créée');
      setRecurringForm(null);
      loadRecurringTasks();
    } catch {
      toast.error("Impossible d'enregistrer la tâche récurrente.");
    }
  };

  const handleDeleteRecurring = async (id) => {
    confirm({
      title: 'Supprimer la tâche récurrente',
      message: 'Supprimer cette tâche récurrente ?',
      onConfirm: async () => {
        try {
          await api.deleteRecurringTask(id);
          toast.success('Supprimée');
          loadRecurringTasks();
        } catch {
          toast.error('Impossible de supprimer la tâche récurrente.');
        }
      },
    });
  };

  // ═══ iCal CRUD ═══
  const handleSaveIcal = async () => {
    if (!icalForm) return;
    if (!icalForm.name?.trim() || !icalForm.url?.trim()) {
      toast.warning('Nom et URL requis');
      return;
    }
    try {
      if (icalForm.id) await api.updateIcalCalendar(icalForm.id, icalForm);
      else await api.createIcalCalendar(icalForm);
      toast.success(icalForm.id ? 'Calendrier modifié' : 'Calendrier ajouté');
      setIcalForm(null);
      await loadIcalCalendars();
      loadIcalEvents();
    } catch {
      toast.error("Impossible d'enregistrer le calendrier iCal.");
    }
  };

  const handleDeleteIcal = async (id) => {
    confirm({
      title: 'Supprimer le calendrier',
      message: 'Supprimer ce calendrier iCal ?',
      onConfirm: async () => {
        try {
          await api.deleteIcalCalendar(id);
          toast.success('Calendrier supprimé');
          await loadIcalCalendars();
          loadIcalEvents();
        } catch {
          toast.error('Impossible de supprimer le calendrier iCal.');
        }
      },
    });
  };

  // ═══ Batch actions ═══
  // handleGenerateRecurring : retiré côté UI (le bouton "Générer" a été supprimé
  // de la barre d'action). La génération est désormais déclenchée par le scheduler
  // backend (cron quotidien). L'API api.generateRecurringTasks reste disponible
  // pour usage interne / scripts.
  const handleRollover = () =>
    confirm({
      title: 'Reporter les tâches',
      message: `Reporter les tâches non terminées du ${formatDateFr(selectedDate)} au lendemain ?`,
      onConfirm: async () => {
        try {
          const r = await api.rolloverTasks(selectedDate);
          toast.success(`${r.rolled || 0} tâche(s) reportée(s)`);
          refreshBus.publish('planning');
          loadTasks(true);
        } catch {
          toast.error('Impossible de reporter les tâches.');
        }
      },
    });
  const handleClearCompleted = () => {
    confirm({
      title: 'Supprimer les tâches terminées',
      message: `Supprimer toutes les tâches terminées du ${formatDateFr(selectedDate)} du planning et du dashboard ?`,
      variant: 'danger',
      confirmLabel: 'Supprimer',
      onConfirm: async () => {
        try {
          const r = await api.clearCompletedTasks(selectedDate);
          toast.success(`${r.cleared || 0} tâche(s) terminée(s) effacée(s)`);
          refreshBus.publish('planning');
          loadTasks(true);
        } catch {
          toast.error('Impossible de supprimer les tâches terminées.');
        }
      },
    });
  };

  // ═══ Memoized data ═══
  const grouped = useMemo(() => {
    const g = {};
    Object.keys(SECTIONS).forEach((k) => {
      g[k] = [];
    });
    tasks.forEach((t) => {
      const s = normalizeSection(t.section || 'manual');
      if (!g[s]) g[s] = [];
      g[s].push(t);
    });
    return g;
  }, [tasks]);

  const linkedEventIds = useMemo(
    () =>
      new Set(
        tasks
          .filter((t) => t.display_event_id || t.displayEventId)
          .map((t) => t.display_event_id || t.displayEventId),
      ),
    [tasks],
  );
  const unlinkedEvents = useMemo(
    () => displayEvents.filter((ev) => !linkedEventIds.has(ev.id)),
    [displayEvents, linkedEventIds],
  );

  const weekGoogleEvents = useMemo(() => {
    if (!googleEvents?.length) return [];
    return googleEvents.filter((ev) =>
      weekDays.includes((ev.start?.dateTime || ev.start?.date || '').slice(0, 10)),
    );
  }, [googleEvents, weekDays]);

  const dayGoogleEvents = useMemo(() => {
    if (!googleEvents?.length) return [];
    return googleEvents.filter(
      (ev) => (ev.start?.dateTime || ev.start?.date || '').slice(0, 10) === selectedDate,
    );
  }, [googleEvents, selectedDate]);

  const processedGoogleIds = useMemo(
    () =>
      new Set(
        tasks
          .filter(
            (t) => (t.sourceType === 'google_event' || t.sourceType === 'ical_event') && t.sourceId,
          )
          .map((t) => t.sourceId),
      ),
    [tasks],
  );

  const tasksBySourceId = useMemo(() => {
    const m = new Map();
    tasks.forEach((t) => {
      if ((t.sourceType === 'google_event' || t.sourceType === 'ical_event') && t.sourceId) {
        if (!m.has(t.sourceId)) m.set(t.sourceId, []);
        m.get(t.sourceId).push(t);
      }
    });
    return m;
  }, [tasks]);

  const affaireByNum = useMemo(() => {
    const m = new Map();
    affaires.forEach((a) => {
      if (a.numeroAffaire) m.set(a.numeroAffaire.toUpperCase(), a);
    });
    return m;
  }, [affaires]);

  // Tâches du jour regroupées par affaire (2 tâches ou plus).
  const affaireGroups = useMemo(() => {
    const byAffaire = new Map();
    tasks.forEach((t) => {
      const num = String(
        t.affaireNum || t.affaire_num || extractAffaireNum(t.title || '') || '',
      ).toUpperCase();
      if (!num) return;
      if (!byAffaire.has(num)) byAffaire.set(num, []);
      byAffaire.get(num).push(t);
    });

    const rank = (t) => WORKFLOW_RANK[normalizeSection(t.section || 'manual')] ?? 99;
    const groups = [];
    byAffaire.forEach((list, num) => {
      if (list.length < 2) return;
      const affaire = affaireByNum.get(num);
      // Lieu et véhicules : affichés une seule fois, dans l'en-tête du groupe.
      const locationOf = (t) =>
        t.locationAddress || t.location_address || t.eventLocation || t.event_location || '';
      const vehicleMap = new Map();
      list.forEach((t) => {
        const reg = t.reservationVehicleReg || t.reservation_vehicle_reg || '';
        const name = t.reservationVehicleName || t.reservation_vehicle_name || '';
        const id = t.reservationVehicleId || t.reservation_vehicle_id || null;
        if (!reg && !name) return;
        const key = `${reg}|${name}`;
        if (!vehicleMap.has(key)) vehicleMap.set(key, { reg, name, id });
      });
      const location =
        [...new Set(list.map(locationOf).filter(Boolean))][0] ||
        affaire?.adresseLivraison ||
        affaire?.adresse_livraison ||
        affaire?.location ||
        '';
      groups.push({
        num,
        name: affaire?.nom || affaire?.titre || '',
        type: affaire?.type,
        location,
        vehicles: [...vehicleMap.values()],
        tasks: [...list].sort((a, b) => rank(a) - rank(b)),
      });
    });
    return groups.sort((a, b) => a.num.localeCompare(b.num));
  }, [tasks, affaireByNum]);

  const groupedTaskIds = useMemo(
    () => new Set(affaireGroups.flatMap((g) => g.tasks.map((t) => t.id))),
    [affaireGroups],
  );

  // ── Enrich affaires with linked Google events, filter duplicates ──
  const {
    enrichedAffaires,
    filteredDayGoogleEvents,
    filteredWeekGoogleEvents,
    unlinkedAffaireEvents,
  } = useMemo(() => {
    const numMap = new Map();
    affaires.forEach((a) => {
      if (a.numeroAffaire) numMap.set(a.numeroAffaire.toUpperCase(), a);
    });
    const linkedByAff = new Map();
    const unlinked = [];
    const filterLinked = (events) =>
      events.filter((ev) => {
        const match = (ev.summary || '').match(/\bAF\s*\d{4,}/i);
        if (match) {
          const num = match[0].toUpperCase().replace(/\s+/g, '');
          if (numMap.has(num)) {
            if (!linkedByAff.has(num)) linkedByAff.set(num, ev);
            return false;
          } else unlinked.push(ev);
        }
        return true;
      });
    const fDay = filterLinked(dayGoogleEvents);
    const fWeek = filterLinked(weekGoogleEvents);
    const enriched = affaires
      .filter((a) => !a.planningHidden)
      .map((a) => {
        const num = (a.numeroAffaire || '').toUpperCase();
        const gev = linkedByAff.get(num);
        if (!gev) return a;
        const startDT = gev.start?.dateTime || '',
          endDT = gev.end?.dateTime || '';
        return {
          ...a,
          _linkedGoogleEvent: gev,
          _googleTime: startDT.includes('T')
            ? safeParseDate(startDT)?.toLocaleTimeString('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
              }) || ''
            : '',
          _googleEndTime: endDT.includes('T')
            ? safeParseDate(endDT)?.toLocaleTimeString('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
              }) || ''
            : '',
          _googleLocation: gev.location || '',
          _googleId: gev.id,
        };
      });
    return {
      enrichedAffaires: enriched,
      filteredDayGoogleEvents: fDay,
      filteredWeekGoogleEvents: fWeek,
      unlinkedAffaireEvents: unlinked,
    };
  }, [affaires, dayGoogleEvents, weekGoogleEvents]);

  // ── Auto-create affaires for unlinked Google events with AF number ──
  const syncedAFRef = useRef(new Set());
  useEffect(() => {
    if (!unlinkedAffaireEvents?.length) return;
    const toSync = unlinkedAffaireEvents.filter((ev) => {
      const m = (ev.summary || '').match(/\bAF\s*\d{4,}/i);
      if (!m) return false;
      const num = m[0].toUpperCase().replace(/\s+/g, '');
      if (syncedAFRef.current.has(num)) return false;
      syncedAFRef.current.add(num);
      return true;
    });
    if (!toSync.length) return;
    (async () => {
      try {
        await api.syncGoogleEventsToAffaires(toSync);
        refreshBus.publish('planning');
        refreshBus.publish('affaires');
        await loadTasks(true);
      } catch (err) {
        console.error('[TaskPlanning] Auto-sync affaires failed:', err);
      }
    })();
  }, [unlinkedAffaireEvents, loadTasks]);

  // ── Google events post-filter ──
  const allGoogleEvents = useMemo(
    () => (viewMode === 'week' ? filteredWeekGoogleEvents : filteredDayGoogleEvents),
    [viewMode, filteredWeekGoogleEvents, filteredDayGoogleEvents],
  );
  const googleRdvEvents = useMemo(
    () => allGoogleEvents.filter((ev) => /rdv/i.test(ev.summary || '')),
    [allGoogleEvents],
  );
  const googleOtherEvents = useMemo(
    () => allGoogleEvents.filter((ev) => !/rdv/i.test(ev.summary || '')),
    [allGoogleEvents],
  );

  const mergedOtherEvents = useMemo(() => {
    const googleNorm = googleOtherEvents.map((ev) => ({
      ...ev,
      _source: 'google',
      _sortKey: ev.start?.dateTime || ev.start?.date || '',
    }));
    const dateSet = viewMode === 'week' ? new Set(weekDays) : new Set([selectedDate]);
    const icalNorm = icalEvents
      .filter((ev) => dateSet.has((ev.start || '').slice(0, 10)))
      .map((ev) => ({ ...ev, _source: 'ical', _sortKey: ev.start || '' }));
    return [...googleNorm, ...icalNorm].sort((a, b) => a._sortKey.localeCompare(b._sortKey));
  }, [googleOtherEvents, icalEvents, viewMode, selectedDate, weekDays]);

  const weekGroupedByDay = useMemo(() => {
    if (viewMode !== 'week') return null;
    const map = {};
    weekDays.forEach((d) => {
      map[d] = { tasks: [], events: [], affaires: [], googleEvents: [] };
    });
    tasks.forEach((t) => {
      if (map[t.date]) map[t.date].tasks.push(t);
    });
    unlinkedEvents.forEach((ev) => {
      if (map[ev.date]) map[ev.date].events.push(ev);
    });
    enrichedAffaires.forEach((a) => {
      const debut = a.dateDebut || a.date_debut || '',
        fin = a.dateFin || a.date_fin || '';
      weekDays.forEach((d) => {
        if (debut && debut <= d && (!fin || fin >= d)) map[d]?.affaires.push(a);
      });
    });
    filteredWeekGoogleEvents.forEach((ev) => {
      const d = (ev.start?.dateTime || ev.start?.date || '').slice(0, 10);
      if (map[d]) map[d].googleEvents.push(ev);
    });
    icalEvents.forEach((ev) => {
      const d = (ev.start || '').slice(0, 10);
      if (map[d]) map[d].googleEvents.push({ ...ev, _source: 'ical' });
    });
    return map;
  }, [
    viewMode,
    weekDays,
    tasks,
    unlinkedEvents,
    enrichedAffaires,
    filteredWeekGoogleEvents,
    icalEvents,
  ]);

  const assignmentsByEntity = useMemo(() => {
    const m = new Map();
    (planningAssignments || []).forEach((a) => {
      const k = `${a.entityType}:${a.entityId}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(a);
    });
    return m;
  }, [planningAssignments]);

  const affairesBySection = useMemo(() => {
    const g = {};
    Object.keys(SECTIONS).forEach((k) => {
      g[k] = [];
    });
    enrichedAffaires.forEach((a) => {
      const sec = mapAffaireToSection(a);
      if (!g[sec]) g[sec] = [];
      g[sec].push(a);
      if (a.titre && /rdv/i.test(a.titre)) {
        if (!g.rdv) g.rdv = [];
        g.rdv.push(a);
      }
    });
    return g;
  }, [enrichedAffaires]);

  // ═══ Action handlers ═══
  const handleToggleAssignment = useCallback(
    async (entityType, entityId, personId) => {
      try {
        const key = `${entityType}:${entityId}`;
        const found = (assignmentsByEntity.get(key) || []).find(
          (a) => String(a.personId) === String(personId),
        );
        if (found) await api.removePlanningAssignment(found.id);
        else await api.addPlanningAssignment(entityType, entityId, personId);
        const updated = await api.getPlanningAssignments();
        setPlanningAssignments(Array.isArray(updated) ? updated : []);
      } catch {
        toast.error("Impossible de mettre à jour l'affectation.");
      }
    },
    [assignmentsByEntity, toast],
  );
  const cycleStatus = useCallback(
    async (task) => {
      const next = {
        pending: 'done',
        in_progress: 'done',
        done: 'pending',
        cancelled: 'pending',
      };
      try {
        await api.updateTask(task.id, { status: next[task.status] || 'pending' });
        refreshBus.publish('planning');
        loadTasks(true);
      } catch {
        toast.error('Impossible de mettre à jour la tâche.');
      }
    },
    [loadTasks, toast],
  );
  const handleDelete = useCallback(
    (id) =>
      confirm({
        title: 'Supprimer la tâche',
        message: 'Voulez-vous supprimer cette tâche ?',
        onConfirm: async () => {
          try {
            await api.deleteTask(id);
            toast.success('Tâche supprimée');
            refreshBus.publish('planning');
            loadTasks(true);
          } catch {
            toast.error('Impossible de supprimer la tâche.');
          }
        },
      }),
    [confirm, toast, loadTasks],
  );
  const handleDeleteDisplayEvent = useCallback(
    (id) =>
      confirm({
        title: 'Retirer de la planification',
        message: "Supprimer cet événement d'affichage ?",
        onConfirm: async () => {
          try {
            await api.deleteDisplayEvent(id);
            toast.success('Événement retiré');
            refreshBus.publish('planning');
            loadTasks(true);
          } catch {
            toast.error("Impossible de retirer l'événement de la planification.");
          }
        },
      }),
    [confirm, toast, loadTasks],
  );
  const handleToggleTaskVisible = useCallback(
    async (t) => {
      try {
        await api.toggleTaskVisibility(t.id);
        refreshBus.publish('planning');
        loadTasks(true);
      } catch {
        toast.error('Impossible de modifier la visibilité de la tâche.');
      }
    },
    [loadTasks, toast],
  );
  const handleToggleDisplayEventVisible = useCallback(
    async (ev) => {
      try {
        await api.toggleDisplayEventVisibility(ev.id);
        refreshBus.publish('planning');
        loadTasks(true);
      } catch {
        toast.error("Impossible de modifier la visibilité de l'événement.");
      }
    },
    [loadTasks, toast],
  );
  const _handleCycleDisplayEventStatus = useCallback(
    async (ev) => {
      try {
        await api.cycleDisplayEventStatus(ev.id);
        refreshBus.publish('planning');
        loadTasks(true);
      } catch {
        toast.error("Impossible de mettre à jour le statut de l'événement.");
      }
    },
    [loadTasks, toast],
  );
  const _handleCycleAffaireStatus = useCallback(
    async (num) => {
      try {
        await api.cycleAffaireStatus(num);
        refreshBus.publish('planning');
        refreshBus.publish('affaires');
        loadTasks(true);
      } catch {
        toast.error("Impossible de mettre à jour le statut de l'affaire.");
      }
    },
    [loadTasks, toast],
  );
  const handleHideAffaire = useCallback(
    (a) =>
      confirm({
        title: 'Retirer de la planification',
        message: `Masquer l'affaire ${a.numeroAffaire} de la planification ?`,
        onConfirm: async () => {
          try {
            await api.hidePlanningAffaire(a.numeroAffaire);
            toast.success(`${a.numeroAffaire} retirée`);
            refreshBus.publish('planning');
            refreshBus.publish('affaires');
            loadTasks(true);
          } catch {
            toast.error('Impossible de masquer cette affaire de la planification.');
          }
        },
      }),
    [confirm, toast, loadTasks],
  );

  const handleManualLink = useCallback(
    async (event, num) => {
      try {
        const s = event.summary || '';
        await api.syncGoogleEventsToAffaires([
          { ...event, summary: s.includes(num) ? s : `${num} ${s}` },
        ]);
        syncedAFRef.current.add(num.toUpperCase());
        setLinkingEvent(null);
        setLinkSearchQuery('');
        refreshBus.publish('planning');
        refreshBus.publish('affaires');
        await loadTasks(true);
        toast.success(`Événement lié à ${num}`);
      } catch {
        toast.error("Impossible de lier l'événement à l'affaire.");
      }
    },
    [loadTasks, toast],
  );
  const openAffaireTaskModal = useCallback(
    (af, affaireTasks) => {
      if (af._linkedGoogleEvent) {
        openEventTaskModal(af._linkedGoogleEvent, affaireTasks);
        return;
      }
      openEventTaskModal(
        {
          id: `affaire-${af.id || af.numeroAffaire}`,
          summary: `${af.type || ''} ${af.numeroAffaire}${af.client ? ' — ' + af.client : ''}`,
          start: { date: af.dateDebut || af.date_debut || '' },
          end: { date: af.dateFin || af.date_fin || '' },
          location: af.adresseLivraison || '',
          description: af.titre || af.description || '',
          // Tâche liée à l'affaire : ce n'est pas un événement de calendrier.
          _affaire: String(af.id || ''),
          clientName: af.client || '',
        },
        affaireTasks,
      );
    },
    [openEventTaskModal],
  );

  // Bouton « Tâches » de l'en-tête de groupe (vue jour) : ouvre le modal de
  // planification des étapes de l'affaire, ancre sur le jour ouvert.
  const openAffaireTasksFromGroup = useCallback(
    (group) => {
      const affaire = affaireByNum.get(group.num) || {};
      openAffaireTaskModal(
        {
          ...affaire,
          numeroAffaire: group.num,
          type: affaire.type || group.type,
          client: affaire.client || group.name,
          dateDebut: selectedDate,
        },
        group.tasks,
      );
    },
    [affaireByNum, openAffaireTaskModal, selectedDate],
  );
  const icalToGoogleLike = useCallback((ev) => {
    const s = ev.start || '',
      e = ev.end || '';
    return {
      id: ev.id,
      summary: ev.summary || 'Événement',
      start: s.includes('T') ? { dateTime: s } : { date: s },
      end: e.includes('T') ? { dateTime: e } : { date: e },
      location: ev.location || '',
      description: ev.description || '',
      _ical: true,
      _calendarName: ev.calendarName,
      _calendarColor: ev.calendarColor,
    };
  }, []);

  // ═══ Render wrappers (delegate to extracted components) ═══
  const renderMultiAssign = useCallback(
    (entityType, entityId) => (
      <MultiAssignWidget
        entityType={entityType}
        entityId={entityId}
        assignmentsByEntity={assignmentsByEntity}
        assigningEntity={assigningEntity}
        setAssigningEntity={setAssigningEntity}
        onToggleAssignment={handleToggleAssignment}
        persons={persons}
      />
    ),
    [assignmentsByEntity, assigningEntity, handleToggleAssignment, persons],
  );

  // Retrouve la réservation de véhicule d'une tâche : lien direct, sinon par
  // numéro d'affaire (une réservation peut porter plusieurs affaires).
  const findTaskReservation = useCallback(
    (task) => {
      const reservationId = task.reservation_id || task.reservationId;
      if (reservationId) {
        const direct = (reservations || []).find((r) => String(r.id) === String(reservationId));
        if (direct) return direct;
      }
      const affaireNum =
        task.affaireNum || task.affaire_num || extractAffaireNum(task.title || '') || '';
      if (!affaireNum) return null;
      const wanted = String(affaireNum).toUpperCase();
      const taskDate = task.date || selectedDate;
      const candidates = (reservations || []).filter((r) => {
        const liste =
          Array.isArray(r.affaires) && r.affaires.length > 0
            ? r.affaires
            : r.affaire
              ? [r.affaire]
              : [];
        return liste.some((num) => String(num).toUpperCase() === wanted);
      });
      // Seule une réservation qui couvre la date de la tâche est acceptée.
      return (
        candidates.find((r) => {
          const start = r.startDate || r.date || '';
          const end = r.endDate || start;
          return taskDate && start <= taskDate && end >= taskDate;
        }) || null
      );
    },
    [reservations, selectedDate],
  );

  // Ouvre le trajet de la tâche. Sans réservation, `vehicleId` permet de la
  // créer pour la date et l'affaire de la tâche, puis de la lier.
  const handleOpenTaskTrip = useCallback(
    async (task, vehicleId = '') => {
      let reservation = findTaskReservation(task);

      if (!reservation && vehicleId) {
        const date = task.date || selectedDate;
        const affaireNum = task.affaireNum || task.affaire_num || '';
        const startPeriod = task.period === 'PM' ? 'PM' : 'AM';
        try {
          const created = await api.createReservation({
            id: `${Date.now()}.${Math.random()}`,
            vehicleId,
            date,
            period: startPeriod,
            endDate: date,
            endPeriod: 'PM',
            affaire: affaireNum,
            affaires: affaireNum ? [affaireNum] : [],
            clientName: task.clientName || task.client_name || '',
            prestationName: task.title || '',
            notes: '',
          });
          reservation = created;
          try {
            await api.updateTask(task.id, { reservation_id: created.id });
          } catch (linkError) {
            // Le trajet reste utilisable, mais la tâche n'est pas liée : le dire.
            console.error('Lien tâche ↔ réservation impossible:', linkError);
            toast.error('Réservation créée, mais le lien avec la tâche a échoué.');
          }
          setReservations((prev) => [...prev, created]);
          toast.success('Réservation créée et liée à la tâche.');
          loadTasks(true);
        } catch (error) {
          console.error('Création réservation depuis la tâche impossible:', error);
          toast.error('Impossible de créer la réservation du véhicule.');
          return;
        }
      }

      if (!reservation) {
        toast.info('Aucune réservation de véhicule liée à cette tâche.');
        return;
      }

      const sourceType = task.sourceType || task.source_type || '';
      const eventId =
        sourceType === 'google_event'
          ? task.sourceId || task.source_id
          : `reservation:${reservation.id}`;
      await handleOpenTripFromCalendar(reservation, [eventId], 'simple');
    },
    [
      findTaskReservation,
      handleOpenTripFromCalendar,
      loadTasks,
      selectedDate,
      setReservations,
      toast,
    ],
  );

  const renderTaskRow = useCallback(
    (task, options) => (
      <PlanningTaskRow
        key={task.id}
        task={task}
        affaireByNum={affaireByNum}
        inAffaireGroup={!!options?.inAffaireGroup}
        onNavigateToEntity={onNavigateToEntity}
        onCycleStatus={cycleStatus}
        onEdit={openTaskEditModal}
        onOpenTrip={handleOpenTaskTrip}
        renderMultiAssign={renderMultiAssign}
        canAssociate={!readOnly}
        selectable={selectionMode}
        selected={selectedTaskIds.has(String(task.id))}
        onToggleSelect={toggleSelectTask}
        onAssociateAffaire={openAssociateForTask}
      />
    ),
    [
      affaireByNum,
      onNavigateToEntity,
      cycleStatus,
      openTaskEditModal,
      handleOpenTaskTrip,
      renderMultiAssign,
      readOnly,
      selectionMode,
      selectedTaskIds,
      toggleSelectTask,
      openAssociateForTask,
    ],
  );

  const renderGoogleRdvRow = useCallback(
    (event) => (
      <GoogleRdvRow
        key={`gcal-rdv-${event.id}`}
        event={event}
        affaireByNum={affaireByNum}
        processedGoogleIds={processedGoogleIds}
        tasksBySourceId={tasksBySourceId}
        onNavigateToEntity={onNavigateToEntity}
        onOpenEventTaskModal={openEventTaskModal}
        linkingEvent={linkingEvent}
        setLinkingEvent={setLinkingEvent}
        linkSearchQuery={linkSearchQuery}
        setLinkSearchQuery={setLinkSearchQuery}
        affaires={affaires}
        onManualLink={handleManualLink}
        selectedDate={selectedDate}
      />
    ),
    [
      affaireByNum,
      processedGoogleIds,
      tasksBySourceId,
      onNavigateToEntity,
      openEventTaskModal,
      linkingEvent,
      linkSearchQuery,
      affaires,
      handleManualLink,
      selectedDate,
    ],
  );

  const renderRdvRow = useCallback(
    (affaire) => (
      <RdvRow
        key={`rdv-${affaire.numeroAffaire}`}
        affaire={affaire}
        expandedRdv={expandedRdv}
        setExpandedRdv={setExpandedRdv}
        onNavigateToEntity={onNavigateToEntity}
        onOpenAffaireTaskModal={openAffaireTaskModal}
        onHideAffaire={handleHideAffaire}
      />
    ),
    [expandedRdv, onNavigateToEntity, openAffaireTaskModal, handleHideAffaire],
  );

  const renderIcalEventRow = useCallback(
    (event) => (
      <IcalEventRow
        key={`ical-${event.id}-${event.start || ''}`}
        event={event}
        affaireByNum={affaireByNum}
        processedGoogleIds={processedGoogleIds}
        tasksBySourceId={tasksBySourceId}
        onNavigateToEntity={onNavigateToEntity}
        onOpenEventTaskModal={openEventTaskModal}
        linkingEvent={linkingEvent}
        setLinkingEvent={setLinkingEvent}
        linkSearchQuery={linkSearchQuery}
        setLinkSearchQuery={setLinkSearchQuery}
        affaires={affaires}
        onManualLink={handleManualLink}
        selectedDate={selectedDate}
        icalToGoogleLike={icalToGoogleLike}
      />
    ),
    [
      affaireByNum,
      processedGoogleIds,
      tasksBySourceId,
      onNavigateToEntity,
      openEventTaskModal,
      linkingEvent,
      linkSearchQuery,
      affaires,
      handleManualLink,
      selectedDate,
      icalToGoogleLike,
    ],
  );

  const totalTasks = tasks.length;
  const doneTasks = tasks.filter((t) => t.status === STATUS.DONE).length;

  // ═══ JSX ═══
  return (
    <div className="task-planning-panel">
      {/* ── Toolbar ── */}
      <Toolbar variant="three-zone" label="Navigation du planning des tâches">
        <ToolbarGroup className="tp-toolbar-left">
          <SegmentedControl
            label="Vue du planning des tâches"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'day', label: 'Jour', icon: LayoutList, title: 'Vue jour' },
              { value: 'week', label: 'Semaine', icon: CalendarDays, title: 'Vue semaine' },
            ]}
          />
          {totalTasks > 0 && (
            <span className="u-text-secondary tp-progress-mini">
              {doneTasks}/{totalTasks} terminée{doneTasks > 1 ? 's' : ''}
            </span>
          )}
        </ToolbarGroup>
        <ToolbarGroup align="center" className="tp-toolbar-date" aria-label="Navigation par date">
          <div className="tp-date-nav">
            <Button
              variant="ghost"
              className="tp-nav-arrow"
              aria-label={viewMode === 'week' ? 'Semaine précédente' : 'Jour précédent'}
              title={viewMode === 'week' ? 'Semaine précédente' : 'Jour précédent'}
              onClick={() => setSelectedDate((d) => addDays(d, viewMode === 'week' ? -7 : -1))}
            >
              <ChevronLeft size={16} />
            </Button>
            <Button
              variant="ghost"
              className="tp-today-btn"
              onClick={() => setSelectedDate(todayStr())}
            >
              <CalendarDays size={15} /> Aujourd'hui
            </Button>
            <Button
              variant="ghost"
              className="tp-nav-arrow"
              aria-label={viewMode === 'week' ? 'Semaine suivante' : 'Jour suivant'}
              title={viewMode === 'week' ? 'Semaine suivante' : 'Jour suivant'}
              onClick={() => setSelectedDate((d) => addDays(d, viewMode === 'week' ? 7 : 1))}
            >
              <ChevronRight size={16} />
            </Button>
            {viewMode === 'week' && (
              <span className="tp-current-date" aria-live="polite">
                {`${formatDateShort(weekDays[0])} → ${formatDateShort(weekDays[6])}`}
              </span>
            )}
            <Tooltip content="Choisir une date" position="bottom">
              <DateField
                className="tp-datefield"
                value={selectedDate}
                onChange={(v) => {
                  if (v) setSelectedDate(v);
                }}
                ariaLabel="Choisir une date"
                clearable={false}
              />
            </Tooltip>
          </div>
        </ToolbarGroup>
        <ToolbarGroup align="end" className="tp-toolbar-right">
          <Tooltip content="Reporter les tâches non terminées au lendemain" position="bottom">
            <Button variant="secondary" className="btn-toolbar-action" onClick={handleRollover}>
              <SkipForward size={16} /> Reporter
            </Button>
          </Tooltip>
          <Tooltip
            content="Effacer les tâches terminées du planning et du dashboard"
            position="bottom"
          >
            <Button
              variant="secondary"
              className="btn-toolbar-action btn-clear-done"
              onClick={handleClearCompleted}
              disabled={doneTasks === 0}
            >
              <CheckCheck size={16} /> Effacer terminées
            </Button>
          </Tooltip>
          {/* Bouton "Générer" supprimé : la génération automatique des tâches récurrentes
              s'effectue désormais via le scheduler backend (cron quotidien). Le bouton
              "Récurrentes" ci-dessous reste pour gérer les modèles. */}
          <Tooltip content="Gérer les tâches récurrentes" position="bottom">
            <Button
              variant={showRecurring ? 'primary' : 'secondary'}
              className={`btn-toolbar-action ${showRecurring ? 'active' : ''}`}
              onClick={() => setShowRecurring((v) => !v)}
            >
              <Settings size={16} /> Récurrentes
            </Button>
          </Tooltip>
          {!readOnly && (
            <Tooltip content="Associer une affaire aux tâches sans affaire" position="bottom">
              <Button
                variant={selectionMode ? 'primary' : 'secondary'}
                className={`btn-toolbar-action ${selectionMode ? 'active' : ''}`}
                onClick={() => {
                  setSelectionMode((v) => !v);
                  setSelectedTaskIds(new Set());
                }}
              >
                <Briefcase size={16} /> Associer
              </Button>
            </Tooltip>
          )}
          <Tooltip content="Exporter la fiche de tâches en PDF" position="bottom">
            <Button
              variant="secondary"
              className="btn-export-pdf"
              onClick={() => setShowPdfExport(true)}
            >
              <FileDown size={16} /> PDF
            </Button>
          </Tooltip>
          <Tooltip content="Ajouter une nouvelle tâche" position="bottom">
            <Button variant="primary" className="btn-toolbar-action" onClick={openAddTaskModal}>
              <Plus size={16} /> Nouvelle tâche
            </Button>
          </Tooltip>
        </ToolbarGroup>
      </Toolbar>

      {selectionMode && (
        <div className="tp-associate-bar">
          <span className="tp-associate-hint">
            <Briefcase size={14} /> Sélectionnez les tâches sans affaire à associer.
          </span>
          <span className="tp-associate-count">{selectedTaskIds.size} sélectionnée(s)</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={selectAllUnlinked}
            disabled={unlinkedTasks.length === 0}
          >
            Tout sélectionner
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelectionMode(false);
              setSelectedTaskIds(new Set());
            }}
          >
            Annuler
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={openAssociateForSelection}
            disabled={selectedTaskIds.size === 0}
          >
            Associer ({selectedTaskIds.size})
          </Button>
        </div>
      )}

      {/* ── Recurring Panel ── */}
      {showRecurring && (
        <PlanningRecurringPanel
          recurringTasks={recurringTasks}
          recurringForm={recurringForm}
          setRecurringForm={setRecurringForm}
          onSave={handleSaveRecurring}
          onDelete={handleDeleteRecurring}
        />
      )}

      {/* ── Content: loading / week / day ── */}
      {loading ? (
        <div className="sections-container">
          <div className="empty-state">
            <ClipboardList size={48} />
            <p>Chargement…</p>
          </div>
        </div>
      ) : viewMode === 'week' ? (
        <PlanningWeekView
          weekDays={weekDays}
          weekGroupedByDay={weekGroupedByDay}
          expandedWeekDay={expandedWeekDay}
          setExpandedWeekDay={setExpandedWeekDay}
          wkSplitRatio={wkSplitRatio}
          onSplitMouseDown={handleWkSplitMouseDown}
          setSelectedDate={setSelectedDate}
          renderTaskRow={renderTaskRow}
          affaireByNum={affaireByNum}
          processedGoogleIds={processedGoogleIds}
          onNavigateToEntity={onNavigateToEntity}
          onCycleStatus={cycleStatus}
          onEdit={setEditingTask}
          onDelete={handleDelete}
          onToggleTaskVisible={handleToggleTaskVisible}
          onToggleDisplayEventVisible={handleToggleDisplayEventVisible}
          onDeleteDisplayEvent={handleDeleteDisplayEvent}
          onOpenAffaireTaskModal={openAffaireTaskModal}
          onOpenEventTaskModal={setEventTaskModalEvent}
          onHideAffaire={handleHideAffaire}
          onAssociateAffaire={openAssociateForTask}
          canAssociate={!readOnly}
        />
      ) : (
        <PlanningDayView
          grouped={grouped}
          affaireGroups={affaireGroups}
          onNavigateToEntity={onNavigateToEntity}
          groupedTaskIds={groupedTaskIds}
          onOpenAffaireTasks={openAffaireTasksFromGroup}
          affairesBySection={affairesBySection}
          googleRdvEvents={googleRdvEvents}
          mergedOtherEvents={mergedOtherEvents}
          renderTaskRow={renderTaskRow}
          renderGoogleRdvRow={renderGoogleRdvRow}
          renderRdvRow={renderRdvRow}
          renderIcalEventRow={renderIcalEventRow}
          collapsedSections={collapsedSections}
          toggleSectionCollapse={toggleSectionCollapse}
          collapsedPastEvents={collapsedPastEvents}
          setCollapsedPastEvents={setCollapsedPastEvents}
          collapsedFutureEvents={collapsedFutureEvents}
          setCollapsedFutureEvents={setCollapsedFutureEvents}
          selectedDate={selectedDate}
          icalCalendars={icalCalendars}
          icalLoading={icalLoading}
          showIcalManager={showIcalManager}
          setShowIcalManager={setShowIcalManager}
          icalForm={icalForm}
          setIcalForm={setIcalForm}
          onSaveIcal={handleSaveIcal}
          onDeleteIcal={handleDeleteIcal}
          onRefreshIcal={() => {
            loadIcalCalendars();
            loadIcalEvents();
          }}
        />
      )}

      {/* ── Modals ── */}
      {ConfirmDialogRenderer}
      {calendarTripModal && (
        <Suspense fallback={null}>
          <TripDetailsModal
            event={calendarTripModal.event}
            tripDetail={calendarTripModal.tripDetail}
            onSave={handleSaveTripFromCalendar}
            onClose={() => setCalendarTripModal(null)}
            drivers={[]}
            persons={personsProp}
            vehicle={calendarTripModal.vehicle}
            googleMapsApiKey={calendarGoogleMapsApiKey}
            companyAddress={calendarCompanyAddress}
            affaires={calendarTripModal.affaires}
          />
        </Suspense>
      )}
      {showPdfExport && (
        <Suspense fallback={null}>
          <TaskPDFExportModal
            date={selectedDate}
            dateFrom={viewMode === 'week' ? weekDays[0] : selectedDate}
            dateTo={viewMode === 'week' ? weekDays[4] : selectedDate}
            tasks={tasks}
            affaires={affaires}
            displayEvents={displayEvents}
            googleRdvEvents={googleRdvEvents}
            planningAssignments={planningAssignments}
            persons={persons}
            onClose={() => setShowPdfExport(false)}
          />
        </Suspense>
      )}
      {associateTasks && associateTasks.length > 0 && (
        <AssociateAffaireModal
          tasks={associateTasks}
          onClose={() => setAssociateTasks(null)}
          onDone={handleAssociateDone}
        />
      )}
      {/* Gestion centralisée des modals */}
      {modal?.type === 'event-task' && (
        <EventTaskModal
          event={modal.props.event}
          affaireTasks={modal.props.affaireTasks || []}
          existingTasks={tasks.filter(
            (t) =>
              (t.sourceType === 'google_event' || t.sourceType === 'ical_event') &&
              t.sourceId === modal.props.event.id,
          )}
          onSave={(taskDate) => {
            closeModal();
            if (taskDate && taskDate !== selectedDate) setSelectedDate(taskDate);
            else loadTasks(true);
          }}
          onDelete={() => {
            closeModal();
            loadTasks(true);
          }}
          onClose={closeModal}
        />
      )}
      {modal?.type === 'edit-task' && (
        <TaskEditModal
          task={modal.props.task}
          persons={persons}
          googleEvents={googleEvents}
          vehicles={vehicles}
          reservations={reservations}
          onDelete={handleDelete}
          onToggleVisible={handleToggleTaskVisible}
          onOpenTrip={handleOpenTaskTrip}
          onSave={() => {
            closeModal();
            loadTasks(true);
          }}
          onClose={closeModal}
        />
      )}
      {modal?.type === 'add-task' && (
        <AddTaskModal
          isOpen={true}
          onClose={closeModal}
          selectedDate={selectedDate}
          persons={persons}
          affaires={affaires}
          googleEvents={dayGoogleEvents}
          icalEvents={icalEvents}
          vehicles={vehicles}
          reservations={reservations}
          onTaskCreated={() => {
            closeModal();
            loadTasks(true);
          }}
          loadVehiclesAndReservations={loadVehiclesAndReservations}
        />
      )}
    </div>
  );
}

export default React.memo(TaskPlanningPanel);
