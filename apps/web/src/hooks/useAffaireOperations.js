import { useEffect, useState } from 'react';

import api from '../utils/api';

export default function useAffaireOperations(affaireId) {
  const [state, setState] = useState({
    affaireId: null,
    operations: [],
    loading: false,
    error: '',
  });

  useEffect(() => {
    let active = true;
    if (!affaireId) {
      setState({ affaireId: null, operations: [], loading: false, error: '' });
      return () => {
        active = false;
      };
    }

    setState({ affaireId, operations: [], loading: true, error: '' });
    api
      .syncAffaireOperationsFromBLs(affaireId)
      .then((data) => {
        if (active) {
          setState({
            affaireId,
            operations: Array.isArray(data) ? data : [],
            loading: false,
            error: '',
          });
        }
      })
      .catch((requestError) => {
        if (active) {
          setState({
            affaireId,
            operations: [],
            loading: false,
            error:
              requestError?.message || 'Impossible de charger les opérations de cette affaire.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, [affaireId]);

  if (!affaireId || state.affaireId !== affaireId) {
    return { operations: [], loading: !!affaireId, error: '' };
  }
  return { operations: state.operations, loading: state.loading, error: state.error };
}
