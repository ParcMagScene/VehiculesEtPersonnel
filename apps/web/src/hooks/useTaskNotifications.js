import { useEffect, useRef } from 'react';

import api from '../utils/api';
import { getTodayLocal } from '../utils/dateUtils';

// Une vérification par minute suffit : les tâches bougent moins qu'un chat.
const POLL_MS = 60000;

const assignedTo = (task) => task.personId ?? task.person_id ?? null;

/**
 * Surveille les tâches du jour assignées à l'utilisateur connecté.
 *
 * Appelle `onNewTasks(taches)` quand une tâche jamais vue apparaît.
 * Le premier chargement sert de référence : il ne déclenche rien.
 * Sans fiche personnel liée au compte, la surveillance reste inactive.
 */
export function useTaskNotifications({ currentUser, onNewTasks }) {
  const knownIdsRef = useRef(null);
  const personIdRef = useRef(null);
  const onNewTasksRef = useRef(onNewTasks);

  useEffect(() => {
    onNewTasksRef.current = onNewTasks;
  }, [onNewTasks]);

  const userId = currentUser?.id ?? null;

  useEffect(() => {
    if (!userId) {
      knownIdsRef.current = null;
      personIdRef.current = null;
      return undefined;
    }

    const check = async () => {
      try {
        if (personIdRef.current == null) {
          const persons = await api.getPersons();
          const me = (persons || []).find((p) => (p.userId ?? p.user_id) === userId);
          if (!me) return;
          personIdRef.current = me.id;
        }

        const data = await api.getTasks({ date: getTodayLocal() });
        const mine = (Array.isArray(data) ? data : []).filter(
          (task) => assignedTo(task) === personIdRef.current,
        );
        const ids = new Set(mine.map((task) => String(task.id)));

        if (knownIdsRef.current) {
          const nouvelles = mine.filter((task) => !knownIdsRef.current.has(String(task.id)));
          if (nouvelles.length > 0) onNewTasksRef.current?.(nouvelles);
        }

        knownIdsRef.current = ids;
      } catch {
        // Réseau indisponible : nouvel essai au prochain passage.
      }
    };

    check();
    const timer = setInterval(check, POLL_MS);

    // Un retour sur l'app vérifie tout de suite, sans attendre le minuteur.
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);
}
