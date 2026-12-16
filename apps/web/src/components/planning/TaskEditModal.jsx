import './TaskEditModal.css';

/* eslint-disable no-misleading-character-class */
import {
  Briefcase,
  Calendar,
  Check,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  GitMerge,
  Link2,
  Loader,
  MapPin,
  Save,
  Search,
  Trash2,
  Truck,
  Unlink,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  DateField,
  EntityCombobox,
  FormField,
  Input,
  ModalLayout,
  Select,
  Textarea,
} from '@/design-system';

import useAffaireOperations from '../../hooks/useAffaireOperations';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useDirtyForm } from '../../hooks/useDirtyForm';
import usePersonnelFavorites from '../../hooks/usePersonnelFavorites';
import useTaskLocationDefault from '../../hooks/useTaskLocationDefault';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { toThumbUrl } from '../../utils/photoThumb';
import { refreshBus } from '../../utils/refresh-bus';
import {
  dayReservationsWithConflict,
  taskRange as computeTaskRange,
} from '../../utils/reservationConflict';
import { getVehicleAvatar } from '../../utils/vehicleAvatars';
import AddressAutocomplete from '../AddressAutocomplete';
import AffaireBadge from '../AffaireBadge';

const SECTIONS = {
  rdv: 'Rendez-vous',
  taches_prioritaires: 'Tâches Prioritaires',
  courses: 'Courses',
  prep_locations: 'Préparations Locations',
  prep_prestations: 'Préparations Prestations',
  prep_ventes: 'Préparations Ventes',
  prep_installations: 'Préparations Installations',
  chargement: 'Chargement',
  depart: 'Départ',
  enlevement: 'Enlèvement',
  retour: 'Retour',
  recuperation: 'Récupération',
  retrait_client: 'Retrait Client',
  retour_client: 'Retour Client',
  installation: 'Installation',
  montage: 'Montage',
  demontage: 'Démontage',
  intervention: 'Intervention',
  depot: 'Dépôt',
  prep_tournees: 'Préparations Tournées',
  evenements: 'Autres Événements',
  taches_secondaires: 'Tâches Secondaires',
  manual: 'Autres',
};

// Sections aliasées vers "courses"
const COURSE_SECTIONS = new Set([
  'courses',
  'enlevement',
  'retour',
  'recuperation',
  'retrait_client',
  'retour_client',
]);

const COURSE_PREFIXES = {
  livraison: '🚚 Livraison',
  enlevement: '📦 Enlèvement',
  retour: '↩️ Retour',
  recuperation: '📥 Récupération',
  retrait_client: '📤 Retrait Client',
  retour_client: '📥 Retour Client',
};

const detectCourseType = (task) => {
  const bySection = {
    enlevement: 'enlevement',
    retour: 'retour',
    recuperation: 'recuperation',
    retrait_client: 'retrait_client',
    retour_client: 'retour_client',
  };
  if (bySection[task.section]) return bySection[task.section];

  const evType = task.eventType || task.event_type;
  if (evType && COURSE_PREFIXES[evType]) return evType;

  const raw = task.title || '';
  const match = raw.match(
    /^(?:[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*)?(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour)\b/iu,
  );
  if (!match) return null;
  const normalized = match[1]
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const map = {
    livraison: 'livraison',
    recuperation: 'recuperation',
    enlevement: 'enlevement',
    retour: 'retour',
    'retrait client': 'retrait_client',
    'retour client': 'retour_client',
  };
  return map[normalized] || null;
};

// Initialise le titre dans la modale d'édition :
// retire emoji + préfixe opérationnel + suffixe " — googleEventTitle" pour toutes les sections.
const initTitle = (task) => {
  const raw = task.title || '';
  const googleTitle = task.googleEventTitle || task.google_event_title || '';

  // 1. Retirer le préfixe emoji
  // eslint-disable-next-line no-misleading-character-class
  let t = raw
    .replace(
      /^[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*/u,
      '',
    )
    .trim();

  // 2. Retirer le label de section opérationnel
  t = t
    .replace(
      /^(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour|Pr(?:e|é)paration|Preparation|Chargement|D(?:e|é)part|Installation|Montage|D(?:e|é)montage|Demontage|Intervention)\s*[—–\-:]?\s*/iu,
      '',
    )
    .trim();

  // 3. Retirer le suffixe " — googleEventTitle" si identique
  if (googleTitle) {
    const sep = ' — ';
    const idx = t.indexOf(sep);
    if (idx >= 0) {
      const suffix = t.slice(idx + sep.length).trim();
      if (suffix.toLowerCase() === googleTitle.trim().toLowerCase()) {
        t = t.slice(0, idx).trim();
      }
    }
  }

  return t || raw;
};

// Période d'une réservation : dates si elle dure plusieurs jours.
const reservationPeriodLabel = (r) => {
  const start = r.startDate || r.date || '';
  const end = r.endDate || start;
  const frDate = (d) => String(d).split('-').reverse().join('/');
  if (start && end && start !== end) return `du ${frDate(start)} au ${frDate(end)}`;
  return `${r.startPeriod || 'AM'} → ${r.endPeriod || 'PM'}`;
};

// Miniature du véhicule : photo si elle existe, sinon l'avatar du type.
function VehicleThumb({ photo, type, name }) {
  const [broken, setBroken] = useState(false);
  const src = photo && !broken ? toThumbUrl(`/Photos/${photo}`, 80) : getVehicleAvatar(type);
  return (
    <img
      className="tem-vh-thumb"
      src={src}
      alt={name ? `Véhicule ${name}` : ''}
      loading="lazy"
      onError={() => setBroken(true)}
    />
  );
}

// Ligne cliquable d'une liste de véhicules.
function VehicleOption({ photo, type, name, registration, meta, warn, selected, onSelect }) {
  return (
    // Ligne de liste (role=option) : un <Button> du design system n'en porte pas la sémantique.
    // eslint-disable-next-line react/forbid-elements
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={`tem-vh-item${selected ? ' is-selected' : ''}${warn ? ' is-warn' : ''}`}
      onClick={onSelect}
    >
      <VehicleThumb photo={photo} type={type} name={name} />
      <span className="tem-vh-body">
        <span className="tem-vh-title">
          {name || 'Véhicule'}
          {registration && <span className="tem-vh-reg">{registration}</span>}
        </span>
        {meta && <span className="tem-vh-meta">{meta}</span>}
        {warn && <span className="tem-vh-warn">⚠ déjà prise sur cette période</span>}
      </span>
      {selected && <Check size={14} className="tem-vh-check" />}
    </button>
  );
}

function TaskEditModal({
  task,
  persons = [],
  googleEvents = [],
  vehicles = [],
  reservations = [],
  onSave,
  onClose,
  onDelete,
  onToggleVisible,
  onOpenTrip,
}) {
  const toast = useToast();
  const { isFavorite, sortPersonsByFavorites } = usePersonnelFavorites();
  const sourceType = task.sourceType || task.source_type || '';
  const titleInputRef = useRef(null);
  const titleAutoSelectDoneRef = useRef(false);
  const [tab, setTab] = useState('details');
  const [tripVehicleId, setTripVehicleId] = useState('');
  const [linkedReservationId, setLinkedReservationId] = useState('');
  // Les réservations en conflit sont masquées par défaut.
  const [showConflicts, setShowConflicts] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [selectedGoogleEventId, setSelectedGoogleEventId] = useState(
    String(sourceType === 'google_event' ? task.sourceId || task.source_id || '' : ''),
  );
  const sortedPersons = useMemo(
    () => sortPersonsByFavorites(persons || []),
    [persons, sortPersonsByFavorites],
  );
  const [saving, setSaving] = useState(false);
  const [affaires, setAffaires] = useState([]);
  const [emagLocations, setEmagLocations] = useState([]);
  const [affaireSearch, setAffaireSearch] = useState('');
  const [affaireDropdownOpen, setAffaireDropdownOpen] = useState(false);
  const affaireRef = useRef(null);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSearch, setMergeSearch] = useState('');
  const [mergeCandidates, setMergeCandidates] = useState([]);
  const [mergeLoadingState, setMergeLoadingState] = useState(false);
  const [merging, setMerging] = useState(false);

  const [form, setForm] = useState({
    title: initTitle(task),
    date: task.date || '',
    period: task.allDay === 1 || task.all_day === 1 ? 'JOURNEE' : task.period || 'AM',
    time: task.time || '',
    endTime: task.endTime || '',
    notes: task.notes || '',
    personId: task.personId || '',
    section: task.section || 'manual',
    status: task.status || 'pending',
    affaireNum: task.affaireNum || task.affaire_num || '',
    operationId: task.operationId || task.operation_id || '',
    locationAddress: task.locationAddress || task.location_address || '',
    clientName: task.clientName || task.client_name || task.eventClient || task.event_client || '',
  });

  // Charger les affaires
  useEffect(() => {
    api
      .getAffaires()
      .then((data) => {
        setAffaires(Array.isArray(data) ? data : []);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    api
      .getLocations()
      .then((data) => {
        setEmagLocations(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        setEmagLocations([]);
      });
  }, []);

  // Liste plate pour la priorisation dans le datalist Google (AddressAutocomplete).
  const locationSuggestions = useMemo(() => {
    const values = [];
    const seen = new Set();
    const push = (raw) => {
      const v = String(raw || '').trim();
      const key = v.toLowerCase();
      if (!v || seen.has(key)) return;
      seen.add(key);
      values.push(v);
    };
    emagLocations.forEach((loc) => {
      push(loc?.name);
      push(loc?.address);
    });
    return values;
  }, [emagLocations]);

  // Fermer le dropdown si clic extérieur
  useEffect(() => {
    const handleClick = (e) => {
      if (affaireRef.current && !affaireRef.current.contains(e.target)) {
        setAffaireDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Sync if task changes
  useEffect(() => {
    setMergeOpen(false);
    setMergeCandidates([]);
    setTab('details');
    setTripVehicleId('');
    setSelectedGoogleEventId(
      String(
        (task.sourceType || task.source_type) === 'google_event'
          ? task.sourceId || task.source_id || ''
          : '',
      ),
    );
    titleAutoSelectDoneRef.current = false;
    setForm({
      title: initTitle(task),
      date: task.date || '',
      period: task.allDay === 1 || task.all_day === 1 ? 'JOURNEE' : task.period || 'AM',
      time: task.time || '',
      endTime: task.endTime || '',
      notes: task.notes || '',
      personId: task.personId || '',
      section: task.section || 'manual',
      status: task.status || 'pending',
      affaireNum: task.affaireNum || task.affaire_num || '',
      operationId: task.operationId || task.operation_id || '',
      locationAddress: task.locationAddress || task.location_address || '',
      clientName:
        task.clientName || task.client_name || task.eventClient || task.event_client || '',
    });
  }, [task]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const el = titleInputRef.current;
      if (!el || titleAutoSelectDoneRef.current) return;
      el.focus();
      el.select();
      titleAutoSelectDoneRef.current = true;
    }, 50);
    return () => clearTimeout(timer);
  }, [task?.id]);

  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const { isDirty: _isDirty, guardClose } = useDirtyForm(form, { confirmer: confirm });
  const safeClose = guardClose(onClose);

  // Filtrer les affaires selon la recherche
  const filteredAffaires = useMemo(() => {
    if (!affaireSearch.trim()) return affaires.slice(0, 30);
    const q = affaireSearch.toLowerCase();
    return affaires
      .filter(
        (a) =>
          (a.numeroAffaire || '').toLowerCase().includes(q) ||
          (a.client || '').toLowerCase().includes(q) ||
          (a.titre || a.nom || '').toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [affaires, affaireSearch]);

  const selectedAffaire = useMemo(() => {
    if (!form.affaireNum) return null;
    return affaires.find((a) => a.numeroAffaire === form.affaireNum) || null;
  }, [affaires, form.affaireNum]);
  const {
    operations: affaireOperations,
    loading: operationsLoading,
    error: operationsError,
  } = useAffaireOperations(selectedAffaire?.id);
  const setTaskLocationAddress = useCallback(
    (value) => setForm((prev) => ({ ...prev, locationAddress: value })),
    [],
  );
  const handleLocationChange = useTaskLocationDefault({
    affaire: selectedAffaire,
    operations: affaireOperations,
    operationId: form.operationId,
    locationAddress: form.locationAddress,
    setLocationAddress: setTaskLocationAddress,
  });

  useEffect(() => {
    if (affaireOperations.length === 1) {
      setForm((prev) =>
        prev.operationId ? prev : { ...prev, operationId: String(affaireOperations[0].id) },
      );
    }
  }, [affaireOperations]);

  const update = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const openMerge = async () => {
    setMergeOpen(true);
    if (mergeCandidates.length > 0) return;
    setMergeLoadingState(true);
    try {
      const data = await api.getTasks({ date: task.date });
      setMergeCandidates(
        (Array.isArray(data) ? data : data?.tasks || []).filter((t) => t.id !== task.id),
      );
    } catch {
      setMergeCandidates([]);
    } finally {
      setMergeLoadingState(false);
    }
  };

  const handleMerge = async (targetId) => {
    setMerging(true);
    try {
      await api.mergeTasks(task.id, targetId);
      refreshBus.publish('planning');
      toast.success('Tâches fusionnées');
      onSave?.();
      onClose();
    } catch {
      toast.error('Impossible de fusionner les tâches.');
    } finally {
      setMerging(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      // Auto-capitaliser la première lettre du titre
      const capitalizedTitle = form.title.trim();
      let finalTitle = capitalizedTitle
        ? capitalizedTitle.charAt(0).toUpperCase() + capitalizedTitle.slice(1)
        : task.title;

      // Pour toutes les tâches en section "courses", on préserve (ou ré-applique)
      // le préfixe opérationnel afin que le badge (Livraison/Enlèvement/Retour/
      // Récupération) reste stable sur la ligne du planning, peu importe la
      // source (manual, affaire, google_event, ical_event).
      if (COURSE_SECTIONS.has(form.section)) {
        // Détection du type : on regarde d'abord le titre saisi (l'utilisateur a
        // pu réécrire avec un mot-clé), puis l'état d'origine de la tâche.
        const courseType =
          detectCourseType({ ...task, title: finalTitle, section: form.section }) ||
          detectCourseType(task);
        const prefix = courseType ? COURSE_PREFIXES[courseType] : null;
        if (prefix && finalTitle) {
          const cleanedTitle = finalTitle
            .replace(
              /^(?:[\p{Emoji}\p{Emoji_Presentation}\p{Emoji_Modifier_Base}\p{Emoji_Component}\u200d\ufe0f]+\s*)?(Livraison|R(?:e|é)cup(?:e|é)ration|Recuperation|Enl(?:e|è)vement|Enlevement|Retrait Client|Retour Client|Retour)\s*[—–\-:]?\s*/iu,
              '',
            )
            .trim();
          finalTitle = cleanedTitle ? `${prefix} — ${cleanedTitle}` : prefix;
        }
      }

      const isAllDay = form.period === 'JOURNEE';
      await api.updateTask(task.id, {
        title: finalTitle,
        date: form.date,
        period: isAllDay ? 'AM' : form.period || null,
        time: isAllDay ? null : form.time || null,
        end_time: isAllDay ? null : form.endTime || null,
        all_day: isAllDay ? 1 : 0,
        notes: form.notes || '',
        person_id: form.personId || null,
        section: form.section,
        status: form.status,
        affaire_num: form.affaireNum || null,
        operation_id: form.operationId ? Number(form.operationId) : null,
        location_address: form.locationAddress || null,
        client_name: (form.clientName || selectedAffaire?.client || '').trim() || null,
      });
      refreshBus.publish('planning');
      toast.success('Tâche mise à jour');
      onSave?.();
      onClose();
    } catch (err) {
      console.error('Erreur mise à jour tâche:', err);
      // Le serveur explique le refus (ordre des phases) : on l'affiche tel quel.
      toast.error(err?.message || 'Impossible de mettre à jour la tâche.');
    } finally {
      setSaving(false);
    }
  };

  const _personName = task.personFirstName
    ? `${task.personFirstName} ${task.personLastName || ''}`
    : null;

  const isHidden = task.visible === 0;
  const vehicleName = task.reservationVehicleName || task.reservation_vehicle_name || '';
  const vehicleReg = task.reservationVehicleReg || task.reservation_vehicle_reg || '';
  // Lien direct de la tâche vers une réservation (distinct du véhicule déduit
  // de l'affaire) : seul ce lien peut être retiré.
  const directReservationId = task.reservation_id || task.reservationId || '';
  const hasVehicleLink = !!(directReservationId || vehicleName || vehicleReg);

  // Évènements Google qui chevauchent la journée de la tâche.
  const googleEventsForLink = useMemo(() => {
    const linkDate = form.date || task.date;
    const forDay = (googleEvents || []).filter((ev) => {
      if (!linkDate) return true;
      const dayStart = new Date(`${linkDate}T00:00:00`);
      const dayEnd = new Date(`${linkDate}T23:59:59.999`);
      const startRaw = ev.start?.dateTime || ev.start?.date;
      const endRaw = ev.end?.dateTime || ev.end?.date;
      if (!startRaw) return false;
      const startAt = new Date(ev.start?.dateTime ? startRaw : `${startRaw}T00:00:00`);
      const endAt = endRaw
        ? new Date(ev.end?.dateTime ? endRaw : `${endRaw}T23:59:59.999`)
        : startAt;
      return startAt <= dayEnd && endAt >= dayStart;
    });
    return forDay.sort((a, b) => {
      const ad = a.start?.dateTime || a.start?.date || '';
      const bd = b.start?.dateTime || b.start?.date || '';
      return ad.localeCompare(bd);
    });
  }, [googleEvents, form.date, task.date]);

  const handleToggleVisibility = () => {
    onToggleVisible?.(task);
    onClose();
  };

  const handleDeleteTask = () => {
    onDelete?.(task.id);
    onClose();
  };

  // Période demandée par la tâche : heures si elles existent, sinon demi-journée.
  const taskRange = useMemo(
    () =>
      computeTaskRange({
        date: form.date || task.date,
        time: form.time,
        endTime: form.endTime,
        period: form.period,
      }),
    [form.date, form.time, form.endTime, form.period, task.date],
  );

  // Réservations qui couvrent la date de la tâche : on peut en lier une
  // (même véhicule pour plusieurs tâches) au lieu d'en créer une nouvelle.
  // `conflict` : le véhicule est déjà pris sur la période de la tâche.
  const dayReservations = useMemo(
    () => dayReservationsWithConflict(reservations, form.date || task.date, taskRange),
    [reservations, form.date, task.date, taskRange],
  );

  // Photo du véhicule d'une réservation, trouvée dans la liste des véhicules.
  const vehiclePhotos = useMemo(
    () => new Map((vehicles || []).map((v) => [String(v.id), v.photo || ''])),
    [vehicles],
  );
  const vehiclePhoto = (vehicleId) => (vehicleId ? vehiclePhotos.get(String(vehicleId)) || '' : '');

  const conflictCount = dayReservations.filter((r) => r.conflict).length;
  const visibleReservations = showConflicts
    ? dayReservations
    : dayReservations.filter((r) => !r.conflict);

  const selectedReservation =
    dayReservations.find((r) => String(r.id) === String(linkedReservationId)) || null;
  const linkBlockedByConflict = !!selectedReservation?.conflict;

  const handleToggleConflicts = (event) => {
    const checked = event.target.checked;
    setShowConflicts(checked);
    // Un choix masqué ne peut pas rester sélectionné.
    if (!checked && selectedReservation?.conflict) setLinkedReservationId('');
  };

  // Change le lien de la tâche vers une réservation (`null` pour le retirer).
  // La réservation elle-même n'est jamais modifiée.
  const changeReservation = async (reservationId, successMessage, errorMessage) => {
    setActionBusy(true);
    try {
      await api.updateTask(task.id, { reservation_id: reservationId });
      refreshBus.publish('planning');
      toast.success(successMessage);
      onSave?.();
      onClose();
    } catch (err) {
      console.error('Changement de réservation impossible:', err);
      toast.error(err?.message || errorMessage);
    } finally {
      setActionBusy(false);
    }
  };

  const handleLinkReservation = () => {
    if (!linkedReservationId || linkBlockedByConflict) return;
    return changeReservation(
      linkedReservationId,
      'Réservation liée à la tâche',
      'Impossible de lier la réservation.',
    );
  };

  const handleUnlinkReservation = () =>
    changeReservation(
      null,
      'Réservation retirée de la tâche',
      'Impossible de retirer la réservation.',
    );

  const handleOpenTrip = () => {
    onOpenTrip?.(task, hasVehicleLink ? undefined : tripVehicleId || undefined);
    onClose();
  };

  const handleLinkGoogleEvent = async () => {
    const ev = googleEventsForLink.find(
      (event) => String(event.id) === String(selectedGoogleEventId),
    );
    setActionBusy(true);
    try {
      await api.updateTask(task.id, {
        display_event_id: null,
        source_type: ev ? 'google_event' : 'manual',
        source_id: ev?.id || null,
        google_event_title: ev?.summary || null,
      });
      refreshBus.publish('planning');
      toast.success(ev ? 'Tâche liée à un évènement Google' : 'Liaison Google retirée');
      onSave?.();
      onClose();
    } catch {
      toast.error('Impossible de mettre à jour la liaison Google.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <ModalLayout
        open
        onClose={safeClose}
        size="lg"
        title="Tâche"
        icon={<FileText size={18} />}
        className="tem-modal no-resize"
        footer={
          <>
            <Button variant="ghost" className="tem-btn secondary" onClick={onClose}>
              Annuler
            </Button>
            <Button
              variant="ghost"
              className="tem-btn primary"
              onClick={handleSave}
              disabled={saving || !form.title.trim()}
            >
              {saving ? <Loader size={14} className="spin" /> : <Save size={14} />}
              Enregistrer
            </Button>
          </>
        }
      >
        {/* Badges info */}
        <div className="tem-badges">
          {sourceType === 'google_event' && <span className="tem-badge google">G</span>}
          <span className="tem-badge section">{SECTIONS[form.section] || form.section}</span>
        </div>

        {/* Onglets */}
        <div className="tem-tabs" role="tablist" aria-label="Tâche">
          <Button
            variant="ghost"
            role="tab"
            aria-selected={tab === 'details'}
            className={`tem-tab${tab === 'details' ? ' active' : ''}`}
            onClick={() => setTab('details')}
          >
            <FileText size={13} /> Détails
          </Button>
          <Button
            variant="ghost"
            role="tab"
            aria-selected={tab === 'actions'}
            className={`tem-tab${tab === 'actions' ? ' active' : ''}`}
            onClick={() => setTab('actions')}
          >
            <GitMerge size={13} /> Actions
          </Button>
        </div>

        {tab === 'details' ? (
          <div className="tem-form">
            {/* Titre */}
            <FormField
              className="tem-field full"
              label={
                <>
                  <FileText size={13} /> Titre
                </>
              }
            >
              <Input
                ref={titleInputRef}
                type="text"
                value={form.title}
                onChange={(e) => update('title', e.target.value)}
                onFocus={(e) => {
                  if (titleAutoSelectDoneRef.current) return;
                  titleAutoSelectDoneRef.current = true;
                  const target = e.target;
                  setTimeout(() => target.select(), 0);
                }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v) update('title', v.charAt(0).toUpperCase() + v.slice(1));
                }}
                placeholder="Titre de la tâche..."
                spellCheck
                lang="fr"
                autoComplete="off"
              />
            </FormField>

            {/* Date + Période */}
            <div className="tem-row">
              <FormField
                className="tem-field"
                label={
                  <>
                    <Calendar size={13} /> Date
                  </>
                }
              >
                <DateField
                  value={form.date}
                  onChange={(v) => update('date', v)}
                  ariaLabel="Date de la tâche"
                />
              </FormField>
              <FormField className="tem-field" label="Période">
                <Select value={form.period} onChange={(e) => update('period', e.target.value)}>
                  <option value="AM">Matin (AM)</option>
                  <option value="PM">Après-midi (PM)</option>
                  <option value="JOURNEE">Journée (toute la journée)</option>
                </Select>
              </FormField>
            </div>

            {/* Heure début / fin (masquées si Journee) */}
            {form.period !== 'JOURNEE' && (
              <div className="tem-row">
                <FormField
                  className="tem-field"
                  label={
                    <>
                      <Clock size={13} /> Heure début
                    </>
                  }
                >
                  <Input
                    type="time"
                    value={form.time}
                    onChange={(e) => update('time', e.target.value)}
                  />
                </FormField>
                <FormField
                  className="tem-field"
                  label={
                    <>
                      <Clock size={13} /> Heure fin
                    </>
                  }
                >
                  <Input
                    type="time"
                    value={form.endTime}
                    onChange={(e) => update('endTime', e.target.value)}
                  />
                </FormField>
              </div>
            )}

            {/* Personnel */}
            <FormField
              className="tem-field full"
              label={
                <>
                  <User size={13} /> Personnel assigné
                </>
              }
            >
              <EntityCombobox
                value={form.personId}
                onChange={(val) => update('personId', val)}
                options={sortedPersons.map((p) => ({
                  id: p.id,
                  name: `${isFavorite(p.id) ? '★ ' : ''}${p.firstName} ${p.lastName}`,
                }))}
                placeholder="— Aucun —"
              />
            </FormField>

            {/* Client (editable, prerempli depuis l'affaire liee ou l'evenement source) */}
            <FormField className="tem-field full" label="Client">
              <Input
                type="text"
                value={form.clientName}
                onChange={(e) => update('clientName', e.target.value)}
                placeholder={
                  selectedAffaire?.client
                    ? `${selectedAffaire.client} (affaire liée)`
                    : 'Nom du client...'
                }
              />
            </FormField>

            {/* Affaire liée */}
            <div className="tem-field full" ref={affaireRef}>
              <label>
                <Link2 size={13} /> Affaire
              </label>
              {form.affaireNum ? (
                <div className="tem-affaire-selected">
                  <AffaireBadge numero={form.affaireNum} type={selectedAffaire?.type} />
                  <span className="tem-affaire-client">{selectedAffaire?.client || ''}</span>
                  <Button
                    variant="ghost"
                    type="button"
                    className="tem-affaire-clear"
                    onClick={() => {
                      update('affaireNum', '');
                      update('operationId', '');
                    }}
                    title="Retirer l'affaire"
                  >
                    <Unlink size={12} />
                  </Button>
                </div>
              ) : (
                <div className="tem-affaire-picker">
                  <div className="tem-affaire-search-wrap">
                    <Search size={13} className="tem-affaire-search-icon" />
                    <Input
                      type="text"
                      value={affaireSearch}
                      onChange={(e) => {
                        setAffaireSearch(e.target.value);
                        setAffaireDropdownOpen(true);
                      }}
                      onFocus={() => setAffaireDropdownOpen(true)}
                      placeholder="Rechercher une affaire…"
                      className="tem-affaire-search"
                    />
                  </div>
                  {affaireDropdownOpen && (
                    <div className="tem-affaire-dropdown">
                      {filteredAffaires.length === 0 ? (
                        <div className="tem-affaire-empty">Aucune affaire trouvée</div>
                      ) : (
                        filteredAffaires.map((a) => (
                          <Button
                            variant="ghost"
                            key={a.numeroAffaire}
                            type="button"
                            className="tem-affaire-option"
                            onClick={() => {
                              setForm((prev) => ({
                                ...prev,
                                affaireNum: a.numeroAffaire,
                                operationId: '',
                                // Pre-remplir le client si vide ou si c'etait celui d'une autre affaire
                                clientName: prev.clientName?.trim()
                                  ? prev.clientName
                                  : a.client || prev.clientName || '',
                              }));
                              setAffaireSearch('');
                              setAffaireDropdownOpen(false);
                            }}
                          >
                            <span className="tem-affaire-opt-num">{a.numeroAffaire}</span>
                            <span className="tem-affaire-opt-client">
                              {a.client || a.nom || ''}
                            </span>
                            {a.titre && <span className="tem-affaire-opt-titre">{a.titre}</span>}
                          </Button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {selectedAffaire && (
              <FormField className="tem-field full" label="Opération / bon de livraison">
                <Select
                  value={form.operationId || ''}
                  onChange={(event) => update('operationId', event.target.value)}
                  disabled={operationsLoading || !!operationsError}
                >
                  <option value="">Affaire entière (sans opération)</option>
                  {affaireOperations.map((operation) => (
                    <option key={operation.id} value={operation.id}>
                      {operation.name}
                      {operation.blFilename ? ` — ${operation.blFilename}` : ''}
                    </option>
                  ))}
                </Select>
                {operationsError && <p role="alert">{operationsError}</p>}
              </FormField>
            )}

            {/* Type de tâche */}
            <FormField
              className="tem-field full"
              label={
                <>
                  <Briefcase size={13} /> Type
                </>
              }
            >
              <Select value={form.section} onChange={(e) => update('section', e.target.value)}>
                {Object.entries(SECTIONS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </FormField>

            {/* Lieu / Adresse : lieu de l'affaire par défaut, modifiable. */}
            <div className="tem-field full tem-field-location">
              <label>
                <MapPin size={13} /> Lieu
              </label>
              <div className="tem-location-row">
                <AddressAutocomplete
                  value={form.locationAddress}
                  onChange={handleLocationChange}
                  placeholder="Adresse ou lieu de la tâche…"
                  className="tem-location-input"
                  prioritySuggestions={locationSuggestions}
                />
                {form.locationAddress.trim() && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.locationAddress.trim())}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tem-maps-link"
                    title="Ouvrir dans Google Maps"
                  >
                    <ExternalLink size={14} />
                  </a>
                )}
              </div>
            </div>

            {/* Statut */}
            <FormField className="tem-field full" label="Statut">
              <Select value={form.status} onChange={(e) => update('status', e.target.value)}>
                <option value="pending">En attente</option>
                <option value="in_progress">En cours</option>
                <option value="done">Terminé</option>
                <option value="cancelled">Annulé</option>
              </Select>
            </FormField>

            {/* Notes */}
            <FormField className="tem-field full" label="Notes">
              <Textarea
                value={form.notes}
                onChange={(e) => update('notes', e.target.value)}
                placeholder="Notes..."
                rows={3}
              />
            </FormField>
            {/* ── Fusion de tâches ── */}
            <div className="tem-field full">
              <div className="tem-merge-header">
                <Button
                  variant="ghost"
                  type="button"
                  className="tem-merge-toggle"
                  onClick={mergeOpen ? () => setMergeOpen(false) : openMerge}
                >
                  <GitMerge size={13} />
                  {mergeOpen ? 'Annuler la fusion' : 'Fusionner avec une autre tâche…'}
                </Button>
              </div>
              {mergeOpen && (
                <div className="tem-merge-panel">
                  <Input
                    type="text"
                    value={mergeSearch}
                    onChange={(e) => setMergeSearch(e.target.value)}
                    placeholder="Filtrer par titre ou affaire…"
                    className="tem-merge-search"
                  />
                  {mergeLoadingState ? (
                    <div className="tem-merge-loading">
                      <Loader size={14} className="spin" /> Chargement…
                    </div>
                  ) : (
                    <div className="tem-merge-list">
                      {mergeCandidates
                        .filter((c) => {
                          if (!mergeSearch.trim()) return true;
                          const q = mergeSearch.toLowerCase();
                          return (
                            (c.title || '').toLowerCase().includes(q) ||
                            (c.affaireNum || c.affaire_num || '').toLowerCase().includes(q)
                          );
                        })
                        .slice(0, 20)
                        .map((c) => (
                          <div key={c.id} className="tem-merge-item">
                            <span className="tem-merge-item-title">
                              {c.affaireNum || c.affaire_num ? (
                                <strong>{c.affaireNum || c.affaire_num} — </strong>
                              ) : null}
                              {initTitle(c)}
                            </span>
                            <span className="tem-merge-item-meta">
                              {c.personFirstName || ''} {c.personLastName || ''} · {c.section || ''}
                            </span>
                            <Button
                              variant="ghost"
                              type="button"
                              className="tem-merge-btn"
                              onClick={() => handleMerge(c.id)}
                              disabled={merging}
                            >
                              {merging ? (
                                <Loader size={12} className="spin" />
                              ) : (
                                <GitMerge size={12} />
                              )}
                              Fusionner
                            </Button>
                          </div>
                        ))}
                      {mergeCandidates.length === 0 && !mergeLoadingState && (
                        <div className="tem-merge-empty">Aucune autre tâche pour cette date</div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="tem-actions">
            <p className="tem-actions-note">
              Ces actions s'appliquent immédiatement. Les champs de l'onglet Détails ne sont pas
              enregistrés.
            </p>

            <div className="tem-action">
              <div className="tem-action-head">
                {isHidden ? <EyeOff size={14} /> : <Eye size={14} />}
                <span>Visibilité</span>
              </div>
              <p className="tem-action-hint">
                {isHidden
                  ? 'Cette tâche est masquée dans le planning.'
                  : 'Cette tâche est visible dans le planning.'}
              </p>
              <Button
                variant="secondary"
                className="tem-action-btn"
                onClick={handleToggleVisibility}
              >
                {isHidden ? <Eye size={14} /> : <EyeOff size={14} />}
                {isHidden ? 'Afficher la tâche' : 'Masquer la tâche'}
              </Button>
            </div>

            <div className="tem-action">
              <div className="tem-action-head">
                <Truck size={14} />
                <span>Trajet et livraisons</span>
              </div>
              {hasVehicleLink ? (
                <>
                  <p className="tem-action-hint">
                    {[vehicleName, vehicleReg].filter(Boolean).join(' · ') || 'Réservation liée'}
                  </p>
                  <Button variant="secondary" className="tem-action-btn" onClick={handleOpenTrip}>
                    <MapPin size={14} /> Ouvrir le trajet
                  </Button>
                  {directReservationId && (
                    <Button
                      variant="secondary"
                      className="tem-action-btn"
                      disabled={actionBusy}
                      onClick={handleUnlinkReservation}
                    >
                      <Unlink size={14} /> Retirer la réservation
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <p className="tem-action-hint">
                    {visibleReservations.length > 0
                      ? 'Liez une réservation existante du jour, ou créez-en une.'
                      : conflictCount > 0
                        ? 'Aucune réservation libre ce jour. Cochez la case pour voir les réservations déjà prises.'
                        : 'Aucun véhicule réservé. Choisissez un véhicule pour créer la réservation.'}
                  </p>
                  {dayReservations.length > 0 && (
                    <>
                      {visibleReservations.length > 0 && (
                        <div
                          className="tem-vh-list"
                          role="listbox"
                          aria-label="Réservations du jour"
                        >
                          {visibleReservations.map((r) => (
                            <VehicleOption
                              key={r.id}
                              photo={vehiclePhoto(r.vehicleId)}
                              type={r.vehicleType}
                              name={r.vehicleName}
                              registration={r.immatriculation}
                              meta={
                                reservationPeriodLabel(r) + (r.affaire ? ` · ${r.affaire}` : '')
                              }
                              warn={r.conflict}
                              selected={String(r.id) === String(linkedReservationId)}
                              onSelect={() =>
                                setLinkedReservationId((prev) =>
                                  prev === String(r.id) ? '' : String(r.id),
                                )
                              }
                            />
                          ))}
                        </div>
                      )}
                      {linkBlockedByConflict && (
                        <p className="tem-action-hint tem-action-warn">
                          ⚠ Ce véhicule est déjà réservé sur la période de la tâche. Choisissez une
                          autre réservation.
                        </p>
                      )}
                      {visibleReservations.length > 0 && (
                        <Button
                          variant="secondary"
                          className="tem-action-btn"
                          disabled={!linkedReservationId || actionBusy || linkBlockedByConflict}
                          onClick={handleLinkReservation}
                        >
                          <Truck size={14} /> Lier cette réservation
                        </Button>
                      )}
                      {conflictCount > 0 && (
                        <label className="tem-conflict-toggle">
                          <input
                            type="checkbox"
                            checked={showConflicts}
                            onChange={handleToggleConflicts}
                          />
                          <span>
                            Afficher les {conflictCount} réservation
                            {conflictCount > 1 ? 's' : ''} déjà prise
                            {conflictCount > 1 ? 's' : ''}
                          </span>
                        </label>
                      )}
                      <p className="tem-action-hint">Ou créer une nouvelle réservation :</p>
                    </>
                  )}
                  <div className="tem-vh-list" role="listbox" aria-label="Véhicules disponibles">
                    {(vehicles || []).map((vehicle) => (
                      <VehicleOption
                        key={vehicle.id}
                        photo={vehicle.photo}
                        type={vehicle.type}
                        name={vehicle.name}
                        registration={vehicle.registration}
                        meta={vehicle.brand || ''}
                        selected={String(vehicle.id) === String(tripVehicleId)}
                        onSelect={() =>
                          setTripVehicleId((prev) =>
                            prev === String(vehicle.id) ? '' : String(vehicle.id),
                          )
                        }
                      />
                    ))}
                  </div>
                  <Button
                    variant="secondary"
                    className="tem-action-btn"
                    disabled={!tripVehicleId}
                    onClick={handleOpenTrip}
                  >
                    <MapPin size={14} /> Créer et planifier
                  </Button>
                </>
              )}
            </div>

            <div className="tem-action">
              <div className="tem-action-head">
                <Calendar size={14} />
                <span>Évènement Google</span>
              </div>
              <p className="tem-action-hint">
                Liez cette tâche à un évènement du jour, ou retirez la liaison.
              </p>
              <Select
                fullWidth
                value={selectedGoogleEventId}
                onChange={(event) => setSelectedGoogleEventId(event.target.value)}
                options={[
                  { value: '', label: 'Aucun évènement Google' },
                  ...googleEventsForLink.map((event) => ({
                    value: String(event.id),
                    label: `${
                      event.start?.dateTime
                        ? new Date(event.start.dateTime).toLocaleTimeString('fr-FR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Journée'
                    } · ${event.summary || 'Sans titre'}`,
                  })),
                ]}
              />
              <Button
                variant="secondary"
                className="tem-action-btn"
                onClick={handleLinkGoogleEvent}
                disabled={actionBusy}
              >
                {actionBusy ? <Loader size={14} className="spin" /> : <Link2 size={14} />}
                Appliquer la liaison
              </Button>
            </div>

            <div className="tem-action tem-action-danger">
              <div className="tem-action-head tem-action-head-danger">
                <Trash2 size={14} />
                <span>Supprimer</span>
              </div>
              <p className="tem-action-hint">Cette action est définitive.</p>
              <Button variant="danger" className="tem-action-btn" onClick={handleDeleteTask}>
                <Trash2 size={14} /> Supprimer la tâche
              </Button>
            </div>
          </div>
        )}
      </ModalLayout>
      {ConfirmDialogRenderer}
    </>
  );
}

export default TaskEditModal;
