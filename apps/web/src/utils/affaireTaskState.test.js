import { describe, expect, it } from 'vitest';

import { getAffaireTaskState } from './affaireTaskState';

const done = (section, title = '') => ({ section, title, status: 'done' });
const pending = (section, title = '') => ({ section, title, status: 'pending' });

describe('getAffaireTaskState', () => {
  it('reste En attente sans tâche du workflow ou avec des tâches non terminées', () => {
    expect(getAffaireTaskState([]).label).toBe('En attente');
    expect(getAffaireTaskState([pending('prep_locations', '🔧 Préparation')]).label).toBe(
      'En attente',
    );
    expect(getAffaireTaskState([done('rdv', 'Rendez-vous client')]).label).toBe('En attente');
    expect(getAffaireTaskState([done('manual', 'Vider les retours')]).label).toBe('En attente');
  });

  it('suit les étapes préparation, chargement, livraison, récupération et déchargement', () => {
    expect(getAffaireTaskState([done('prep_locations', '🔧 Préparation')]).label).toBe('Prête');
    expect(
      getAffaireTaskState([
        done('prep_locations', '🔧 Préparation'),
        done('chargement', '📦 Chargement'),
      ]).label,
    ).toBe('Chargée');
    expect(
      getAffaireTaskState([
        done('prep_locations', '🔧 Préparation'),
        done('chargement', '📦 Chargement'),
        done('courses', '🚚 Livraison'),
      ]).label,
    ).toBe('Livrée');
    expect(
      getAffaireTaskState([
        done('courses', '🚚 Livraison'),
        done('recuperation', '📥 Récupération'),
      ]).label,
    ).toBe('Récupérée');
    expect(
      getAffaireTaskState([
        done('courses', '🚚 Livraison'),
        done('recuperation', '📥 Récupération'),
        done('retour', '↩️ Retour'),
      ]).label,
    ).toBe('Récupérée');
    expect(
      getAffaireTaskState([
        done('courses', '🚚 Livraison'),
        done('recuperation', '📥 Récupération'),
        done('retour', '↩️ Retour'),
        done('dechargement', 'Déchargement'),
      ]).label,
    ).toBe('Déchargée');
  });

  it('lit le type des tâches en section courses dans leur titre', () => {
    expect(getAffaireTaskState([done('courses', '📥 Récupération — retour lutin')]).label).toBe(
      'Récupérée',
    );
    expect(getAffaireTaskState([done('courses', '📦 Enlèvement — Location')]).label).toBe(
      'Récupérée',
    );
    expect(getAffaireTaskState([done('courses', '↩️ Retour — retour STS')]).label).toBe(
      'Récupérée',
    );
    expect(getAffaireTaskState([done('courses', '📥 Retour Client')]).label).toBe('Récupérée');
    expect(getAffaireTaskState([done('courses', 'liv le puy af32683')]).label).toBe('Livrée');
    expect(
      getAffaireTaskState([done('courses', '🚚 Livraison — récup andrézieux + liv')]).label,
    ).toBe('Livrée');
    expect(getAffaireTaskState([done('courses', '🚚 Livraison — récupérer les rushs')]).label).toBe(
      'Livrée',
    );
  });

  it('exige toutes les tâches non annulées d’une étape', () => {
    const tasks = [
      done('chargement', '📦 Chargement'),
      pending('courses', '🚚 Livraison 1'),
      done('courses', '🚚 Livraison 2'),
    ];
    expect(getAffaireTaskState(tasks).label).toBe('Chargée');

    const withCancelled = [
      done('chargement', '📦 Chargement'),
      done('courses', '🚚 Livraison 1'),
      { section: 'courses', title: '🚚 Livraison 2', status: 'cancelled' },
    ];
    expect(getAffaireTaskState(withCancelled).label).toBe('Livrée');
  });

  it('considère installation, montage et démontage comme une livraison confirmée', () => {
    expect(getAffaireTaskState([done('installation', '🛠️ Installation')]).label).toBe('Livrée');
    expect(getAffaireTaskState([pending('montage', '🔩 Montage')]).label).toBe('En attente');
    expect(
      getAffaireTaskState([done('courses', '🚚 Livraison'), pending('montage', '🔩 Montage')])
        .label,
    ).toBe('Livrée');
  });

  it('retient l’étape la plus avancée et classe par ordre de workflow', () => {
    expect(getAffaireTaskState([done('retour', '↩️ Retour')]).label).toBe('Récupérée');
    expect(getAffaireTaskState([done('manual', '↩️ Retour')]).label).toBe('Récupérée');
    const dechargee = getAffaireTaskState([done('manual', 'Déchargement camion')]);
    const prete = getAffaireTaskState([done('prep_ventes', '🏷️ Préparation')]);
    expect(dechargee.label).toBe('Déchargée');
    expect(dechargee.order).toBeGreaterThan(prete.order);
  });
});
