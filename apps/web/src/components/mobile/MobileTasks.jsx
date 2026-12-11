import './MobileModuleWrapper.css';
import './MobileTasks.css';

import {
  ArrowLeft,
  Briefcase,
  CheckCircle,
  Circle,
  Clock,
  MapPin,
  RefreshCw,
  Truck,
  User,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { Accordion, Button, ProgressBar } from '@/design-system';

import { ROLES, STATUS } from '../../constants';
import { ACCENT_COLORS, STATUS_COLORS } from '../../constants/colors';
import usePullToRefresh from '../../hooks/usePullToRefresh';
import { useRefreshSubscription } from '../../hooks/useRefreshSubscription';
import useSwipeAction from '../../hooks/useSwipeAction';
import api from '../../utils/api';
import { getTodayLocal } from '../../utils/dateUtils';
import { refreshBus } from '../../utils/refresh-bus';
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
  retour: 110,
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

function MobileTasks({ currentUser, onBack, initialDate = null }) {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [personId, setPersonId] = useState(null);
  const [personChecked, setPersonChecked] = useState(false);
  const [updating, setUpdating] = useState(null);
  const [collapsedSections, setCollapsedSections] = useState(new Set());
  // QR scanné → accès partagé : montrer TOUTES les tâches du jour par défaut.
  const [showAllTasks, setShowAllTasks] = useState(!!initialDate);

  // Date cible : depuis le QR (initialDate) ou aujourd'hui sinon.
  const targetDate =
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : getTodayLocal();
  const today = targetDate;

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
      const params = { date: today };
      const data = await api.getTasks(params);
      const all = Array.isArray(data) ? data : [];
      // En mode "mes tâches" : assignées à moi + non assignées
      // `toCamelCase` renomme `person_id` en `personId` : on lit les deux.
      const assignedTo = (t) => t.personId ?? t.person_id ?? null;
      setTasks(
        showAllTasks ? all : all.filter((t) => !assignedTo(t) || assignedTo(t) === personId),
      );
    } catch (e) {
      console.error('Erreur chargement tâches:', e);
    }
    setLoading(false);
  }, [today, personId, showAllTasks]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Auto-refresh quand le planning change ailleurs (TaskPlanning, EventTaskModal, etc.).
  useRefreshSubscription('planning', loadTasks);

  const { containerProps: ptrProps, indicatorNode: ptrIndicator } = usePullToRefresh(loadTasks);
  const { getSwipeProps, swipeState, resetSwipe } = useSwipeAction();

  const handleValidate = async (task) => {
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
  // Le compte connecte porte `isAdmin` (pas `role`) : on accepte les deux.
  const isAdmin =
    currentUser?.isAdmin === true ||
    currentUser?.role === ROLES.ADMIN ||
    currentUser?.role === ROLES.MANAGER;
  // Compte sans fiche personnel : on ne montre pas les tâches des autres.
  const sansFiche = personChecked && !personId && !showAllTasks;

  // Titre : "T\u00e2ches du jour" par d\u00e9faut, "T\u00e2ches du JJ/MM/AAAA" si date depuis QR.
  const headerTitle = initialDate
    ? (() => {
        const [yy, mm, dd] = targetDate.split('-');
        return `T\u00e2ches du ${dd}/${mm}/${yy}`;
      })()
    : 'T\u00e2ches du jour';

  return (
    <div className="mobile-tasks">
      <div className="mobile-tasks-header">
        <Button variant="ghost" className="mobile-back-btn" onClick={onBack} aria-label="Retour">
          <ArrowLeft size={20} />
        </Button>
        <h2>{headerTitle}</h2>
        <Button
          variant="ghost"
          className="mobile-tasks-refresh"
          onClick={loadTasks}
          disabled={loading}
          aria-label="Actualiser"
        >
          <RefreshCw size={18} className={loading ? 'spin' : ''} />
        </Button>
      </div>

      {/* Barre de progression */}
      <div className="mobile-tasks-progress">
        <ProgressBar
          value={doneCount}
          max={totalCount || 1}
          size="lg"
          color="success"
          label={`${doneCount}/${totalCount} validée${doneCount > 1 ? 's' : ''}`}
        />
      </div>

      {/* Toggle mes tâches / toutes (admin seulement) */}
      {isAdmin && (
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
            Toutes
          </Button>
        </div>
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
            <p>Aucune tâche pour aujourd'hui</p>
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
                      <span className="mobile-tasks-section-label">{group.label}</span>{' '}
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
                      const dansGroupeAffaire = group.kind === 'affaire';
                      // L'API renvoie du snake_case, converti en camelCase cote client.
                      const affaireNom = task.affaireNom || task.affaire_nom || '';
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
                          leftAction={{
                            label: isDone ? 'À faire' : 'Valider',
                            icon: isDone ? '↩️' : '✅',
                            color: isDone ? STATUS_COLORS.warning : STATUS_COLORS.success,
                            onClick: () => handleValidate(task),
                          }}
                        >
                          <div
                            className={`mobile-task-card ${isDone ? 'done' : ''} ${isUpdating ? 'updating' : ''}`}
                          >
                            <Button
                              variant="ghost"
                              className={`mobile-task-status-btn ${task.status}`}
                              onClick={() => handleValidate(task)}
                              disabled={isUpdating}
                              title={isDone ? 'Remettre à faire' : 'Valider'}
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
                                {!dansGroupeAffaire && (affaireNom || task.affaireNum) && (
                                  <span className="mobile-task-affaire">
                                    <Briefcase size={11} /> {affaireNom || task.affaireNum}
                                    {affaireNom && task.affaireNum ? ` · ${task.affaireNum}` : ''}
                                  </span>
                                )}
                                {vehicule && (
                                  <span className="mobile-task-vehicle">
                                    <Truck size={11} /> {vehicule}
                                  </span>
                                )}
                                {isDone && (task.completedByName || task.completed_by_name) && (
                                  <span className="mobile-task-validator">
                                    <User size={11} /> Validée par{' '}
                                    {task.completedByName || task.completed_by_name}
                                  </span>
                                )}
                                {task.locationAddress && (
                                  <span className="mobile-task-location">
                                    <MapPin size={11} />{' '}
                                    {task.locationAddress.split('\n')[0].slice(0, 30)}
                                  </span>
                                )}
                                {showAllTasks &&
                                  (task.personFirstName || task.person_first_name) && (
                                    <span className="mobile-task-person">
                                      <User size={11} />{' '}
                                      {task.personFirstName || task.person_first_name}
                                    </span>
                                  )}
                              </div>
                              {task.notes && <p className="mobile-task-notes">{task.notes}</p>}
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
