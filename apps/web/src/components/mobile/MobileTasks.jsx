import './MobileModuleWrapper.css';
import './MobileTasks.css';

import { addDays, format, parseISO } from 'date-fns';
import { fr } from 'date-fns/locale';
import {
  Briefcase,
  CalendarDays,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  RefreshCw,
  RotateCcw,
  Truck,
  User,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Accordion, Button, ProgressBar } from '@/design-system';

import { STATUS } from '../../constants';
import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import usePullToRefresh from '../../hooks/usePullToRefresh';
import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import useSwipeAction from '../../hooks/useSwipeAction';
import { useToast } from '../../hooks/useToast';
import api from '../../utils/api';
import { getTodayLocal } from '../../utils/dateUtils';
import { formatRolledBadgeDate } from '../../utils/formatUtils';
import { userIsReadOnly } from '../../utils/permissions';
import { refreshBus } from '../../utils/refresh-bus';
import MobileLocationButton from './MobileLocationButton';
import PullToRefreshIndicator from './PullToRefreshIndicator';
import SwipeableRow from './SwipeableRow';

const SECTIONS = {
  rdv: { label: 'Rendez-vous', emoji: '📅', color: STATUS_COLORS.info },
  evenements: { label: 'Événements', emoji: '📌', color: '#64748b' },
  taches_prioritaires: { label: 'Prioritaires', emoji: '🔴', color: STATUS_COLORS.danger },
  courses: { label: 'Courses', emoji: '🚗', color: STATUS_COLORS.warning },
  prep_locations: { label: 'Prép. Locations', emoji: '📦', color: ACCENT_COLORS.violet },
  prep_prestations: { label: 'Prép. Prestations', emoji: '🎤', color: ACCENT_COLORS.pink },
  prep_ventes: { label: 'Prép. Ventes', emoji: '🏷️', color: '#14b8a6' },
  prep_installations: { label: 'Prép. Installations', emoji: '⚙️', color: '#8b5cf6' },
  prep_tournees: { label: 'Prép. Tournées', emoji: '🚐', color: '#ec4899' },
  chargement: { label: 'Chargement', emoji: '📦', color: ACCENT_COLORS.indigo },
  depart: { label: 'Départ', emoji: '🚀', color: '#0ea5e9' },
  enlevement: { label: 'Enlèvement', emoji: '📦', color: '#f59e0b' },
  installation: { label: 'Installation', emoji: '🛠️', color: STATUS_COLORS.success },
  montage: { label: 'Montage', emoji: '🔩', color: '#059669' },
  demontage: { label: 'Démontage', emoji: '🔧', color: STATUS_COLORS.warningDark },
  intervention: { label: 'Intervention', emoji: '🛠️', color: '#0d9488' },
  retour: { label: 'Retour', emoji: '↩️', color: '#8b5cf6' },
  recuperation: { label: 'Récupération', emoji: '📥', color: '#ef4444' },
  retrait_client: { label: 'Retrait Client', emoji: '📤', color: '#f59e0b' },
  retour_client: { label: 'Retour Client', emoji: '📥', color: '#8b5cf6' },
  depot: { label: 'Dépôt', emoji: '🏠', color: '#6366f1' },
  taches_secondaires: { label: 'Secondaires', emoji: '🟡', color: ACCENT_COLORS.amber },
  manual: { label: 'Autres', emoji: '📋', color: STATUS_COLORS.neutralSoft },
};

// Ordre logique du workflow : sert a trier les taches d'une meme affaire.
const WORKFLOW_RANK = {
  prep_locations: 10,
  prep_prestations: 10,
  prep_ventes: 10,
  prep_installations: 10,
  prep_tournees: 10,
  chargement: 20,
  depart: 30,
  courses: 40,
  enlevement: 50,
  installation: 60,
  montage: 70,
  demontage: 80,
  intervention: 90,
  recuperation: 100,
  retrait_client: 105,
  retour: 110,
  retour_client: 115,
  depot: 120,
  taches_prioritaires: 130,
  taches_secondaires: 140,
  rdv: 150,
  evenements: 160,
  manual: 170,
};
const rankOf = (task) => WORKFLOW_RANK[task.section] ?? 999;

const STATUS_INFO = {
  pending: { label: 'À faire', icon: Circle, color: '#94a3b8' },
  in_progress: { label: 'En cours', icon: Clock, color: STATUS_COLORS.warning },
  done: { label: 'Validée', icon: CheckCircle, color: STATUS_COLORS.success },
  cancelled: { label: 'Annulée', icon: XCircle, color: STATUS_COLORS.danger },
};

function MobileTasks({ currentUser, initialDate = null, onOpenAffaire }) {
  const toast = useToast();
  const readOnly = userIsReadOnly(currentUser);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [personId, setPersonId] = useState(null);
  const [personChecked, setPersonChecked] = useState(false);
  const [updating, setUpdating] = useState(null);
  const [collapsedSections, setCollapsedSections] = useState(new Set());
  // QR scanné → accès partagé : montrer TOUTES les tâches du jour par défaut.
  const [showAllTasks, setShowAllTasks] = useState(!!initialDate);

  // Date cible : depuis le QR (initialDate) ou aujourd'hui sinon.
  const today = getTodayLocal();
  const [targetDate, setTargetDate] = useState(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today,
  );
  const isToday = targetDate === today;
  const shiftDay = (offset) =>
    setTargetDate((date) => format(addDays(parseISO(date), offset), 'yyyy-MM-dd'));

  // Résoudre le person_id lié au user courant
  useEffect(() => {
    if (!currentUser) {
      setPersonChecked(true);
      return;
    }
    const resolve = async () => {
      try {
        const persons = await api.getPersons();
        const me = persons.find((p) => p.userId === currentUser.id || p.user_id === currentUser.id);
        if (me) setPersonId(me.id);
      } catch (e) {
        console.error('Erreur résolution personne:', e);
      } finally {
        setPersonChecked(true);
      }
    };
    resolve();
  }, [currentUser]);

  const loadTasks = useCallback(async () => {
    // Sans fiche personnel, on n'affiche pas les tâches des autres.
    if (!showAllTasks && !personId) {
      setTasks([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const params = { date: targetDate };
      const data = await api.getTasks(params);
      const all = Array.isArray(data) ? data : [];
      // En mode "mes tâches" : uniquement les tâches assignées à l'utilisateur.
      // `toCamelCase` renomme `person_id` en `personId` : on lit les deux.
      const assignedTo = (t) => t.personId ?? t.person_id ?? null;
      const assignedToMe = (t) =>
        assignedTo(t) != null && String(assignedTo(t)) === String(personId);
      setTasks(showAllTasks ? all : all.filter(assignedToMe));
    } catch (e) {
      console.error('Erreur chargement tâches:', e);
    }
    setLoading(false);
  }, [targetDate, personId, showAllTasks]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Auto-refresh quand le planning change ailleurs (TaskPlanning, EventTaskModal, etc.).
  useRefreshSubscription('planning', loadTasks);

  const { containerProps: ptrProps, indicatorNode: ptrIndicator } = usePullToRefresh(loadTasks);
  const { getSwipeProps, swipeState, resetSwipe } = useSwipeAction();

  const handleValidate = async (task) => {
    if (readOnly) {
      toast.warning('Compte en lecture seule : action impossible.');
      return;
    }
    const newStatus = task.status === STATUS.DONE ? 'pending' : 'done';
    // Alerte : la tache est attribuee a quelqu'un d'autre.
    const assignedTo = task.personId ?? task.person_id ?? null;
    const autrePersonne = assignedTo && personId && assignedTo !== personId;
    if (newStatus === 'done' && autrePersonne) {
      const ok = window.confirm('Cette tâche ne vous est pas attribuée, valider quand même ?');
      if (!ok) return;
    }
    setUpdating(task.id);
    try {
      await api.updateTask(task.id, { status: newStatus });
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: newStatus,
                completedByName: newStatus === 'done' ? currentUser?.name || '' : null,
              }
            : t,
        ),
      );
      refreshBus.publish('planning');
    } catch (e) {
      console.error('Erreur mise à jour statut:', e);
      toast.error(e?.message || 'Erreur lors de la mise à jour du statut');
    }
    setUpdating(null);
  };

  const toggleSection = (key) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Regrouper par affaire, puis par section pour les taches sans affaire.
  // Dans une affaire, les taches suivent l'ordre du workflow.
  const groups = new Map();
  tasks.forEach((t) => {
    const num = t.affaireNum || t.affaire_num || '';
    const sec = t.section && SECTIONS[t.section] ? t.section : 'manual';
    const key = num ? `affaire:${num}` : `section:${sec}`;
    if (!groups.has(key)) {
      if (num) {
        const nom = t.affaireNom || t.affaire_nom || '';
        groups.set(key, {
          key,
          kind: 'affaire',
          label: nom && nom !== num ? `${nom} · ${num}` : num,
          emoji: '📁',
          color: STATUS_COLORS.info,
          tasks: [],
        });
      } else {
        const info = SECTIONS[sec] || SECTIONS.manual;
        groups.set(key, {
          key,
          kind: 'section',
          section: sec,
          label: info.label,
          emoji: info.emoji,
          color: info.color,
          tasks: [],
        });
      }
    }
    groups.get(key).tasks.push(t);
  });

  // Heure "HH:MM" d'une tâche, ou null si elle est absente.
  const timeOf = (task) => {
    const v = String(task.time || '')
      .trim()
      .slice(0, 5);
    return /^\d{1,2}:\d{2}$/.test(v) ? v.padStart(5, '0') : null;
  };

  // Heure de la première tâche d'un groupe : sert à trier la journée.
  const firstTimeOf = (g) => g.tasks.map(timeOf).filter(Boolean).sort()[0] || null;

  const orderedGroups = [...groups.values()];
  orderedGroups.forEach((g) => {
    g.tasks.sort((a, b) => {
      const ta = timeOf(a) || '99:99';
      const tb = timeOf(b) || '99:99';
      // Dans une affaire : ordre du workflow, puis heure.
      if (g.kind === 'affaire') return rankOf(a) - rankOf(b) || ta.localeCompare(tb);
      // Sans affaire : ordre chronologique, puis workflow.
      return ta.localeCompare(tb) || rankOf(a) - rankOf(b);
    });
  });
  const isPriorityGroup = (g) => g.section === 'taches_prioritaires';
  orderedGroups.sort((a, b) => {
    // "Prioritaires" reste en tête.
    if (isPriorityGroup(a) !== isPriorityGroup(b)) return isPriorityGroup(a) ? -1 : 1;
    // Puis par heure de première tâche ; sans heure, le groupe passe après.
    const ta = firstTimeOf(a);
    const tb = firstTimeOf(b);
    if (ta !== tb) {
      if (!ta) return 1;
      if (!tb) return -1;
      return ta.localeCompare(tb);
    }
    if (a.kind !== b.kind) return a.kind === 'affaire' ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  const doneCount = tasks.filter((t) => t.status === STATUS.DONE).length;
  const totalCount = tasks.length;
  // Compte sans fiche personnel : « Mes tâches » reste vide, le bouton
  // « Toutes les tâches » reste accessible.
  const sansFiche = personChecked && !personId && !showAllTasks;

  return (
    <div className="mobile-tasks">
      {/* Navigation par jour */}
      <div className="mobile-tasks-date-nav">
        <Button
          variant="ghost"
          className="mobile-tasks-nav-btn"
          onClick={() => shiftDay(-1)}
          aria-label="Jour précédent"
        >
          <ChevronLeft size={20} />
        </Button>
        <Button
          variant="ghost"
          className={`mobile-tasks-date-label ${isToday ? 'today' : ''}`}
          onClick={() => setTargetDate(today)}
        >
          <CalendarDays size={16} />
          {format(parseISO(targetDate), 'EEEE d MMMM', { locale: fr })}
        </Button>
        <Button
          variant="ghost"
          className="mobile-tasks-nav-btn"
          onClick={() => shiftDay(1)}
          aria-label="Jour suivant"
        >
          <ChevronRight size={20} />
        </Button>
      </div>
      {!isToday && (
        <Button
          variant="ghost"
          className="mobile-tasks-today-btn"
          onClick={() => setTargetDate(today)}
        >
          Aujourd'hui
        </Button>
      )}

      {/* Barre de progression */}
      <div className="mobile-tasks-progress">
        <ProgressBar
          value={doneCount}
          max={totalCount || 1}
          size="lg"
          color="success"
          label={`${doneCount}/${totalCount} validée${totalCount > 1 ? 's' : ''}`}
        />
      </div>

      {/* Toggle mes tâches / toutes les tâches — ouvert à tous les comptes */}
      <div className="mobile-tasks-toggle">
        <Button
          variant="ghost"
          className={!showAllTasks ? 'active' : ''}
          onClick={() => setShowAllTasks(false)}
        >
          <User size={14} /> Mes tâches
        </Button>
        <Button
          variant="ghost"
          className={showAllTasks ? 'active' : ''}
          onClick={() => setShowAllTasks(true)}
        >
          Toutes les tâches
        </Button>
      </div>

      {readOnly && (
        <p className="mobile-tasks-readonly" role="status">
          Compte en lecture seule : la validation des tâches est désactivée.
        </p>
      )}

      {/* Liste */}
      <div className="mobile-tasks-list" {...ptrProps}>
        <PullToRefreshIndicator indicator={ptrIndicator} />
        {loading && tasks.length === 0 ? (
          <div className="mobile-tasks-empty">
            <RefreshCw size={32} className="spin" />
            <p>Chargement…</p>
          </div>
        ) : sansFiche ? (
          <div className="mobile-tasks-empty">
            <User size={40} />
            <p>Aucune fiche personnel liée à votre compte</p>
            <span>Demandez à un administrateur de rattacher votre compte à une fiche.</span>
          </div>
        ) : orderedGroups.length === 0 ? (
          <div className="mobile-tasks-empty">
            <CheckCircle size={40} />
            <p>{isToday ? "Aucune tâche pour aujourd'hui" : 'Aucune tâche pour ce jour'}</p>
          </div>
        ) : (
          orderedGroups.map((group) => {
            const collapsed = collapsedSections.has(group.key);
            const sectionDone = group.tasks.filter((t) => t.status === STATUS.DONE).length;

            return (
              <div key={group.key} className="mobile-tasks-section">
                <Accordion
                  title={
                    <>
                      <span className="mobile-tasks-section-emoji">{group.emoji}</span>{' '}
                      {group.kind === 'affaire' ? (
                        <button
                          type="button"
                          className="mobile-tasks-section-label mobile-tasks-section-link"
                          title="Ouvrir la fiche de l'affaire"
                          onClick={(event) => {
                            event.stopPropagation();
                            const numero =
                              group.tasks[0]?.affaireNum || group.tasks[0]?.affaire_num;
                            if (numero) onOpenAffaire?.(numero);
                          }}
                        >
                          {group.label}
                        </button>
                      ) : (
                        <span className="mobile-tasks-section-label">{group.label}</span>
                      )}{' '}
                      <span className="mobile-tasks-section-count" style={{ color: group.color }}>
                        {sectionDone}/{group.tasks.length}
                      </span>
                    </>
                  }
                  open={!collapsed}
                  onToggle={() => toggleSection(group.key)}
                  className="mobile-tasks-section-accordion"
                >
                  <div className="mobile-tasks-section-items">
                    {group.tasks.map((task) => {
                      const st = STATUS_INFO[task.status] || STATUS_INFO.pending;
                      const isDone = task.status === STATUS.DONE;
                      const isUpdating = updating === task.id;
                      // À plusieurs tâches, l'en-tête du groupe porte l'affaire.
                      // Seule, la tâche garde sa pastille cliquable.
                      const dansGroupeAffaire = group.kind === 'affaire' && group.tasks.length > 1;
                      // Tâche reportée : date initiale + nettoyage de la note.
                      const rolledFromMatch = String(task.notes || '').match(
                        /\[report(?:e|ée)\s+depuis\s+(\d{4}-\d{2}-\d{2})\]/i,
                      );
                      const rolledFrom =
                        task.rolledFromDate || task.rolled_from_date || rolledFromMatch?.[1] || '';
                      const isRolled =
                        task.isRolled === 1 ||
                        task.isRolled === true ||
                        task.is_rolled === 1 ||
                        task.is_rolled === true ||
                        !!rolledFrom;
                      const cleanNotes = String(task.notes || '')
                        .replace(/\s*\[report(?:e|ée)(?:\s+depuis\s+\d{4}-\d{2}-\d{2})?\]/gi, '')
                        .trim();
                      // L'API renvoie du snake_case, converti en camelCase cote client.
                      const affaireNom = task.affaireNom || task.affaire_nom || '';
                      const affaireNumero = task.affaireNum || task.affaire_num || '';
                      // « le kft af 33864 » + « AF33864 » : le numéro est déjà dans le nom.
                      const affaireLabel =
                        affaireNom &&
                        affaireNumero &&
                        affaireNom.toUpperCase().includes(affaireNumero.toUpperCase())
                          ? affaireNom
                          : [affaireNom, affaireNumero].filter(Boolean).join(' · ');
                      const vehiculeNom =
                        task.reservationVehicleName || task.reservation_vehicle_name || '';
                      const vehiculeImmat =
                        task.reservationVehicleReg || task.reservation_vehicle_reg || '';
                      const vehicule = vehiculeNom
                        ? `${vehiculeNom}${vehiculeImmat ? ` (${vehiculeImmat})` : ''}`
                        : '';

                      return (
                        <SwipeableRow
                          key={task.id}
                          itemId={task.id}
                          swipeState={swipeState}
                          getSwipeProps={getSwipeProps}
                          onReset={resetSwipe}
                          leftAction={
                            readOnly
                              ? null
                              : {
                                  label: isDone ? 'À faire' : 'Valider',
                                  icon: isDone ? '↩️' : '✅',
                                  color: isDone ? STATUS_COLORS.warning : STATUS_COLORS.success,
                                  onClick: () => handleValidate(task),
                                }
                          }
                        >
                          <div
                            className={`mobile-task-card ${isDone ? 'done' : ''} ${isUpdating ? 'updating' : ''}`}
                          >
                            <Button
                              variant="ghost"
                              className={`mobile-task-status-btn ${task.status}`}
                              onClick={() => handleValidate(task)}
                              disabled={isUpdating || readOnly}
                              title={
                                readOnly
                                  ? 'Compte en lecture seule'
                                  : isDone
                                    ? 'Remettre à faire'
                                    : 'Valider'
                              }
                            >
                              <st.icon size={22} />
                            </Button>
                            <div className="mobile-task-content">
                              <span className={`mobile-task-title ${isDone ? 'done' : ''}`}>
                                {task.title || '—'}
                              </span>
                              <div className="mobile-task-meta">
                                {task.time && (
                                  <span className="mobile-task-time">
                                    <Clock size={11} /> {task.time}
                                    {task.endTime ? ` → ${task.endTime}` : ''}
                                  </span>
                                )}
                                {!dansGroupeAffaire && affaireLabel && (
                                  <button
                                    type="button"
                                    className="mobile-task-affaire"
                                    title="Ouvrir la fiche de l'affaire"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (affaireNumero) onOpenAffaire?.(affaireNumero);
                                    }}
                                  >
                                    <Briefcase size={11} /> {affaireLabel}
                                  </button>
                                )}
                                {vehicule && (
                                  <span className="mobile-task-vehicle">
                                    <Truck size={11} /> {vehicule}
                                  </span>
                                )}
                                {isRolled && (
                                  <span className="mobile-task-rolled">
                                    <RotateCcw size={11} /> Reportée
                                    {rolledFrom ? ` du ${formatRolledBadgeDate(rolledFrom)}` : ''}
                                  </span>
                                )}
                                {isDone && (task.completedByName || task.completed_by_name) && (
                                  <span className="mobile-task-validator">
                                    <User size={11} /> Validée par{' '}
                                    {task.completedByName || task.completed_by_name}
                                  </span>
                                )}
                                {task.locationAddress && (
                                  <MobileLocationButton
                                    className="mobile-task-location"
                                    address={task.locationAddress}
                                    lat={task.locationLat}
                                    lng={task.locationLng}
                                  />
                                )}
                                {showAllTasks &&
                                  (task.personFirstName || task.person_first_name) && (
                                    <span className="mobile-task-person">
                                      <User size={11} />{' '}
                                      {task.personFirstName || task.person_first_name}
                                    </span>
                                  )}
                              </div>
                              {cleanNotes && <p className="mobile-task-notes">{cleanNotes}</p>}
                            </div>
                          </div>
                        </SwipeableRow>
                      );
                    })}
                  </div>
                </Accordion>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default MobileTasks;
