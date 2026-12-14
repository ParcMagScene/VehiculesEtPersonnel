// ═════════════════════════════════════════════════════════════
// AffaireTasksList.jsx — Toutes les tâches planifiées d'une affaire
// ══════════════════════════════════════════════════════════════
// Les étapes de la fiche ne reconnaissent une tâche que par son titre.
// Cette liste montre toutes les tâches de l'affaire, y compris les tâches
// libres créées depuis le planning avec un autre titre.

import './AffaireTasksList.css';

import { useMemo } from 'react';

import { PLANNING_SECTIONS } from '../../constants/colors';

const STATUS_LABELS = {
  pending: 'À faire',
  in_progress: 'En cours',
  done: 'Fait',
  cancelled: 'Annulé',
};

const PERIOD_LABELS = { AM: 'Matin', PM: 'Après-midi', JOURNEE: 'Journée' };

/** 'AAAA-MM-JJ' → 'JJ/MM/AAAA'. */
const formatDay = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Date inconnue';
};

/** Heure de la tâche, sinon sa demi-journée. */
const scheduleLabel = (task) => {
  if (Number(task.all_day) === 1) return 'Journée';
  const start = String(task.time || '').slice(0, 5);
  const end = String(task.end_time || '').slice(0, 5);
  if (start) return end ? `${start} – ${end}` : start;
  return PERIOD_LABELS[task.period] || '';
};

const personLabel = (task) =>
  [task.person_first_name, task.person_last_name].filter(Boolean).join(' ');

const AffaireTasksList = ({ tasks = [], operations = [] }) => {
  // Une affaire peut porter plusieurs opérations : le nom de l'opération
  // de chaque tâche est alors affiché dans la ligne.
  const operationNames = useMemo(() => {
    const map = new Map();
    operations.forEach((operation) => {
      map.set(String(operation.id), operation.name || `Opération ${operation.id}`);
    });
    return map;
  }, [operations]);

  if (!tasks.length) return null;
  const showOperation = operations.length > 1;

  return (
    <div className="affaire-tasks">
      <h4 className="affaire-tasks__title">Toutes les tâches planifiées ({tasks.length})</h4>
      <ul className="affaire-tasks__list">
        {tasks.map((task) => {
          const section = PLANNING_SECTIONS[task.section];
          const operation = showOperation
            ? operationNames.get(String(task.operation_id)) || 'Sans opération'
            : '';
          const details = [
            operation,
            section ? `${section.emoji} ${section.label}` : '',
            scheduleLabel(task),
            personLabel(task),
            STATUS_LABELS[task.status] || '',
          ].filter(Boolean);

          return (
            <li key={task.id} className={`affaire-tasks__item is-${task.status || 'pending'}`}>
              <span className="affaire-tasks__date">{formatDay(task.date)}</span>
              <span className="affaire-tasks__label">{task.title || 'Sans titre'}</span>
              <span className="affaire-tasks__meta">{details.join(' · ')}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default AffaireTasksList;
