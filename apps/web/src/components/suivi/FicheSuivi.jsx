/* ═══════════════════════════════════════════════════════════════
   FicheSuivi — Formulaire journalier d'un personnel
   Grille d'entrées AM/PM avec tâches, temps, commentaires
   ═══════════════════════════════════════════════════════════════ */

import {
  Calendar,
  Check,
  ChevronDown,
  GripVertical,
  Loader2,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  Button,
  DateField,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
  Textarea,
} from '@/design-system';

import api from '../../utils/api';
import { refreshBus } from '../../utils/refresh-bus';

function newEntry(period = 'AM', sortOrder = 0) {
  return {
    _key: crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36),
    period,
    task: '',
    time_spent: 0,
    comment: '',
    completed: 1,
    task_assignment_id: null,
    recurring_task_id: null,
    sort_order: sortOrder,
  };
}

function FicheSuivi({ sheet, onSave, saving }) {
  const [entries, setEntries] = useState([]);
  const [notes, setNotes] = useState('');
  const [dirty, setDirty] = useState(false);
  const autoSaveTimer = useRef(null);
  // Planning task picker (modal)
  const [planningTasks, setPlanningTasks] = useState([]);
  const [planningModalPeriod, setPlanningModalPeriod] = useState(null); // 'AM' | 'PM' | null
  const [planningSearch, setPlanningSearch] = useState('');
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [planningAssignmentError, setPlanningAssignmentError] = useState('');
  const [assigningPlanningTaskId, setAssigningPlanningTaskId] = useState(null);
  const [recurringTasks, setRecurringTasks] = useState([]);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [editingRecurringId, setEditingRecurringId] = useState(null); // id ou null
  const [recurringSaving, setRecurringSaving] = useState(false);
  const [recurringError, setRecurringError] = useState('');
  const [recurringForm, setRecurringForm] = useState({
    title: '',
    recurrence: 'daily',
    day_of_week: String(new Date().getDay()),
    day_of_month: String(new Date().getDate()),
    default_time_spent: 0,
    default_comment: '',
    period: 'AM',
  });
  // Postpone state
  const [postponeTarget, setPostponeTarget] = useState(null);
  const [postponeDate, setPostponeDate] = useState('');
  const [postponePeriod, setPostponePeriod] = useState('AM');
  const [postponeSaving, setPostponeSaving] = useState(false);
  const [postponeError, setPostponeError] = useState('');

  const loadRecurringTasks = useCallback(async () => {
    if (!sheet?.person_id) {
      setRecurringTasks([]);
      return;
    }
    try {
      const rows = await api.getSuiviRecurringTasks(sheet.person_id);
      setRecurringTasks(Array.isArray(rows) ? rows : []);
    } catch {
      setRecurringTasks([]);
    }
  }, [sheet?.person_id]);

  // Lorsqu'on déclenche nous-mêmes un save, la réponse du serveur (sheet.modified_at
  // mis à jour) ne doit PAS écraser le state local : l'utilisateur peut avoir
  // continué à taper entre l'envoi et la réponse. On consomme ce flag dans
  // l'effet de réhydratation pour ignorer l'écho de notre propre save.
  const skipNextSyncRef = useRef(false);
  const lastSheetIdRef = useRef(null);

  useEffect(() => {
    if (!sheet) return;
    const sameSheet = lastSheetIdRef.current === sheet.id;
    lastSheetIdRef.current = sheet.id;

    // Skip rehydration when the update originates from our own auto-save and
    // we're still on the same sheet (preserve in-flight user edits + focus).
    if (sameSheet && skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }

    setEntries((prev) => {
      const prevById = new Map(prev.filter((p) => p.id).map((p) => [p.id, p._key]));
      return (sheet.entries || []).map((e, i) => {
        // Préserve _key existant pour éviter le remount des <tr> (perte de
        // focus dans les inputs Tâche / Commentaire pendant la saisie après
        // un auto-save qui rafraîchit la fiche).
        const reusedKey = (e.id && prevById.get(e.id)) || prev[i]?._key;
        const _key =
          reusedKey ||
          e.id ||
          crypto.randomUUID?.() ||
          Math.random().toString(36).slice(2) + Date.now().toString(36);
        return { ...e, _key };
      });
    });
    setNotes(sheet.notes || '');
    setDirty(false);
    // dépend uniquement de l'identité de la fiche, pas du contenu (évite réhydration en boucle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet?.id, sheet?.modified_at]);

  // Fetch unassigned planning tasks for this date
  useEffect(() => {
    if (!sheet?.date) return;
    setLoadingTasks(true);
    api
      .getSuiviPlanningTasks(sheet.date)
      .then((res) => setPlanningTasks(Array.isArray(res) ? res : res.tasks || []))
      .catch(() => setPlanningTasks([]))
      .finally(() => setLoadingTasks(false));
  }, [sheet?.date]);

  useEffect(() => {
    loadRecurringTasks();
  }, [loadRecurringTasks]);

  // Lookup rapide des méta-données d'une tâche planning (affaire_type,
  // affaire_num, affaire_nom, title) à partir de son id. Sert à afficher
  // clairement la tâche pickée "Depuis planning" dans la grille.
  const planningMetaById = useMemo(() => {
    const map = new Map();
    for (const t of planningTasks) {
      map.set(t.id, {
        title: t.title || t.google_event_title || '',
        affaire_type: t.affaire_type || null,
        affaire_num: t.affaire_num || null,
        affaire_nom: t.affaire_nom || t.affaire_titre || null,
        section: t.section || null,
        time: t.time || null,
      });
    }
    return map;
  }, [planningTasks]);

  const existingIncompleteTaskIds = useMemo(
    () =>
      new Set(
        entries
          .filter((e) => e.completed !== 1)
          .map((e) => e.task_assignment_id)
          .filter(Boolean),
      ),
    [entries],
  );

  const alreadyDoneTaskIds = useMemo(
    () =>
      new Set(
        entries
          .filter((e) => e.completed === 1)
          .map((e) => e.task_assignment_id)
          .filter(Boolean),
      ),
    [entries],
  );

  const planningTaskGroups = useMemo(() => {
    const search = planningSearch.trim().toLowerCase();

    const filtered = planningTasks.filter((t) => {
      if (!search) return true;

      const haystack = [
        t.title,
        t.google_event_title,
        t.affaire_num,
        t.affaire_nom,
        t.affaire_titre,
        t.affaire_type,
        t.affaire_client,
        t.section,
        t.time,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(search);
    });

    const grouped = new Map();
    for (const task of filtered) {
      const groupKey = String(task.affaire_type || task.section || 'Autres').trim();
      if (!grouped.has(groupKey)) grouped.set(groupKey, []);
      grouped.get(groupKey).push(task);
    }

    return [...grouped.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'fr', { sensitivity: 'base' }))
      .map(([group, tasks]) => ({
        group,
        tasks: tasks.sort((a, b) => {
          const pa = String(a.period || '').localeCompare(String(b.period || ''));
          if (pa !== 0) return pa;
          return String(a.time || '').localeCompare(String(b.time || ''));
        }),
      }));
  }, [planningSearch, planningTasks]);

  const handlePickPlanningTask = useCallback(
    async (task, period) => {
      setPlanningAssignmentError('');
      setAssigningPlanningTaskId(task.id);
      try {
        if (sheet?.person_id && !task.deleted_at) {
          await api.updateTask(task.id, { person_id: sheet.person_id });
        }
      } catch (error) {
        console.error('Erreur affectation tâche:', error);
        setPlanningAssignmentError(
          "Impossible de synchroniser l'affectation de cette tâche. Réessayez.",
        );
        return;
      } finally {
        setAssigningPlanningTaskId(null);
      }

      const entry = {
        _key:
          crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36),
        period,
        task: task.title,
        time_spent: 0,
        comment: task.notes || '',
        completed: null,
        task_assignment_id: task.id,
        recurring_task_id: null,
        sort_order: entries.length,
      };
      setEntries((prev) => [...prev, entry]);
      // On NE retire PAS la tâche de planningTasks : on garde la liste complète
      // pour pouvoir résoudre les méta (type / num / nom d'affaire) à
      // l'affichage de la ligne. Le filtrage des tâches déjà pickées se fait
      // via `existingIncompleteTaskIds` dans renderSection.
      setDirty(true);
      setPlanningModalPeriod(null);
    },
    [entries.length, sheet],
  );

  const handleEntryChange = useCallback((key, field, value) => {
    setEntries((prev) => prev.map((e) => (e._key === key ? { ...e, [field]: value } : e)));
    setDirty(true);
  }, []);

  const handleAddEntry = useCallback((period = 'AM') => {
    setEntries((prev) => [...prev, newEntry(period, prev.length)]);
    setDirty(true);
  }, []);

  const handleRemoveEntry = useCallback((key) => {
    setEntries((prev) => prev.filter((e) => e._key !== key));
    setDirty(true);
  }, []);

  const handleToggleCompleted = useCallback((key) => {
    setEntries((prev) =>
      prev.map((e) => {
        if (e._key !== key) return e;
        // Cycle 2 états : null/0(non fait) → 1(fait) → null(non fait)
        const next = e.completed === 1 ? null : 1;
        return { ...e, completed: next };
      }),
    );
    setDirty(true);
  }, []);

  const handleMarkAllDone = useCallback(() => {
    setEntries((prev) => prev.map((e) => ({ ...e, completed: 1 })));
    setDirty(true);
  }, []);

  const handleSave = useCallback(
    (status) => {
      const cleanEntries = entries.map((e, i) => ({
        id: e.id || undefined,
        period: e.period,
        task: e.task,
        time_spent: parseInt(e.time_spent, 10) || 0,
        comment: e.comment || '',
        completed: e.completed === 1 ? 1 : e.completed === 0 ? 0 : null,
        task_assignment_id: e.task_assignment_id || null,
        recurring_task_id: e.recurring_task_id || null,
        sort_order: i,
      }));
      // Marque l'écho serveur du save comme à ignorer (préserve la saisie
      // en cours si l'utilisateur tape pendant l'aller-retour API).
      skipNextSyncRef.current = true;
      onSave({ status, notes, entries: cleanEntries });
      setDirty(false);
    },
    [entries, notes, onSave],
  );

  const isValidated = false; // La fiche est toujours éditable

  // Auto-save débouncé — sauvegarde 600ms après la dernière modification
  useEffect(() => {
    if (!dirty) return;
    clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      handleSave('draft');
    }, 600);
    return () => clearTimeout(autoSaveTimer.current);
  }, [entries, notes, dirty, handleSave]);

  const amEntries = entries.filter((e) => e.period === 'AM');
  const pmEntries = entries.filter((e) => e.period === 'PM');
  // Saisie du temps : décomposé en heures (0–8) et minutes par tranches de
  // 10 (0/10/20/30/40/50). Le state `time_spent` reste stocké en minutes.
  const HOUR_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const MINUTE_OPTIONS = [0, 10, 20, 30, 40, 50];
  const totalMinutes = entries.reduce((s, e) => s + (parseInt(e.time_spent, 10) || 0), 0);
  const totalTimeLabel =
    totalMinutes >= 60
      ? `${Math.floor(totalMinutes / 60)}h${totalMinutes % 60 > 0 ? ` ${totalMinutes % 60}min` : ''}`
      : `${totalMinutes} min`;
  const totalDone = entries.filter((e) => e.completed === 1).length;
  const allDone = entries.length > 0 && totalDone === entries.length;
  const dayContext = sheet?.day_context || {};
  const dayAvailabilitiesRaw = Array.isArray(dayContext.availabilities)
    ? dayContext.availabilities
    : [];
  const dayEnterprisePresence = dayAvailabilitiesRaw.filter((a) => a.type === 'entreprise');
  const dayAvailabilities = dayAvailabilitiesRaw.filter((a) => a.type !== 'entreprise');
  const dayMissions = Array.isArray(dayContext.missions) ? dayContext.missions : [];
  const dayPlanningAffairesRaw = Array.isArray(dayContext.planning_affaires)
    ? dayContext.planning_affaires
    : [];
  const entryAffaireNums = new Set(
    entries.map((e) => (e.affaire_num || '').toString().trim().toUpperCase()).filter(Boolean),
  );
  const dayPlanningAffaires = [...dayPlanningAffairesRaw].sort((a, b) => {
    const aNum = (a.affaire_num || '').toString().trim().toUpperCase();
    const bNum = (b.affaire_num || '').toString().trim().toUpperCase();
    const aMaterialized = aNum ? entryAffaireNums.has(aNum) : false;
    const bMaterialized = bNum ? entryAffaireNums.has(bNum) : false;
    if (aMaterialized !== bMaterialized) return aMaterialized ? 1 : -1;
    return (a.affaire_label || a.affaire_num || '').localeCompare(
      b.affaire_label || b.affaire_num || '',
      'fr',
      { sensitivity: 'base' },
    );
  });

  const getAvailabilityStatusLabel = (status) => {
    if (status === 'approved') return 'Approuvé';
    if (status === 'pending') return 'En attente';
    if (status === 'rejected') return 'Refusé';
    return 'Statut inconnu';
  };

  const getAvailabilityStatusClass = (status) => {
    if (status === 'approved') return 'fiche-context-status-approved';
    if (status === 'pending') return 'fiche-context-status-pending';
    if (status === 'rejected') return 'fiche-context-status-rejected';
    return 'fiche-context-status-unknown';
  };

  const getMissionTypeClass = (mission) => {
    const rawType = (mission.affaire_type || mission.affaire || '').toString().toLowerCase();
    if (rawType.includes('prestation')) return 'fiche-mission-type-prestation';
    if (rawType.includes('location')) return 'fiche-mission-type-location';
    if (rawType.includes('vente')) return 'fiche-mission-type-vente';
    if (rawType.includes('installation')) return 'fiche-mission-type-installation';
    return 'fiche-mission-type-autre';
  };

  const getMissionStatusLabel = (status) => {
    if (status === 'confirmed') return 'Confirmée';
    if (status === 'draft') return 'Brouillon';
    if (status === 'cancelled') return 'Annulée';
    return status || 'Statut';
  };

  const getMissionStatusClass = (status) => {
    if (status === 'confirmed') return 'fiche-mission-status-confirmed';
    if (status === 'draft') return 'fiche-mission-status-draft';
    if (status === 'cancelled') return 'fiche-mission-status-cancelled';
    return 'fiche-mission-status-unknown';
  };

  const resetRecurringForm = (defaultPeriod = 'AM') => {
    const now = new Date(sheet?.date ? `${sheet.date}T12:00:00` : Date.now());
    setRecurringForm({
      title: '',
      recurrence: 'daily',
      day_of_week: String(now.getDay()),
      day_of_month: String(now.getDate()),
      default_time_spent: 0,
      default_comment: '',
      period: defaultPeriod,
    });
    setEditingRecurringId(null);
    setRecurringError('');
  };

  const isRecurringDueForSheet = (payload) => {
    if (!sheet?.date) return false;
    const d = new Date(`${sheet.date}T12:00:00`);
    if (Number.isNaN(d.getTime())) return false;
    if (payload.recurrence === 'daily') return true;
    if (payload.recurrence === 'weekly') return d.getDay() === Number(payload.day_of_week);
    if (payload.recurrence === 'monthly') return d.getDate() === Number(payload.day_of_month);
    return false;
  };

  const handleCreateRecurring = async () => {
    if (!sheet?.person_id) return;
    if (!recurringForm.title.trim()) {
      setRecurringError('Le titre est requis');
      return;
    }

    setRecurringSaving(true);
    setRecurringError('');
    try {
      const payload = {
        title: recurringForm.title.trim(),
        period: recurringForm.period,
        recurrence: recurringForm.recurrence,
        day_of_week:
          recurringForm.recurrence === 'weekly' ? Number(recurringForm.day_of_week) : null,
        day_of_month:
          recurringForm.recurrence === 'monthly' ? Number(recurringForm.day_of_month) : null,
        default_time_spent: Number(recurringForm.default_time_spent) || 0,
        default_comment: recurringForm.default_comment || '',
      };

      const created = await api.createSuiviRecurringTask(sheet.person_id, payload);
      setRecurringTasks((prev) => [created, ...prev]);
      refreshBus.publish('suivi');

      if (isRecurringDueForSheet(payload)) {
        const entry = {
          _key:
            crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36),
          period: payload.period || 'AM',
          task: payload.title,
          time_spent: payload.default_time_spent,
          comment: payload.default_comment,
          completed: null,
          task_assignment_id: null,
          recurring_task_id: created?.id || null,
          sort_order: entries.length,
        };
        setEntries((prev) => [...prev, entry]);
        setDirty(true);
      }

      await loadRecurringTasks();
      resetRecurringForm();
    } catch (e) {
      setRecurringError(e?.message || 'Erreur lors de la création');
    } finally {
      setRecurringSaving(false);
    }
  };

  const handleDeleteRecurring = async (id) => {
    try {
      await api.deleteSuiviRecurringTask(id);
      await loadRecurringTasks();
      refreshBus.publish('suivi');
    } catch (e) {
      setRecurringError('Suppression impossible');
    }
  };

  const handleStartEditRecurring = (r) => {
    setRecurringForm({
      title: r.title,
      recurrence: r.recurrence,
      day_of_week:
        r.day_of_week !== null && r.day_of_week !== undefined ? String(r.day_of_week) : '1',
      day_of_month:
        r.day_of_month !== null && r.day_of_month !== undefined ? String(r.day_of_month) : '1',
      default_time_spent: r.default_time_spent ?? 0,
      default_comment: r.default_comment || '',
      period: r.period || 'AM',
    });
    setEditingRecurringId(r.id);
    setRecurringError('');
    setShowRecurringModal(true);
  };

  const handleUpdateRecurring = async () => {
    if (!editingRecurringId) return;
    if (!recurringForm.title.trim()) {
      setRecurringError('Le titre est requis');
      return;
    }
    setRecurringSaving(true);
    setRecurringError('');
    try {
      const payload = {
        title: recurringForm.title.trim(),
        period: recurringForm.period,
        recurrence: recurringForm.recurrence,
        day_of_week:
          recurringForm.recurrence === 'weekly' ? Number(recurringForm.day_of_week) : null,
        day_of_month:
          recurringForm.recurrence === 'monthly' ? Number(recurringForm.day_of_month) : null,
        default_time_spent: Number(recurringForm.default_time_spent) || 0,
        default_comment: recurringForm.default_comment || '',
      };
      const updated = await api.updateSuiviRecurringTask(editingRecurringId, payload);
      setRecurringTasks((prev) => prev.map((r) => (r.id === editingRecurringId ? updated : r)));
      refreshBus.publish('suivi');
      await loadRecurringTasks();
      resetRecurringForm();
    } catch (e) {
      setRecurringError(e?.message || 'Erreur lors de la mise à jour');
    } finally {
      setRecurringSaving(false);
    }
  };

  const handlePostponeEntry = async () => {
    if (!postponeTarget || !postponeDate) return;
    setPostponeSaving(true);
    setPostponeError('');
    try {
      const result = await api.postponeSuiviEntry(postponeTarget.id, postponeDate, postponePeriod);
      setEntries((prev) =>
        prev.map((e) =>
          e._key === postponeTarget._key
            ? {
                ...e,
                comment:
                  result.updated_comment || `→ Reporté au ${postponeDate} (${postponePeriod})`,
              }
            : e,
        ),
      );
      refreshBus.publish('suivi');
      setPostponeTarget(null);
      setDirty(false);
    } catch (err) {
      setPostponeError(err?.message || 'Erreur lors du report');
    } finally {
      setPostponeSaving(false);
    }
  };

  const formatRecurringLabel = (r) => {
    if (r.recurrence === 'daily') return 'Chaque jour';
    if (r.recurrence === 'weekly') {
      const days = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
      return `Chaque ${days[Number(r.day_of_week)] || '?'}`;
    }
    if (r.recurrence === 'monthly') return `Chaque mois le ${r.day_of_month}`;
    return r.recurrence;
  };

  const renderEntryRow = (entry) => {
    const isPostponing = postponeTarget?._key === entry._key;
    const planningMeta = entry.task_assignment_id
      ? planningMetaById.get(entry.task_assignment_id)
      : null;
    const totalMin = parseInt(entry.time_spent, 10) || 0;
    const hours = Math.floor(totalMin / 60);
    const minutes = totalMin % 60;
    const handleHoursChange = (h) => {
      const next = Math.max(0, Math.min(8, parseInt(h, 10) || 0)) * 60 + minutes;
      handleEntryChange(entry._key, 'time_spent', next);
    };
    const handleMinutesChange = (m) => {
      const next = hours * 60 + Math.max(0, Math.min(50, parseInt(m, 10) || 0));
      handleEntryChange(entry._key, 'time_spent', next);
    };
    return (
      <Fragment key={entry._key}>
        <tr className={`fiche-row ${entry.completed === 1 ? 'completed' : ''}`}>
          <td className="fiche-col-grip">
            <GripVertical size={14} className="grip-icon" />
          </td>
          <td className="fiche-col-task">
            <div className="fiche-task-cell">
              {planningMeta && (planningMeta.affaire_num || planningMeta.affaire_nom) && (
                <div className="fiche-task-planning-meta" title="Tâche issue du planning">
                  <Calendar size={11} className="fiche-task-planning-icon" />
                  {planningMeta.affaire_type && (
                    <span
                      className={`fiche-task-planning-badge fiche-task-planning-badge--${planningMeta.affaire_type.toLowerCase().replace(/\s+/g, '-')}`}
                    >
                      {planningMeta.affaire_type}
                    </span>
                  )}
                  {planningMeta.affaire_num && (
                    <span
                      className={`fiche-task-planning-num fiche-affaire-pill fiche-affaire-pill--${(planningMeta.affaire_type || 'autre').toLowerCase().replace(/\s+/g, '-')}`}
                    >
                      #{planningMeta.affaire_num}
                    </span>
                  )}
                  {planningMeta.affaire_nom && (
                    <span className="fiche-task-planning-name">{planningMeta.affaire_nom}</span>
                  )}
                </div>
              )}
              <div className="fiche-task-input-row">
                <Input
                  type="text"
                  value={entry.task}
                  onChange={(e) => handleEntryChange(entry._key, 'task', e.target.value)}
                  placeholder="Description de la tâche…"
                  className="fiche-input fiche-input-task"
                  disabled={isValidated}
                />
                {entry.task_assignment_id && !planningMeta && (
                  <span className="fiche-tag-planned" title="Tâche planifiée">
                    📋
                  </span>
                )}
              </div>
            </div>
          </td>
          <td className="fiche-col-time">
            <div className="fiche-time-picker">
              <Select
                value={hours}
                onChange={(e) => handleHoursChange(e.target.value)}
                className="fiche-input fiche-input-time-h"
                disabled={isValidated}
                aria-label="Heures"
                title="Heures"
              >
                {HOUR_OPTIONS.map((h) => (
                  <option key={h} value={h}>
                    {h}h
                  </option>
                ))}
              </Select>
              <Select
                value={minutes}
                onChange={(e) => handleMinutesChange(e.target.value)}
                className="fiche-input fiche-input-time-m"
                disabled={isValidated}
                aria-label="Minutes"
                title="Minutes (tranches de 10)"
              >
                {MINUTE_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m.toString().padStart(2, '0')}
                  </option>
                ))}
              </Select>
            </div>
          </td>
          <td className="fiche-col-comment">
            <Input
              type="text"
              value={entry.comment || ''}
              onChange={(e) => handleEntryChange(entry._key, 'comment', e.target.value)}
              placeholder="Commentaire…"
              className="fiche-input fiche-input-comment"
              disabled={isValidated}
            />
          </td>
          <td className="fiche-col-done">
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              className={`fiche-check-btn ${entry.completed === 1 ? 'checked' : ''}`}
              onClick={() => handleToggleCompleted(entry._key)}
              disabled={isValidated}
              title={entry.completed === 1 ? 'Fait — cliquer pour annuler' : 'Marquer comme fait'}
              aria-label={
                entry.completed === 1 ? 'Fait — cliquer pour annuler' : 'Marquer comme fait'
              }
            >
              {entry.completed === 1 ? <Check size={16} /> : <Square size={16} />}
            </Button>
          </td>
          <td className="fiche-col-actions">
            {!isValidated && entry.recurring_task_id && entry.id && (
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                className={`fiche-postpone-btn ${isPostponing ? 'active' : ''}`}
                onClick={() => {
                  if (isPostponing) {
                    setPostponeTarget(null);
                    return;
                  }
                  const tomorrow = new Date(
                    `${sheet?.date || new Date().toISOString().split('T')[0]}T12:00:00`,
                  );
                  tomorrow.setDate(tomorrow.getDate() + 1);
                  setPostponeDate(tomorrow.toISOString().split('T')[0]);
                  setPostponePeriod(entry.period || 'AM');
                  setPostponeTarget(entry);
                  setPostponeError('');
                }}
                title="Reporter cette tâche à une autre date"
                aria-label="Reporter cette tâche"
              >
                ➔
              </Button>
            )}
            {!isValidated && (
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                className="fiche-delete-btn"
                onClick={() => handleRemoveEntry(entry._key)}
                title="Supprimer"
                aria-label="Supprimer l'entrée"
              >
                <Trash2 size={14} />
              </Button>
            )}
          </td>
        </tr>
        {isPostponing && (
          <tr className="fiche-row-postpone">
            <td colSpan={6}>
              <div className="fiche-postpone-form">
                <span className="fiche-postpone-label">Reporter au :</span>
                <DateField
                  className="fiche-input fiche-postpone-date"
                  value={postponeDate}
                  onChange={(v) => setPostponeDate(v)}
                  ariaLabel="Reporter à la date"
                />
                <Select
                  className="fiche-input fiche-postpone-period"
                  value={postponePeriod}
                  onChange={(e) => setPostponePeriod(e.target.value)}
                >
                  <option value="AM">Matin (AM)</option>
                  <option value="PM">Après-midi (PM)</option>
                </Select>
                {postponeError && <span className="fiche-postpone-error">{postponeError}</span>}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handlePostponeEntry}
                  disabled={postponeSaving || !postponeDate}
                >
                  {postponeSaving ? <Loader2 size={12} className="animate-spin" /> : null}
                  Confirmer
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setPostponeTarget(null)}>
                  Annuler
                </Button>
              </div>
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  const renderSection = (label, sectionEntries, period) => {
    return (
      <div className="fiche-section">
        <div className="fiche-section-header">
          <h4>{label}</h4>
          {!isValidated && (
            <div className="fiche-section-actions">
              <Button
                variant="secondary"
                size="sm"
                className="fiche-add-btn"
                onClick={() => handleAddEntry(period)}
              >
                <Plus size={14} /> Ajouter
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="fiche-add-btn fiche-add-btn-planning"
                onClick={() => setPlanningModalPeriod(period)}
              >
                <Calendar size={14} /> Depuis planning
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="fiche-add-btn fiche-add-btn-recurring"
                onClick={() => {
                  resetRecurringForm(period);
                  loadRecurringTasks();
                  setShowRecurringModal(true);
                }}
              >
                ⟳ Récurrente
                <ChevronDown size={12} />
              </Button>
              {loadingTasks && <Loader2 size={14} className="animate-spin" />}
            </div>
          )}
        </div>
        {sectionEntries.length > 0 ? (
          <table className="fiche-table">
            <thead>
              <tr>
                <th style={{ width: 30 }} />
                <th>Tâche</th>
                <th style={{ width: 90 }}>Temps</th>
                <th>Commentaire</th>
                <th style={{ width: 50 }}>Fait</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>{sectionEntries.map(renderEntryRow)}</tbody>
          </table>
        ) : (
          <p className="fiche-empty">Aucune tâche pour cette période</p>
        )}
      </div>
    );
  };

  return (
    <div className="fiche-suivi">
      {(dayAvailabilities.length > 0 ||
        dayEnterprisePresence.length > 0 ||
        dayMissions.length > 0 ||
        dayPlanningAffaires.length > 0) && (
        <div className="fiche-day-context">
          <h4>Contexte du jour</h4>
          <div className="fiche-context-grid">
            {dayAvailabilities.length > 0 && (
              <div className="fiche-context-card fiche-context-card-unavailability">
                <div className="fiche-context-title">Congés / indisponibilités</div>
                <ul className="fiche-context-list">
                  {dayAvailabilities.map((a) => (
                    <li key={`av-${a.id}`}>
                      <span className="fiche-context-label">
                        {a.type_label || a.type || 'Indisponible'}
                      </span>
                      {a.reason ? <span className="fiche-context-meta"> - {a.reason}</span> : null}
                      <span
                        className={`fiche-context-status ${getAvailabilityStatusClass(a.status)}`}
                      >
                        {getAvailabilityStatusLabel(a.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {dayEnterprisePresence.length > 0 && (
              <div className="fiche-context-card fiche-context-card-mission">
                <div className="fiche-context-title">Présence entreprise</div>
                <ul className="fiche-context-list">
                  {dayEnterprisePresence.map((a) => (
                    <li key={`ep-${a.id}`}>
                      <span className="fiche-context-label">{a.type_label || 'Entreprise'}</span>
                      {a.reason ? <span className="fiche-context-meta"> - {a.reason}</span> : null}
                      <span className="fiche-context-status fiche-context-status-approved">
                        Présent
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {dayMissions.length > 0 && (
              <div className="fiche-context-card fiche-context-card-mission">
                <div className="fiche-context-title">Prestations / missions</div>
                <ul className="fiche-context-list">
                  {dayMissions.map((m) => (
                    <li key={`ms-${m.id}`}>
                      <span className={`fiche-context-badge ${getMissionTypeClass(m)}`}>
                        {m.affaire_type || m.affaire || 'Mission'}
                      </span>
                      <span className="fiche-context-label">
                        {m.title || m.affaire || `Mission #${m.id}`}
                      </span>
                      {m.client_name ? (
                        <span className="fiche-context-meta"> - {m.client_name}</span>
                      ) : null}
                      <span className={`fiche-context-status ${getMissionStatusClass(m.status)}`}>
                        {getMissionStatusLabel(m.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {dayPlanningAffaires.length > 0 && (
              <div className="fiche-context-card fiche-context-card-mission">
                <div className="fiche-context-title">Affectations planning</div>
                <ul className="fiche-context-list">
                  {dayPlanningAffaires.map((a) => (
                    <li key={`pa-${a.affaire_num}`}>
                      <span className={`fiche-context-badge ${getMissionTypeClass(a)}`}>
                        {a.affaire_type || 'Affaire'}
                      </span>
                      <span className="fiche-context-label">
                        {a.affaire_label || a.affaire_num}
                      </span>
                      {a.affaire_client ? (
                        <span className="fiche-context-meta"> - {a.affaire_client}</span>
                      ) : null}
                      {a.affaire_num &&
                      !entryAffaireNums.has(a.affaire_num.toString().trim().toUpperCase()) ? (
                        <span className="fiche-context-status fiche-context-status-pending">
                          À traiter
                        </span>
                      ) : (
                        <span className="fiche-context-status fiche-context-status-approved">
                          Déjà en tâches
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {renderSection('🌅 Matin (AM)', amEntries, 'AM')}
      {renderSection('🌇 Après-midi (PM)', pmEntries, 'PM')}

      <Modal
        open={!!planningModalPeriod}
        onClose={() => setPlanningModalPeriod(null)}
        className="suivi-planning-modal"
      >
        <ModalHeader
          title={`Depuis planning - ${planningModalPeriod === 'PM' ? 'Après-midi' : 'Matin'}`}
          subtitle={`${planningTasks.length} tâche(s) du jour disponibles, y compris terminées effacées`}
          onClose={() => setPlanningModalPeriod(null)}
        />
        <ModalBody>
          {planningAssignmentError && (
            <p className="fiche-planning-error" role="alert">
              {planningAssignmentError}
            </p>
          )}
          <div className="suivi-planning-modal-tools">
            <Input
              value={planningSearch}
              onChange={(e) => setPlanningSearch(e.target.value)}
              placeholder="Rechercher: titre, affaire, client..."
            />
          </div>

          <div className="suivi-planning-modal-list">
            {planningTaskGroups.length === 0 ? (
              <p className="fiche-empty">Aucune tâche ne correspond aux filtres.</p>
            ) : (
              planningTaskGroups.map(({ group, tasks }) => (
                <div key={group} className="suivi-planning-group">
                  <div className="suivi-planning-group-title">{group}</div>
                  <div className="suivi-planning-group-items">
                    {tasks.map((t) => {
                      const inCurrentSheet = existingIncompleteTaskIds.has(t.id);
                      const alreadyDoneInSheet = alreadyDoneTaskIds.has(t.id);
                      const clearedDone = t.status === 'done' && !!t.deleted_at;
                      const rolledTask = t.is_rolled === 1 || !!t.rolled_from_date;

                      return (
                        <Button
                          type="button"
                          key={t.id}
                          className={`suivi-planning-item ${rolledTask ? 'is-rolled' : ''}`}
                          onClick={() => handlePickPlanningTask(t, planningModalPeriod || 'AM')}
                          disabled={
                            inCurrentSheet ||
                            !planningModalPeriod ||
                            assigningPlanningTaskId !== null
                          }
                          title={
                            inCurrentSheet
                              ? 'Déjà présente dans cette fiche'
                              : 'Ajouter cette tâche à la fiche'
                          }
                        >
                          <div className="suivi-planning-item-main">
                            <div className="suivi-planning-item-title">
                              {t.title || t.google_event_title || 'Tâche sans nom'}
                            </div>
                            <div className="suivi-planning-item-meta">
                              {t.affaire_num ? (
                                <span
                                  className={`fiche-affaire-pill fiche-affaire-pill--${(t.affaire_type || 'autre').toLowerCase().replace(/\s+/g, '-')}`}
                                >
                                  #{t.affaire_num}
                                </span>
                              ) : null}
                              {t.affaire_nom || t.affaire_titre ? (
                                <span>{t.affaire_nom || t.affaire_titre}</span>
                              ) : null}
                              {t.affaire_client ? <span>{t.affaire_client}</span> : null}
                            </div>
                          </div>
                          <div className="suivi-planning-item-badges">
                            {t.section ? (
                              <span className="suivi-planning-badge">{t.section}</span>
                            ) : null}
                            {t.time ? <span className="suivi-planning-badge">{t.time}</span> : null}
                            {alreadyDoneInSheet ? (
                              <span className="suivi-planning-badge is-done">Déjà faite ici</span>
                            ) : null}
                            {t.status === 'done' ? (
                              <span className="suivi-planning-badge is-done">Terminée</span>
                            ) : (
                              <span className="suivi-planning-badge is-pending">À faire</span>
                            )}
                            {clearedDone ? (
                              <span className="suivi-planning-badge is-cleared">Effacée</span>
                            ) : null}
                            {rolledTask ? (
                              <span className="suivi-planning-badge is-rolled">
                                Reportée{t.rolled_from_date ? ` (${t.rolled_from_date})` : ''}
                              </span>
                            ) : null}
                          </div>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setPlanningModalPeriod(null)}>
            Fermer
          </Button>
        </ModalFooter>
      </Modal>

      <Modal
        open={showRecurringModal}
        onClose={() => {
          setShowRecurringModal(false);
          resetRecurringForm(recurringForm.period || 'AM');
        }}
        className="suivi-recurring-modal"
      >
        <ModalHeader
          title="Gestion des tâches récurrentes"
          subtitle="Créer, modifier et supprimer les tâches AM/PM"
          onClose={() => {
            setShowRecurringModal(false);
            resetRecurringForm(recurringForm.period || 'AM');
          }}
        />
        <ModalBody>
          <div className="suivi-recurring-grid">
            <div className="suivi-recurring-form">
              <div className="fiche-recurring-row">
                <Input
                  type="text"
                  className="fiche-recurring-input"
                  placeholder="Titre de la tâche"
                  value={recurringForm.title}
                  onChange={(e) => setRecurringForm((prev) => ({ ...prev, title: e.target.value }))}
                />
              </div>
              <div className="fiche-recurring-row fiche-recurring-row-grid">
                <Select
                  className="fiche-recurring-input"
                  value={recurringForm.recurrence}
                  onChange={(e) =>
                    setRecurringForm((prev) => ({ ...prev, recurrence: e.target.value }))
                  }
                >
                  <option value="daily">Journalière</option>
                  <option value="weekly">Hebdomadaire</option>
                  <option value="monthly">Mensuelle</option>
                </Select>
                <div className="fiche-time-picker">
                  <Select
                    className="fiche-recurring-input fiche-input-time-h"
                    value={Math.floor((Number(recurringForm.default_time_spent) || 0) / 60)}
                    onChange={(e) => {
                      const m = (Number(recurringForm.default_time_spent) || 0) % 60;
                      const h = Math.max(0, Math.min(8, parseInt(e.target.value, 10) || 0));
                      setRecurringForm((prev) => ({ ...prev, default_time_spent: h * 60 + m }));
                    }}
                    aria-label="Heures"
                    title="Heures"
                  >
                    {HOUR_OPTIONS.map((h) => (
                      <option key={`rthm-${h}`} value={h}>
                        {h}h
                      </option>
                    ))}
                  </Select>
                  <Select
                    className="fiche-recurring-input fiche-input-time-m"
                    value={(Number(recurringForm.default_time_spent) || 0) % 60}
                    onChange={(e) => {
                      const h = Math.floor((Number(recurringForm.default_time_spent) || 0) / 60);
                      const m = Math.max(0, Math.min(50, parseInt(e.target.value, 10) || 0));
                      setRecurringForm((prev) => ({ ...prev, default_time_spent: h * 60 + m }));
                    }}
                    aria-label="Minutes"
                    title="Minutes (tranches de 10)"
                  >
                    {MINUTE_OPTIONS.map((m) => (
                      <option key={`rtmm-${m}`} value={m}>
                        {m.toString().padStart(2, '0')}
                      </option>
                    ))}
                  </Select>
                </div>
                <Select
                  className="fiche-recurring-input"
                  value={recurringForm.period}
                  onChange={(e) =>
                    setRecurringForm((prev) => ({ ...prev, period: e.target.value }))
                  }
                  title="Période de la tâche"
                >
                  <option value="AM">Matin (AM)</option>
                  <option value="PM">Après-midi (PM)</option>
                </Select>
              </div>

              {recurringForm.recurrence === 'weekly' && (
                <div className="fiche-recurring-row">
                  <Select
                    className="fiche-recurring-input"
                    value={recurringForm.day_of_week}
                    onChange={(e) =>
                      setRecurringForm((prev) => ({ ...prev, day_of_week: e.target.value }))
                    }
                  >
                    <option value="1">Lundi</option>
                    <option value="2">Mardi</option>
                    <option value="3">Mercredi</option>
                    <option value="4">Jeudi</option>
                    <option value="5">Vendredi</option>
                    <option value="6">Samedi</option>
                    <option value="0">Dimanche</option>
                  </Select>
                </div>
              )}

              {recurringForm.recurrence === 'monthly' && (
                <div className="fiche-recurring-row">
                  <Input
                    type="number"
                    min={1}
                    max={31}
                    className="fiche-recurring-input"
                    value={recurringForm.day_of_month}
                    onChange={(e) =>
                      setRecurringForm((prev) => ({ ...prev, day_of_month: e.target.value }))
                    }
                  />
                </div>
              )}

              <div className="fiche-recurring-row">
                <Input
                  type="text"
                  className="fiche-recurring-input"
                  placeholder="Commentaire par défaut (optionnel)"
                  value={recurringForm.default_comment}
                  onChange={(e) =>
                    setRecurringForm((prev) => ({ ...prev, default_comment: e.target.value }))
                  }
                />
              </div>

              {recurringError ? (
                <div className="fiche-recurring-error">{recurringError}</div>
              ) : null}

              <div className="fiche-recurring-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    editingRecurringId ? handleUpdateRecurring() : handleCreateRecurring()
                  }
                  disabled={recurringSaving}
                >
                  {recurringSaving ? <Loader2 size={12} className="animate-spin" /> : null}
                  {editingRecurringId ? 'Enregistrer' : 'Créer'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => resetRecurringForm(recurringForm.period || 'AM')}
                >
                  Réinitialiser
                </Button>
              </div>
            </div>

            <div className="suivi-recurring-list-panel">
              {recurringTasks.length > 0 ? (
                <ul className="fiche-recurring-list">
                  {recurringTasks
                    .sort((a, b) => {
                      const pa = String(a.period || '').localeCompare(String(b.period || ''));
                      if (pa !== 0) return pa;
                      return String(a.title || '').localeCompare(String(b.title || ''), 'fr', {
                        sensitivity: 'base',
                      });
                    })
                    .map((r) => (
                      <li key={r.id}>
                        <span>
                          <strong>{r.period || 'AM'}</strong> - {r.title}
                        </span>
                        <span className="fiche-recurring-chip">{formatRecurringLabel(r)}</span>
                        <span
                          className={`fiche-recurring-chip ${r.active === 1 ? '' : 'is-inactive'}`}
                        >
                          {r.active === 1 ? 'Active' : 'Inactive'}
                        </span>
                        <Button
                          type="button"
                          className="fiche-recurring-edit"
                          onClick={() => handleStartEditRecurring(r)}
                          title="Modifier"
                        >
                          ✎
                        </Button>
                        <Button
                          type="button"
                          className="fiche-recurring-delete"
                          onClick={() => handleDeleteRecurring(r.id)}
                          title="Supprimer"
                        >
                          <Trash2 size={12} />
                        </Button>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="fiche-empty">Aucune tâche récurrente créée.</p>
              )}
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button
            variant="secondary"
            onClick={() => {
              setShowRecurringModal(false);
              resetRecurringForm(recurringForm.period || 'AM');
            }}
          >
            Fermer
          </Button>
        </ModalFooter>
      </Modal>

      {/* Notes */}
      <div className="fiche-notes">
        <label>Notes de la journée</label>
        <Textarea
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setDirty(true);
          }}
          placeholder="Notes, remarques, incidents…"
          rows={3}
          disabled={isValidated}
        />
      </div>

      {/* Récap + Actions */}
      <div className="fiche-footer">
        <div className="fiche-summary">
          <span>
            {totalDone}/{entries.length} tâches effectuées
          </span>
          <span>—</span>
          <span>{totalTimeLabel} total</span>
          {saving && <Loader2 size={14} className="animate-spin" />}
        </div>
        <div className="fiche-footer-actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleMarkAllDone}
            disabled={isValidated || entries.length === 0 || allDone}
            title="Marquer toutes les tâches de la journée comme faites"
          >
            <Check size={14} /> Tout marquer fait
          </Button>
        </div>
      </div>
    </div>
  );
}

export default memo(FicheSuivi);
