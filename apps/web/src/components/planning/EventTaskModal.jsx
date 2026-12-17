import './EventTaskModal.css';

import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Loader,
  MapPin,
  Package,
  RotateCcw,
  Truck,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  DateField,
  FormField,
  Input,
  LocationSelect,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
} from '@/design-system';

import { STATUS } from '../../constants';
import { ACCENT_COLORS, PLANNING_SECTIONS, STATUS_COLORS } from '../../constants/colors';
import useAffaireOperations from '../../hooks/useAffaireOperations';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { useDirtyForm } from '../../hooks/useDirtyForm';
import useLocations from '../../hooks/useLocations';
import { useToast } from '../../hooks/useToast';
import { AFFAIRE_TYPE_SECTIONS, guessAffaireType } from '../../utils/affaireConstants';
import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';
import { getDefaultTaskLocation } from '../../utils/taskLocation';
import AffaireBadge from '../AffaireBadge';

// ═══ Définition des étapes opérationnelles ═══
export const TASK_STEPS = [
  {
    key: 'preparation',
    label: 'Préparation',
    emoji: '🔧',
    icon: Wrench,
    color: ACCENT_COLORS.indigo,
    defaultSection: 'prep_locations',
  },
  {
    key: 'chargement',
    label: 'Chargement',
    emoji: '📦',
    icon: Package,
    color: STATUS_COLORS.warning,
    defaultSection: 'chargement',
  },
  {
    key: 'depart',
    label: 'Départ',
    emoji: '🚀',
    icon: ArrowRight,
    color: STATUS_COLORS.info,
    defaultSection: 'depart',
  },
  {
    key: 'livraison',
    label: 'Livraison',
    emoji: '🚚',
    icon: Truck,
    color: ACCENT_COLORS.orange,
    defaultSection: 'courses',
  },
  {
    key: 'enlevement',
    label: 'Enlèvement',
    emoji: '📦',
    icon: Truck,
    color: STATUS_COLORS.success,
    defaultSection: 'courses',
  },
  {
    key: 'retour',
    label: 'Retour',
    emoji: '↩️',
    icon: RotateCcw,
    color: ACCENT_COLORS.violet,
    defaultSection: 'courses',
  },
  {
    key: 'recuperation',
    label: 'Récupération',
    emoji: '📥',
    icon: Package,
    color: STATUS_COLORS.danger,
    defaultSection: 'courses',
  },
  {
    key: 'retrait_client',
    label: 'Retrait Client',
    emoji: '📤',
    icon: Package,
    color: STATUS_COLORS.warning,
    defaultSection: 'retrait_client',
  },
  {
    key: 'retour_client',
    label: 'Retour Client',
    emoji: '📥',
    icon: RotateCcw,
    color: ACCENT_COLORS.violet,
    defaultSection: 'retour_client',
  },
  {
    key: 'installation',
    label: 'Installation',
    emoji: '🛠️',
    icon: Wrench,
    color: STATUS_COLORS.success,
    defaultSection: 'installation',
  },
  {
    key: 'montage',
    label: 'Montage',
    emoji: '🔩',
    icon: Wrench,
    color: ACCENT_COLORS.cyanDark,
    defaultSection: 'montage',
  },
  {
    key: 'demontage',
    label: 'Démontage',
    emoji: '🔧',
    icon: Wrench,
    color: STATUS_COLORS.dangerDark,
    defaultSection: 'demontage',
  },
  {
    key: 'prep_tournees',
    label: 'Préparation tournée',
    emoji: '🚐',
    icon: Truck,
    color: ACCENT_COLORS.cyanDark,
    defaultSection: 'prep_tournees',
  },
  {
    key: 'taches_prioritaires',
    label: 'Prioritaire',
    emoji: '🔴',
    icon: AlertCircle,
    color: STATUS_COLORS.danger,
    defaultSection: 'taches_prioritaires',
  },
  {
    key: 'taches_secondaires',
    label: 'Secondaire',
    emoji: '🟡',
    icon: Clock,
    color: STATUS_COLORS.warning,
    defaultSection: 'taches_secondaires',
  },
  {
    key: 'intervention',
    label: 'Intervention',
    emoji: '🛠️',
    icon: Wrench,
    color: STATUS_COLORS.info,
    defaultSection: 'intervention',
  },
  {
    key: 'manual',
    label: 'Autre tâche',
    emoji: '📋',
    icon: Package,
    color: STATUS_COLORS.info,
    defaultSection: 'manual',
  },
];

const TASK_STEPS_WITHOUT_DISPLAY_EVENT = new Set([
  'taches_prioritaires',
  'taches_secondaires',
  'intervention',
  'manual',
  'retrait_client',
  'retour_client',
]);

export const getDisplayEventSteps = (steps) =>
  steps.filter((step) => !TASK_STEPS_WITHOUT_DISPLAY_EVENT.has(step.key));

const SECTION_OPTIONS = Object.entries(PLANNING_SECTIONS).filter(
  ([key]) => !['rdv', 'evenements', 'depot'].includes(key),
);

// Toutes les étapes sont disponibles pour tous les types d'événement
const getVisibleSteps = () => TASK_STEPS;

function EventTaskModal({
  event,
  existingTasks = [],
  affaireTasks = [],
  onSave,
  onDelete,
  onClose,
}) {
  // Suppression du scroll lock manuel : géré par l'isolation des portails
  const toast = useToast();
  const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Une tâche créée depuis un groupe d'affaire est liée à l'affaire, comme les
  // autres tâches du groupe : elle ne vient pas d'un événement de calendrier.
  const affaireId = event?._affaire || '';
  const sourceType = event?._ical ? 'ical_event' : affaireId ? 'affaire' : 'google_event';
  const [affaires, setAffaires] = useState([]);
  const [affairesError, setAffairesError] = useState('');
  const { locations, loading: locationsLoading, error: locationsError } = useLocations();
  const [operationId, setOperationId] = useState(() => {
    const existing = existingTasks.find((task) => task.sourceId === event?.id);
    const existingOperationId = existing?.operationId ?? existing?.operation_id;
    return existingOperationId ? String(existingOperationId) : '';
  });

  useEffect(() => {
    let active = true;
    api
      .getAffaires()
      .then((data) => {
        if (active) setAffaires(Array.isArray(data) ? data : []);
      })
      .catch((error) => {
        if (active) setAffairesError(error?.message || 'Impossible de charger les affaires.');
      });
    return () => {
      active = false;
    };
  }, []);

  // Extraire les infos de l'événement (Google ou iCal)
  const eventInfo = useMemo(() => {
    const summary = event?.summary || '';
    const startDT = event?.start?.dateTime || event?.start?.date || '';
    const endDT = event?.end?.dateTime || event?.end?.date || '';
    const startDate = startDT.slice(0, 10);
    const parsedStart = startDT.includes('T') ? new Date(startDT) : null;
    const parsedEnd = endDT.includes('T') ? new Date(endDT) : null;
    const startTime =
      parsedStart && !isNaN(parsedStart)
        ? parsedStart.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
        : '';
    const endTime =
      parsedEnd && !isNaN(parsedEnd)
        ? parsedEnd.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
        : '';
    const location = event?.location || '';
    const description = event?.description || '';
    // Extraire numéro d'affaire (AF xxxxx ou AFxxxxx pattern)
    const affaireMatch = summary.match(/\bAF\s*\d{4,}/i);
    const affaireNum = affaireMatch ? affaireMatch[0].toUpperCase().replace(/\s+/g, '') : '';
    // Titre nettoyé sans le N° d'affaire (affiché en badge séparé)
    const cleanSummary = summary
      .replace(/\bAF\s*\d{4,}\s*/i, '')
      .replace(/^\s*[-—]\s*/, '')
      .trim();
    // Déduire le type à partir du titre
    const affaireType = guessAffaireType(summary);

    return {
      summary,
      cleanSummary,
      startDate,
      startTime,
      endTime,
      location,
      description,
      affaireNum,
      affaireType,
    };
  }, [event]);

  // Libellé de l'événement : le client pour une affaire, le titre sinon.
  const eventLabel = (affaireId && event?.clientName) || eventInfo.summary || '';
  const selectedAffaire = useMemo(
    () => affaires.find((affaire) => affaire.numeroAffaire === eventInfo.affaireNum) || null,
    [affaires, eventInfo.affaireNum],
  );
  const {
    operations: affaireOperations,
    loading: operationsLoading,
    error: operationsError,
  } = useAffaireOperations(selectedAffaire?.id);
  const defaultLocation = useMemo(
    () => getDefaultTaskLocation(selectedAffaire, affaireOperations, operationId),
    [selectedAffaire, affaireOperations, operationId],
  );

  useEffect(() => {
    if (affaireOperations.length === 1) {
      setOperationId((current) => current || String(affaireOperations[0].id));
    }
  }, [affaireOperations]);

  // ═══ État des tâches par étape ═══
  const [steps, setSteps] = useState(() => {
    const initial = {};
    // Déduire la période AM/PM à partir de l'heure de l'événement
    const eventPeriod = (() => {
      if (!eventInfo.startTime) return null;
      const hour = parseInt(eventInfo.startTime.split(':')[0], 10);
      return hour < 12 ? 'AM' : 'PM';
    })();

    TASK_STEPS.forEach((step) => {
      // Chercher si une tâche existe déjà pour cette étape
      const existing =
        existingTasks.find((t) => t.sourceId === event?.id && t.section?.includes(step.key)) ||
        existingTasks.find(
          (t) =>
            t.sourceId === event?.id &&
            (t.title || '').toLowerCase().includes(step.label.toLowerCase()),
        );

      // Période par défaut : basée sur l'heure de l'événement, sinon prep/chargement=AM, reste=PM
      const defaultPeriod =
        eventPeriod || (step.key === 'preparation' || step.key === 'chargement' ? 'AM' : 'PM');

      initial[step.key] = {
        enabled: !!existing,
        date: existing?.date || eventInfo.startDate || '',
        time: existing?.time || eventInfo.startTime || '',
        endTime: existing?.endTime || eventInfo.endTime || '',
        period: existing?.period || defaultPeriod,
        notes: existing?.notes || '',
        locationAddress: existing?.locationAddress || existing?.location_address || '',
        section: existing?.section || getSectionForStep(step.key),
        taskId: existing?.id || null,
      };
    });
    return initial;
  });
  const automaticStepLocations = useRef({});

  useEffect(() => {
    setSteps((previous) => {
      let changed = false;
      const next = { ...previous };

      for (const step of TASK_STEPS) {
        const current = previous[step.key]?.locationAddress?.trim() || '';
        const previousDefault = automaticStepLocations.current[step.key] || '';

        if (!defaultLocation) {
          if (previousDefault && current === previousDefault) {
            next[step.key] = { ...previous[step.key], locationAddress: '' };
            automaticStepLocations.current[step.key] = '';
            changed = true;
          }
          continue;
        }

        if (
          !current ||
          (previousDefault && current === previousDefault) ||
          (!previousDefault && current === defaultLocation)
        ) {
          if (current !== defaultLocation) {
            next[step.key] = { ...previous[step.key], locationAddress: defaultLocation };
            changed = true;
          }
          automaticStepLocations.current[step.key] = defaultLocation;
        }
      }

      return changed ? next : previous;
    });
  }, [defaultLocation]);

  const hasExistingTasks = existingTasks.filter((t) => t.sourceId === event?.id).length > 0;

  // Étapes déjà planifiées pour l'affaire : on les grise pour éviter les doublons.
  const plannedByStep = useMemo(() => {
    const map = new Map();
    const norm = (value) => String(value || '').toLowerCase();
    (affaireTasks || []).forEach((task) => {
      const section = norm(task.section);
      const title = norm(task.title);
      const byTitle = (list) =>
        title ? list.find((candidate) => title.includes(norm(candidate.label))) : undefined;
      const candidates = TASK_STEPS.filter(
        (step) =>
          step.defaultSection === section ||
          (step.key === 'preparation' && section.startsWith('prep')),
      );
      const step = byTitle(candidates) || candidates[0] || byTitle(TASK_STEPS);
      if (step && !map.has(step.key)) map.set(step.key, task);
    });
    return map;
  }, [affaireTasks]);

  const toggleStep = (key) => {
    if (plannedByStep.has(key)) return;
    setSteps((prev) => ({
      ...prev,
      [key]: { ...prev[key], enabled: !prev[key].enabled },
    }));
  };

  const updateStep = (key, field, value) => {
    if (field === 'locationAddress') {
      const normalized = typeof value === 'string' ? value.trim() : '';
      if (normalized !== automaticStepLocations.current[key]) {
        automaticStepLocations.current[key] = '';
      }
    }
    setSteps((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: value },
    }));
  };

  const visibleSteps = useMemo(
    () => getVisibleSteps(eventInfo.affaireType),
    [eventInfo.affaireType],
  );

  const enabledSteps = useMemo(
    () => visibleSteps.filter((s) => steps[s.key]?.enabled),
    [steps, visibleSteps],
  );

  const { resetDirty, guardClose } = useDirtyForm({ steps, operationId }, { confirmer: confirm });
  const handleSafeClose = guardClose(onClose);

  // Déterminer la section en fonction du type de step + affaire
  function getSectionForStep(stepKey) {
    if (stepKey === 'preparation') {
      return AFFAIRE_TYPE_SECTIONS[eventInfo.affaireType] || 'prep_locations';
    }
    const stepDef = TASK_STEPS.find((s) => s.key === stepKey);
    return stepDef?.defaultSection || 'manual';
  }

  const isCourseSection = (section) =>
    section === 'courses' || section === 'retrait_client' || section === 'retour_client';

  // Mapping step → type d'événement d'affichage
  const STEP_TO_DISPLAY_TYPE = {
    preparation: 'preparation',
    prep_tournees: 'preparation',
    chargement: 'preparation',
    depart: 'depart',
    enlevement: 'enlevement',
    retour: 'retour',
    recuperation: 'recuperation',
    installation: 'installation',
  };

  // Mapping affaire type → catégorie d'affichage
  const AFFAIRE_TYPE_TO_CATEGORY = {
    Location: 'location',
    Prestation: 'prestation',
    Vente: 'vente',
    Installation: 'installation',
  };

  // ═══ Sauvegarde ═══
  const handleSave = async () => {
    if (enabledSteps.length === 0) {
      toast.warning('Sélectionnez au moins une étape');
      return;
    }

    setSaving(true);
    try {
      // Supprimer les anciennes tâches liées si elles existent
      if (hasExistingTasks) {
        await api.deleteTasksBySource(event.id);
      }

      // 1) Créer les événements d'affichage correspondants
      const displayEventSteps = getDisplayEventSteps(enabledSteps);
      const displayEventsToCreate = displayEventSteps.map((step) => {
        const s = steps[step.key];
        return {
          affaire_id: eventInfo.affaireNum || null,
          operation_id: operationId ? Number(operationId) : null,
          type: STEP_TO_DISPLAY_TYPE[step.key] || 'preparation',
          category: AFFAIRE_TYPE_TO_CATEGORY[eventInfo.affaireType] || 'prestation',
          date: s.date,
          period: s.period || null,
          time: s.time || null,
          comment: `${step.emoji} ${step.label} — ${eventLabel}${s.notes ? '\n' + s.notes : ''}`,
          client: eventLabel,
          location: eventInfo.location || '',
        };
      });

      let createdDisplayEvents = [];
      if (displayEventsToCreate.length > 0) {
        try {
          createdDisplayEvents = await api.createDisplayEventsBatch(displayEventsToCreate);
        } catch (e) {
          console.warn('Erreur création événements affichage (non bloquant):', e);
        }
      }
      const displayEventIds = new Map(
        displayEventSteps.map((step, index) => [step.key, createdDisplayEvents[index]?.id || null]),
      );

      // 2) Créer les tâches, liées aux display events si possible
      const tasksToCreate = enabledSteps.map((step) => {
        const s = steps[step.key];
        const displayEventId = displayEventIds.get(step.key) || null;
        const stepTitle = `${step.emoji} ${step.label}`;
        return {
          display_event_id: displayEventId,
          date: s.date,
          period: s.period || null,
          time: s.time || null,
          end_time: s.endTime || null,
          section: s.section || getSectionForStep(step.key),
          // Liée à l'affaire : le titre reste l'étape seule.
          title:
            affaireId || !eventInfo.cleanSummary
              ? stepTitle
              : `${stepTitle} — ${eventInfo.cleanSummary}`,
          notes: s.notes || '',
          source_type: sourceType,
          // Identifiant du modal (« affaire-849 ») : unique, donc la
          // suppression ne touche pas les autres tâches de l'affaire.
          source_id: event.id,
          google_event_title: affaireId ? eventLabel : eventInfo.cleanSummary || eventInfo.summary,
          affaire_num: eventInfo.affaireNum || null,
          operation_id: operationId ? Number(operationId) : null,
          status: STATUS.PENDING,
          location_address: s.locationAddress || null,
        };
      });

      await api.createTasksBatch(tasksToCreate);
      refreshBus.publish('planning');
      toast.success(
        `${tasksToCreate.length} tâche${tasksToCreate.length > 1 ? 's' : ''} créée${tasksToCreate.length > 1 ? 's' : ''}`,
      );
      // Passer la date de la première tâche pour naviguer automatiquement
      const firstTaskDate = tasksToCreate[0]?.date || null;
      resetDirty();
      onSave?.(firstTaskDate);
      onClose();
    } catch (err) {
      console.error('Erreur sauvegarde tâches:', err);
      toast.error('Erreur lors de la sauvegarde des tâches');
    } finally {
      setSaving(false);
    }
  };

  // ═══ Suppression des tâches liées ═══
  const handleDeleteAll = async () => {
    setDeleting(true);
    try {
      await api.deleteTasksBySource(event.id);
      refreshBus.publish('planning');
      toast.success('Tâches supprimées');
      resetDirty();
      onDelete?.();
      onClose();
    } catch (err) {
      toast.error('Erreur suppression');
    } finally {
      setDeleting(false);
    }
  };

  // ModalManager : <Modal> gère seul le portail #emag-modal-root et le z-index.
  return (
    <>
      <Modal open onClose={handleSafeClose} size="lg" className="etm-modal no-resize">
        <ModalHeader icon={<Calendar size={18} />} onClose={handleSafeClose}>
          <span className="etm-header-title">Définir les tâches</span>
          <span className="etm-event-title">{eventInfo.summary}</span>
        </ModalHeader>

        <ModalBody>
          <div className="etm-event-summary">
            {eventInfo.affaireNum && (
              <AffaireBadge numero={eventInfo.affaireNum} type={eventInfo.affaireType} showIcon />
            )}
            {eventInfo.startTime && (
              <span className="etm-badge time">
                <Clock size={12} /> {eventInfo.startTime}
                {eventInfo.endTime ? ` → ${eventInfo.endTime}` : ''}
              </span>
            )}
            {eventInfo.location && (
              <span className="etm-badge location">
                <MapPin size={12} /> {eventInfo.location}
              </span>
            )}
          </div>

          {selectedAffaire && (
            <FormField className="etm-field" label="Opération / bon de livraison">
              <Select
                value={operationId}
                onChange={(event) => setOperationId(event.target.value)}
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
              {(operationsError || affairesError) && (
                <p role="alert">{operationsError || affairesError}</p>
              )}
            </FormField>
          )}
          {eventInfo.affaireNum && affairesError && !selectedAffaire && (
            <p role="alert">{affairesError}</p>
          )}

          {/* Steps */}
          <div className="etm-steps">
            {visibleSteps.map((step) => {
              const s = steps[step.key];
              const Icon = step.icon;
              const planned = plannedByStep.get(step.key);
              return (
                <div
                  key={step.key}
                  className={`etm-step ${s.enabled ? 'enabled' : ''} ${planned ? 'planned' : ''}`}
                >
                  <div
                    className="etm-step-header"
                    role={planned ? undefined : 'button'}
                    tabIndex={planned ? -1 : 0}
                    onClick={planned ? undefined : () => toggleStep(step.key)}
                  >
                    <div
                      className={[
                        `etm-step-check ${s.enabled ? 'checked' : ''}`,
                        s.enabled && step.color ? 'u-dyn-background' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={s.enabled ? { '--u-background': step.color } : {}}
                    >
                      {s.enabled && <Check size={12} />}
                    </div>
                    <Icon
                      className={step.color ? 'u-dyn-color' : undefined}
                      size={16}
                      style={{ '--u-color': step.color }}
                    />
                    <span className="etm-step-label">{step.label}</span>
                    {planned && (
                      <span
                        className="etm-step-planned"
                        title="Une tâche existe déjà pour cette étape"
                      >
                        Déjà planifiée{planned.time ? ` · ${planned.time}` : ''}
                      </span>
                    )}
                  </div>

                  {s.enabled && (
                    <div className="etm-step-fields">
                      <div className="etm-field">
                        <label>Date</label>
                        <DateField
                          value={s.date}
                          onChange={(v) => updateStep(step.key, 'date', v)}
                        />
                      </div>
                      <div className="etm-field">
                        <label>Période</label>
                        <Select
                          value={s.period}
                          onChange={(e) => updateStep(step.key, 'period', e.target.value)}
                        >
                          <option value="AM">Matin (AM)</option>
                          <option value="PM">Après-midi (PM)</option>
                        </Select>
                      </div>
                      <div className="etm-field">
                        <label>Heure début</label>
                        <Input
                          type="time"
                          value={s.time}
                          onChange={(e) => updateStep(step.key, 'time', e.target.value)}
                        />
                      </div>
                      <div className="etm-field">
                        <label>Heure fin</label>
                        <Input
                          type="time"
                          value={s.endTime}
                          onChange={(e) => updateStep(step.key, 'endTime', e.target.value)}
                        />
                      </div>
                      <div className="etm-field full">
                        <label>Notes</label>
                        <Input
                          type="text"
                          placeholder="Notes..."
                          value={s.notes}
                          onChange={(e) => updateStep(step.key, 'notes', e.target.value)}
                        />
                      </div>
                      <div className="etm-field full">
                        <label>Type de tâche</label>
                        <Select
                          value={s.section}
                          onChange={(e) => updateStep(step.key, 'section', e.target.value)}
                        >
                          {SECTION_OPTIONS.map(([key, info]) => (
                            <option key={key} value={key}>
                              {info.emoji} {info.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                      {isCourseSection(s.section) && (
                        <div className="etm-field full">
                          <label>
                            <MapPin size={12} /> Lieu
                          </label>
                          <div className="etm-location-row">
                            <LocationSelect
                              aria-label="Lieu"
                              value={s.locationAddress}
                              onChange={(value) =>
                                updateStep(step.key, 'locationAddress', value || '')
                              }
                              locations={locations}
                              loading={locationsLoading}
                              error={locationsError}
                              placeholder="Adresse ou lieu…"
                              valueKey="address"
                              size="sm"
                            />
                            {s.locationAddress?.trim() && (
                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.locationAddress.trim())}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="etm-maps-link"
                                title="Ouvrir dans Google Maps"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MapPin size={14} />
                              </a>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </ModalBody>

        <ModalFooter className="etm-footer">
          {hasExistingTasks && (
            <Button
              variant="ghost"
              className="etm-btn danger"
              onClick={handleDeleteAll}
              disabled={deleting}
            >
              {deleting ? <Loader size={14} className="spin" /> : <AlertCircle size={14} />}
              Supprimer les tâches
            </Button>
          )}
          <div className="etm-footer-right">
            <Button variant="ghost" className="etm-btn secondary" onClick={handleSafeClose}>
              Annuler
            </Button>
            <Button
              variant="ghost"
              className="etm-btn primary"
              onClick={handleSave}
              disabled={saving || enabledSteps.length === 0}
            >
              {saving ? <Loader size={14} className="spin" /> : <Check size={14} />}
              {hasExistingTasks ? 'Mettre à jour' : 'Créer'} {enabledSteps.length} tâche
              {enabledSteps.length > 1 ? 's' : ''}
            </Button>
          </div>
        </ModalFooter>
      </Modal>
      {ConfirmDialogRenderer}
    </>
  );
}

export default EventTaskModal;
