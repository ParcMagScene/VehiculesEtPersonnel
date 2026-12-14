// Test — la fiche affaire demande les tâches de toutes ses opérations.
// Une tâche planifiée porte l'identifiant de son opération.
import { describe, expect, it } from 'vitest';

import { affaireTasksQuery } from '../utils/affaireTasksQuery';

describe('filtre des tâches d une affaire', () => {
  it('ne filtre pas sur l opération quand aucune n est choisie', () => {
    const query = affaireTasksQuery('AF34289', '');

    expect(query.affaire_num).toBe('AF34289');
    expect('operation_id' in query).toBe(false);
  });

  it('filtre sur l opération choisie', () => {
    const query = affaireTasksQuery('AF34289', '22');

    expect(query).toEqual({ affaire_num: 'AF34289', operation_id: '22' });
  });

  it('ne garde pas un identifiant vide ou nul', () => {
    expect('operation_id' in affaireTasksQuery('AF34289', 0)).toBe(false);
    expect('operation_id' in affaireTasksQuery('AF34289', null)).toBe(false);
  });
});
