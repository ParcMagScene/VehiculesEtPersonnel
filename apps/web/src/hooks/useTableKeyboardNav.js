import { useCallback, useEffect, useRef } from 'react';

/* ═══════════════════════════════════════════════════════════════
   useTableKeyboardNav — navigation clavier des tableaux

   Une ligne sélectionnée peut être déplacée avec les flèches haut/bas.
   Entrée ouvre la fiche détaillée de la ligne active.

   Usage :
     const nav = useTableKeyboardNav({
       keys,              // clés des lignes, dans l'ordre affiché
       activeKey,         // clé de la ligne sélectionnée (ou null)
       onSelect,          // (key, index) => void
       onActivate,        // (key, index) => void  — Entrée
       containerRef,      // conteneur scrollable (facultatif)
     });

     <div ref={containerRef} onKeyDown={nav.onKeyDown}>
       {rows.map((row) => <div {...nav.getRowProps(row.key)} … />)}
     </div>
   ═══════════════════════════════════════════════════════════════ */

const KEY_TARGETS = {
  ArrowDown: 'next',
  ArrowUp: 'prev',
  Home: 'first',
  End: 'last',
};

const isTextField = (el) => {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
};

/**
 * Indice de la ligne cible. `activeKey` inconnue (ou nulle) → première ligne
 * pour « next », dernière pour « last », sinon -1.
 *
 * @param {Array<string|number>} keys
 * @param {string|number|null} activeKey
 * @param {'next'|'prev'|'first'|'last'} target
 * @returns {number} indice, ou -1
 */
export function resolveNavIndex(keys, activeKey, target) {
  const count = Array.isArray(keys) ? keys.length : 0;
  if (count === 0) return -1;

  const idx =
    activeKey === null || activeKey === undefined
      ? -1
      : keys.findIndex((k) => String(k) === String(activeKey));

  if (idx === -1) {
    if (target === 'last') return count - 1;
    if (target === 'prev') return -1;
    return 0;
  }

  switch (target) {
    case 'next':
      return Math.min(count - 1, idx + 1);
    case 'prev':
      return Math.max(0, idx - 1);
    case 'first':
      return 0;
    case 'last':
      return count - 1;
    default:
      return idx;
  }
}

/**
 * @param {object} options
 * @param {Array<string|number>} options.keys
 * @param {string|number|null} [options.activeKey]
 * @param {(key: string|number, index: number) => void} [options.onSelect]
 * @param {(key: string|number, index: number) => void} [options.onActivate]
 * @param {React.RefObject<HTMLElement>} [options.containerRef]
 * @param {boolean} [options.enabled]
 */
export function useTableKeyboardNav({
  keys,
  activeKey = null,
  onSelect,
  onActivate,
  containerRef,
  enabled = true,
}) {
  // Ligne à révéler après le rendu (le focus ne peut pas suivre la sélection
  // avant que React ait appliqué le nouveau `activeKey`).
  const pendingFocusRef = useRef(null);

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null || key === undefined) return;
    pendingFocusRef.current = null;
    const root = containerRef?.current;
    if (!root) return;
    const row = root.querySelector(`[data-row-key="${CSS.escape(String(key))}"]`);
    if (!row) return;
    row.focus?.({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
  }, [activeKey, containerRef]);

  // Un clic sur une ligne donne le focus à cette ligne : les flèches marchent
  // tout de suite après un clic à la souris. On ne vole pas le focus aux
  // contrôles placés dans la ligne (boutons, cases à cocher, champs).
  useEffect(() => {
    if (!enabled) return undefined;
    const onMouseDown = (event) => {
      const root = containerRef?.current;
      const target = event.target;
      if (!root || !target?.closest || !root.contains(target)) return;
      if (
        target.closest('button, a, input, select, textarea, [role="checkbox"], [contenteditable]')
      ) {
        return;
      }
      const row = target.closest('[data-row-key]');
      if (row && row !== document.activeElement) row.focus?.({ preventScroll: true });
    };
    document.addEventListener('mousedown', onMouseDown, true);
    return () => document.removeEventListener('mousedown', onMouseDown, true);
  }, [containerRef, enabled]);

  const onKeyDown = useCallback(
    (event) => {
      if (!enabled) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (isTextField(event.target)) return;

      // On agit seulement depuis une ligne du tableau (ou son conteneur).
      const target = event.target;
      const inRow = target?.closest?.('[data-row-key]');
      const inContainer = containerRef?.current && containerRef.current === target;
      if (!inRow && !inContainer) return;

      if (event.key === 'Enter') {
        if (activeKey === null || activeKey === undefined) return;
        const index = resolveNavIndex(keys, activeKey, 'next');
        if (index < 0) return;
        event.preventDefault();
        onActivate?.(activeKey, index);
        return;
      }

      const step = KEY_TARGETS[event.key];
      if (!step) return;

      const index = resolveNavIndex(keys, activeKey, step);
      if (index < 0) return;
      event.preventDefault();

      const key = keys[index];
      pendingFocusRef.current = key;
      onSelect?.(key, index);
    },
    [enabled, keys, activeKey, onSelect, onActivate, containerRef],
  );

  const getRowProps = useCallback(
    (key) => {
      const isActive = String(key) === String(activeKey ?? '');
      return {
        'data-row-key': String(key),
        tabIndex: isActive ? 0 : -1,
      };
    },
    [activeKey],
  );

  return { onKeyDown, getRowProps };
}

export default useTableKeyboardNav;
