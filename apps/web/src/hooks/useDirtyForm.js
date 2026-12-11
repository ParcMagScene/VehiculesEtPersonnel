import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Hook pour détecter les modifications non sauvegardées dans un formulaire.
 * Compare l'état actuel avec un snapshot initial via JSON.stringify.
 *
 * Le snapshot suit les valeurs tant que l'utilisateur n'a rien touché : un
 * formulaire qui se remplit après un chargement asynchrone (ou une valeur
 * calculée automatiquement) n'est donc pas considéré comme modifié.
 *
 * @param {Object} formData - L'objet état du formulaire à surveiller
 * @param {Object} [options]
 * @param {(opts: { title?: string, message?: string, confirmLabel?: string, cancelLabel?: string, variant?: string, onConfirm: () => void }) => void} [options.confirmer]
 *        Fonction de confirmation custom (ex. `confirm` de `useConfirmDialog`).
 *        Si fournie, remplace le `window.confirm` natif pour `guardClose`.
 * @returns {{ isDirty: boolean, resetDirty: () => void, guardClose: (onClose: Function) => Function }}
 *
 * @example
 * const { confirm, ConfirmDialogRenderer } = useConfirmDialog();
 * const { guardClose } = useDirtyForm(formData, { confirmer: confirm });
 *
 * return <Modal onClose={guardClose(onClose)}>...{ConfirmDialogRenderer}</Modal>;
 */
export function useDirtyForm(formData, { confirmer } = {}) {
  const initialRef = useRef(null);
  // Passe à true au premier geste de l'utilisateur (touche, saisie, clic).
  const touchedRef = useRef(false);
  const [isDirty, setIsDirty] = useState(false);

  // Le premier geste de l'utilisateur fige la référence.
  useEffect(() => {
    const markTouched = () => {
      touchedRef.current = true;
    };
    const events = ['keydown', 'input', 'change', 'pointerdown'];
    events.forEach((name) => document.addEventListener(name, markTouched, true));
    return () => {
      events.forEach((name) => document.removeEventListener(name, markTouched, true));
    };
  }, []);

  // Détecte les changements, une fois la référence figée.
  useEffect(() => {
    const snapshot = JSON.stringify(formData);
    if (!touchedRef.current) {
      initialRef.current = snapshot;
      setIsDirty(false);
      return;
    }
    setIsDirty(snapshot !== initialRef.current);
  }, [formData]);

  const resetDirty = useCallback(() => {
    initialRef.current = JSON.stringify(formData);
    setIsDirty(false);
  }, [formData]);

  // Wrapper pour protéger la fermeture
  const guardClose = useCallback(
    (onClose) => () => {
      if (!isDirty) {
        onClose();
        return;
      }
      if (typeof confirmer === 'function') {
        confirmer({
          title: 'Modifications non sauvegardées',
          message: 'Quitter sans enregistrer ?',
          confirmLabel: 'Quitter sans enregistrer',
          cancelLabel: 'Continuer l’édition',
          variant: 'danger',
          destructive: true,
          onConfirm: onClose,
        });
        return;
      }
      if (
        window.confirm('Vous avez des modifications non sauvegardées. Quitter sans enregistrer ?')
      ) {
        onClose();
      }
    },
    [isDirty, confirmer],
  );

  return { isDirty, resetDirty, guardClose };
}
