import { useCallback, useEffect, useRef, useState } from 'react';

const EMPTY_REFS = [];

/**
 * Etat partage d'une liste deroulante : ouverture, fermeture au clic exterieur,
 * clavier et index surligne.
 *
 * `containerRef` doit etre pose sur le conteneur du select.
 * `insideRefs` accepte des refs supplementaires (liste dans un portail).
 * `handleKeyDown(event, onSelect)` appelle `onSelect(index)` sur Entree.
 */
export function useSelectDropdown({
  disabled = false,
  itemCount = 0,
  resetKey,
  insideRefs = EMPTY_REFS,
} = {}) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef(null);
  const insideRefsRef = useRef(insideRefs);

  const close = useCallback(() => setOpen(false), []);

  const openDropdown = useCallback(() => {
    if (!disabled) setOpen(true);
  }, [disabled]);

  const toggleDropdown = useCallback(() => {
    if (disabled) return;
    if (open) close();
    else openDropdown();
  }, [disabled, open, close, openDropdown]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [open, resetKey]);

  useEffect(() => {
    insideRefsRef.current = insideRefs;
  }, [insideRefs]);

  useEffect(() => {
    if (!open) return undefined;
    const handleClickOutside = (event) => {
      const containers = [
        containerRef.current,
        ...insideRefsRef.current.map((ref) => ref?.current),
      ].filter(Boolean);
      if (!containers.length) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      // Le mousedown d'une option peut remplacer la liste par un sous-panneau :
      // la cible est alors detachee et contains() renvoie faux. composedPath()
      // conserve le chemin calcule au debut de l'evenement.
      const inside = containers.some((node) => path.includes(node) || node.contains(event.target));
      if (!inside) close();
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open, close]);

  const handleKeyDown = useCallback(
    (event, onSelect) => {
      if (disabled) return;
      if (!open) {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
          event.preventDefault();
          openDropdown();
        }
        return;
      }
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          setHighlightIdx((idx) => Math.min(idx + 1, Math.max(itemCount - 1, 0)));
          break;
        case 'ArrowUp':
          event.preventDefault();
          setHighlightIdx((idx) => Math.max(idx - 1, 0));
          break;
        case 'Enter':
          event.preventDefault();
          if (highlightIdx < itemCount) onSelect?.(highlightIdx);
          break;
        case 'Escape':
          event.preventDefault();
          close();
          break;
        case 'Tab':
          close();
          break;
        default:
          break;
      }
    },
    [disabled, open, itemCount, highlightIdx, openDropdown, close],
  );

  return {
    open,
    highlightIdx,
    setHighlightIdx,
    containerRef,
    close,
    toggleDropdown,
    handleKeyDown,
  };
}
