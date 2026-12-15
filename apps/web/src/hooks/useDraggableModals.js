/**
 * useDraggableModals — Hook global pour rendre TOUS les modals/dialogs
 * de l'application déplaçables (drag via header) et redimensionnables.
 *
 * Fonctionne par détection automatique via MutationObserver + event delegation.
 * Aucune modification des composants individuels n'est nécessaire.
 */
import { useEffect } from 'react';

/* ------------------------------------------------------------------ */
/*  Sélecteurs CSS pour détecter overlay / container / header          */
/* ------------------------------------------------------------------ */

// Tous les sélecteurs d'overlay connus (issus de l'inventaire 75 modals)
const OVERLAY_SELECTORS = [
  // Ne pas confondre les conteneurs de barre overlay (ui-overlay-scroll-*)
  // avec les vraies fenêtres modales : leur premier enfant serait sinon
  // transformé en fenêtre déplaçable.
  '[class*="-overlay"]:not([class*="ui-overlay-scroll"])',
  '[class*="dialog-overlay"]',
  '.modal-overlay',
  '.login-overlay',
  '.orders-overlay',
].join(',');

// Sélecteurs pour le container modal (enfant direct de l'overlay)
const MODAL_SELECTORS = [
  '[class*="-modal"]',
  '[class*="-dialog"]',
  '.modal-content',
  '.modal-container',
  '.confirm-dialog',
  '.access-request-modal',
].join(',');

// Sélecteurs pour le header (drag handle)
const HEADER_SELECTORS = ['[class*="-header"]', '.modal-header', '.dialog-header'].join(',');

// Classes à NE PAS traiter (ex: notification toasts, tooltips, etc.)
const IGNORE_CLASSES = ['toast', 'tooltip', 'popover', 'dropdown', 'snackbar'];

// Fenêtres qui ne sont pas déplaçables par nature : tiroirs latéraux et
// feuilles mobiles, dont l'animation d'entrée porte le sens (Drawer,
// BottomSheet, panneau de messagerie, notifications).
const NON_DRAGGABLE_RE =
  /(^|[-_ ])(drawer|bottom-sheet|sheet-panel|messaging-panel|notifications-popover|calendar-grid|pp-grid|planning-grid|wk-days-row)/;

// Classes de sous-éléments d'un modal qui matchent MODAL_SELECTORS par accident
// (ex: "ui-modal-body", "dialog-body", "task-step-header") — il faut les ignorer
// dans le walk pour ne JAMAIS prendre un sous-élément comme container draggable.
const SUBPART_RE =
  /-(body|footer|header|close|actions|title|name|cat|content|row|item|list|cell|grid|field|input|panel|toolbar|tab|tabs)\b/;

function isModalSubpart(el) {
  if (!el || !el.className) return false;
  const cls = typeof el.className === 'string' ? el.className : el.className?.baseVal || '';
  return SUBPART_RE.test(cls.toLowerCase());
}

/**
 * Vrai container de fenêtre : enhancé et soit enfant direct d'un overlay
 * (c'est alors forcément la fenêtre, même si son nom contient -content/-actions),
 * soit non ambigu (pas une sous-partie type -body/-header).
 */
function isModalContainer(el) {
  if (!el?.dataset?.draggableEnhanced) return false;
  if (el.parentElement?.matches?.(OVERLAY_SELECTORS)) return true;
  return !isModalSubpart(el);
}

/* ------------------------------------------------------------------ */
/*  Géométrie mémorisée (position / taille par fenêtre)                */
/* ------------------------------------------------------------------ */

const GEOMETRY_PREFIX = 'emag:modal-geometry:v1:';
const COMPACT_BREAKPOINT = 640;
const TRANSIENT_CLASSES = new Set(['modal-draggable-enhanced', 'modal-dragging', 'modal-resizing']);

function isCompactViewport() {
  return window.innerWidth <= COMPACT_BREAKPOINT;
}

/** Clé stable : classes du modal hors classes d'état, triées. */
function geometryKey(modal) {
  const raw = typeof modal.className === 'string' ? modal.className : '';
  const base = raw
    .split(/\s+/)
    .filter(Boolean)
    .filter((c) => !TRANSIENT_CLASSES.has(c))
    .sort()
    .join('.');
  return base || 'modal';
}

function readGeometry(modal) {
  try {
    const raw = window.localStorage.getItem(GEOMETRY_PREFIX + geometryKey(modal));
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function saveGeometry(modal, position = null) {
  if (!modal || !modal.dataset.dragInitialized) return;
  try {
    const rect = modal.getBoundingClientRect();
    window.localStorage.setItem(
      GEOMETRY_PREFIX + geometryKey(modal),
      JSON.stringify({
        // `position` évite de relire un rect encore animé par une transition CSS.
        left: position?.left ?? rect.left,
        top: position?.top ?? rect.top,
        width: modal.style.width ? rect.width : null,
        height: modal.style.height ? rect.height : null,
        viewport: isCompactViewport() ? 'mobile' : 'desktop',
      }),
    );
  } catch {
    /* stockage indisponible : la fenêtre reste déplaçable, sans mémoire */
  }
}

function clearGeometry(modal) {
  try {
    window.localStorage.removeItem(GEOMETRY_PREFIX + geometryKey(modal));
  } catch {
    /* ignore */
  }
}

/** Ramène une position dans le viewport en gardant 40 px visibles. */
function clampPosition(left, top, width) {
  const minVisible = 40;
  return {
    left: Math.max(-width + minVisible, Math.min(window.innerWidth - minVisible, left)),
    top: Math.max(0, Math.min(window.innerHeight - minVisible, top)),
  };
}

/** Fait passer le modal en position fixe (une seule fois) et renvoie son rect. */
function ensureFloating(modal) {
  const rect = modal.getBoundingClientRect();
  if (!modal.dataset.dragInitialized) {
    modal.dataset.dragOrigWidth = rect.width + 'px';
    modal.dataset.dragOrigHeight = rect.height + 'px';
    modal.dataset.dragInitialized = '1';
  }
  modal.style.position = 'fixed';
  modal.style.left = rect.left + 'px';
  modal.style.top = rect.top + 'px';
  modal.style.margin = '0';
  modal.style.transform = 'none';
  if (!modal.style.width || modal.style.width === 'auto') {
    modal.style.width = rect.width + 'px';
  }
  if (!modal.style.height || modal.style.height === 'auto') {
    modal.style.height = rect.height + 'px';
  }
  return rect;
}

/** Réapplique la géométrie mémorisée à l'ouverture d'une fenêtre. */
function applyStoredGeometry(modal) {
  // Sur mobile ou tablette étroite, la fenêtre suit la largeur de l’écran.
  // Une géométrie mémorisée sur desktop la placerait hors viewport.
  if (isCompactViewport()) return;
  const saved = readGeometry(modal);
  if (!saved || saved.viewport === 'mobile') return;

  const rect = modal.getBoundingClientRect();
  const width = saved.width || rect.width;
  const { left, top } = clampPosition(saved.left, saved.top, width);

  if (!modal.dataset.dragInitialized) {
    modal.dataset.dragOrigWidth = rect.width + 'px';
    modal.dataset.dragOrigHeight = rect.height + 'px';
  }
  modal.dataset.dragInitialized = '1';
  modal.style.position = 'fixed';
  modal.style.left = left + 'px';
  modal.style.top = top + 'px';
  modal.style.margin = '0';
  modal.style.transform = 'none';
  if (saved.width) {
    modal.style.width = width + 'px';
    modal.style.maxWidth = 'none';
  }
  if (saved.height && !modal.matches?.('.no-resize')) {
    modal.style.height = saved.height + 'px';
    modal.style.maxHeight = 'none';
  }
}

/** Ramène dans le viewport toutes les fenêtres déplacées (resize / rotation). */
function reclampVisibleModals() {
  document.querySelectorAll('[data-draggable-enhanced]').forEach((modal) => {
    if (!modal.style.left && !modal.style.top) return;
    const rect = modal.getBoundingClientRect();
    const { left, top } = clampPosition(rect.left, rect.top, rect.width);
    modal.style.left = left + 'px';
    modal.style.top = top + 'px';
  });
}

/** Déplacement au clavier (flèches sur l'en-tête focalisé). */
function onKeyDown(e) {
  if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
  const header = e.target.closest?.('.modal-drag-handle');
  if (!header) return;

  let modal = null;
  let candidate = header.parentElement;
  while (candidate) {
    if (isModalContainer(candidate)) {
      modal = candidate;
      break;
    }
    if (candidate.matches?.(OVERLAY_SELECTORS)) break;
    candidate = candidate.parentElement;
  }
  if (!modal) return;

  e.preventDefault();
  const rect = ensureFloating(modal);
  // La position courante vient du style inline : le rect peut être encore
  // animé par une transition CSS sur left/top.
  const baseLeft = parseFloat(modal.style.left) || rect.left;
  const baseTop = parseFloat(modal.style.top) || rect.top;
  const step = e.shiftKey ? 1 : 10;
  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
  const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
  const { left, top } = clampPosition(baseLeft + dx, baseTop + dy, rect.width);
  modal.style.left = left + 'px';
  modal.style.top = top + 'px';
  saveGeometry(modal, { left, top });
}

/* ------------------------------------------------------------------ */
/*  Logique de drag                                                    */
/* ------------------------------------------------------------------ */

/** State partagé pour le drag en cours */
const dragState = {
  active: false,
  modal: null,
  startX: 0,
  startY: 0,
  origLeft: 0,
  origTop: 0,
};

function onDragStart(e) {
  // Ignorer si on clique sur un bouton, input, select, textarea, svg, a
  const tag = e.target.tagName.toLowerCase();
  if (['button', 'input', 'select', 'textarea', 'a', 'svg', 'path', 'label'].includes(tag)) return;
  if (e.target.closest('button, input, select, textarea, a, svg, label, .no-drag')) return;

  // Ignorer les resize handles
  if (e.target.closest('.modal-resize-handle')) return;

  let modal = null;

  // 1) Chercher un header (drag handle préféré)
  const header = e.target.closest(HEADER_SELECTORS);
  if (header) {
    // Remonter depuis le PARENT du header pour trouver le vrai container modal.
    // STRICT : on n'accepte qu'un élément marqué data-draggable-enhanced (posé par
    // enhanceModal). Cela évite que le walk prenne par accident un sous-élément
    // dont la className contient -modal/-dialog (ui-modal-body, dialog-body, etc.).
    let candidate = header.parentElement;
    while (candidate) {
      if (isModalContainer(candidate)) {
        modal = candidate;
        break;
      }
      // Stopper à l'overlay pour ne pas remonter trop haut
      if (candidate.matches?.(OVERLAY_SELECTORS)) break;
      candidate = candidate.parentElement;
    }
  }

  // 2) Fallback : si pas de header, permettre le drag depuis le container modal
  //    mais seulement si le click est directement sur le modal ou un wrapper haut-niveau
  if (!modal) {
    // Remonter en chaîne jusqu'au premier modal enhancé (et non sous-élément).
    let cur = e.target;
    while (cur && cur !== document.body) {
      if (isModalContainer(cur)) {
        // Seulement si le clic n'est pas dans le body/content du modal.
        // Chercher l'ancêtre de contenu le plus proche : prendre le premier
        // descendant correspondant peut tomber sur .ui-modal-header-actions
        // et laisser passer les clics sur les champs, libellés ou cases.
        const content = e.target.closest?.(
          '[class*="body"], [class*="content"], [class*="actions"], [class*="footer"], form, table, ul, ol',
        );
        if (content && cur.contains(content)) return;
        modal = cur;
        break;
      }
      cur = cur.parentElement;
    }
  }

  if (!modal) return;

  // Vérifier que ce modal est bien dans un overlay (ou est positionné fixed/absolute)
  const overlay = modal.closest(OVERLAY_SELECTORS) || modal.parentElement;
  if (!overlay) return;

  // Ignorer les éléments à ne pas traiter
  const classes = (
    typeof modal.className === 'string' ? modal.className : modal.className?.baseVal || ''
  ).toLowerCase();
  if (IGNORE_CLASSES.some((c) => classes.includes(c))) return;

  e.preventDefault();

  // Passer en position fixe (et mémoriser les dimensions d'origine)
  const rect = ensureFloating(modal);
  const currentLeft = rect.left;
  const currentTop = rect.top;

  dragState.active = true;
  dragState.modal = modal;
  dragState.startX = e.clientX;
  dragState.startY = e.clientY;
  dragState.origLeft = currentLeft;
  dragState.origTop = currentTop;

  modal.classList.add('modal-dragging');
  document.body.style.userSelect = 'none';
  document.body.style.cursor = 'grabbing';
}

function onDragMove(e) {
  if (!dragState.active || !dragState.modal) return;

  const dx = e.clientX - dragState.startX;
  const dy = e.clientY - dragState.startY;

  let newLeft = dragState.origLeft + dx;
  let newTop = dragState.origTop + dy;

  // Garder dans les limites du viewport (au moins 40px visible)
  const modal = dragState.modal;
  const rect = modal.getBoundingClientRect();
  const minVisible = 40;

  newLeft = Math.max(-rect.width + minVisible, Math.min(window.innerWidth - minVisible, newLeft));
  newTop = Math.max(0, Math.min(window.innerHeight - minVisible, newTop));

  modal.style.left = newLeft + 'px';
  modal.style.top = newTop + 'px';
}

function onDragEnd() {
  if (!dragState.active) return;

  if (dragState.modal) {
    dragState.modal.classList.remove('modal-dragging');
    saveGeometry(dragState.modal);
  }

  dragState.active = false;
  dragState.modal = null;
  document.body.style.userSelect = '';
  document.body.style.cursor = '';
}

/* ------------------------------------------------------------------ */
/*  Logique de resize                                                  */
/* ------------------------------------------------------------------ */

const resizeState = {
  active: false,
  modal: null,
  handle: '',
  startX: 0,
  startY: 0,
  origW: 0,
  origH: 0,
  origLeft: 0,
  origTop: 0,
};

function createResizeHandles(modal) {
  if (modal.querySelector('.modal-resize-handle')) return; // Déjà ajouté

  const handles = ['se', 'sw', 'ne', 'nw', 'n', 's', 'e', 'w'];
  handles.forEach((dir) => {
    const handle = document.createElement('div');
    handle.className = `modal-resize-handle modal-resize-${dir}`;
    handle.dataset.resizeDir = dir;
    modal.appendChild(handle);
  });
}

function onResizeStart(e) {
  const handle = e.target.closest('.modal-resize-handle');
  if (!handle) return;

  const modal = handle.parentElement;
  if (!modal) return;

  e.preventDefault();
  e.stopPropagation();

  const rect = modal.getBoundingClientRect();
  const computedStyle = window.getComputedStyle(modal);

  // Assurer position fixed
  if (computedStyle.position !== 'fixed' && computedStyle.position !== 'absolute') {
    modal.style.position = 'fixed';
    modal.style.left = rect.left + 'px';
    modal.style.top = rect.top + 'px';
    modal.style.margin = '0';
    modal.style.transform = 'none';
  }
  if (modal.style.position !== 'fixed') {
    modal.style.position = 'fixed';
    modal.style.left = rect.left + 'px';
    modal.style.top = rect.top + 'px';
    modal.style.margin = '0';
    modal.style.transform = 'none';
  }

  resizeState.active = true;
  resizeState.modal = modal;
  resizeState.handle = handle.dataset.resizeDir;
  resizeState.startX = e.clientX;
  resizeState.startY = e.clientY;
  resizeState.origW = rect.width;
  resizeState.origH = rect.height;
  resizeState.origLeft = rect.left;
  resizeState.origTop = rect.top;

  modal.classList.add('modal-resizing');
  document.body.style.userSelect = 'none';
}

function onResizeMove(e) {
  if (!resizeState.active || !resizeState.modal) return;

  const dx = e.clientX - resizeState.startX;
  const dy = e.clientY - resizeState.startY;
  const modal = resizeState.modal;
  const dir = resizeState.handle;
  const minW = 200;
  const minH = 120;

  let newW = resizeState.origW;
  let newH = resizeState.origH;
  let newLeft = resizeState.origLeft;
  let newTop = resizeState.origTop;

  if (dir.includes('e')) newW = Math.max(minW, resizeState.origW + dx);
  if (dir.includes('w')) {
    newW = Math.max(minW, resizeState.origW - dx);
    newLeft = resizeState.origLeft + (resizeState.origW - newW);
  }
  if (dir.includes('s')) newH = Math.max(minH, resizeState.origH + dy);
  if (dir.includes('n')) {
    newH = Math.max(minH, resizeState.origH - dy);
    newTop = resizeState.origTop + (resizeState.origH - newH);
  }

  modal.style.width = newW + 'px';
  modal.style.height = newH + 'px';
  modal.style.left = newLeft + 'px';
  modal.style.top = newTop + 'px';
  modal.style.maxWidth = 'none';
  modal.style.maxHeight = 'none';
}

function onResizeEnd() {
  if (!resizeState.active) return;

  if (resizeState.modal) {
    resizeState.modal.classList.remove('modal-resizing');
    saveGeometry(resizeState.modal);
  }

  resizeState.active = false;
  resizeState.modal = null;
  document.body.style.userSelect = '';
}

/* ------------------------------------------------------------------ */
/*  Mouse move / up combiné                                            */
/* ------------------------------------------------------------------ */

function onMouseMove(e) {
  if (dragState.active) onDragMove(e);
  if (resizeState.active) onResizeMove(e);
}

function onMouseUp(e) {
  if (dragState.active) onDragEnd(e);
  if (resizeState.active) onResizeEnd(e);
}

/* ------------------------------------------------------------------ */
/*  Enhancer : ajoute les handles de resize à un modal détecté         */
/* ------------------------------------------------------------------ */

function enhanceModal(modal) {
  if (modal.dataset.draggableEnhanced) return;

  // Opt-out total : modals qui ne doivent jamais être déplacés ni redimensionnés.
  if (modal.matches?.('.no-drag-resize, [data-no-drag-resize="true"]')) return;

  // Ne pas enhancer les overlays eux-mêmes (ex: .ui-modal-overlay matche [class*="-modal"])
  if (modal.matches(OVERLAY_SELECTORS)) return;

  // Ne pas enhancer les sous-éléments d'un modal déjà enhancé (header, body, footer, etc.)
  if (modal.parentElement?.closest('[data-draggable-enhanced]')) return;

  // Ne pas enhancer les éléments qui sont clairement des sous-composants
  if (modal.matches(HEADER_SELECTORS)) return;

  // Vérifier qu'il ne faut pas ignorer
  const classes = (
    typeof modal.className === 'string' ? modal.className : modal.className?.baseVal || ''
  ).toLowerCase();
  if (IGNORE_CLASSES.some((c) => classes.includes(c))) return;

  // Tiroirs et feuilles mobiles : non déplaçables par nature.
  if (NON_DRAGGABLE_RE.test(classes)) return;

  // Exclure les sous-parties (body, footer, close, actions, title, name), sauf si
  // l'élément est l'enfant direct de l'overlay : c'est alors la fenêtre elle-même
  // (ex. .affaire-modal-content, .task-actions-modal).
  const directOverlayChild = !!modal.parentElement?.matches?.(OVERLAY_SELECTORS);
  if (!directOverlayChild && /-(body|footer|close|actions|title|name|cat|content)\b/.test(classes))
    return;

  modal.dataset.draggableEnhanced = '1';

  // `.no-resize` : fenêtre déplaçable mais non redimensionnable (layout interne fragile).
  if (!modal.matches?.('.no-resize')) createResizeHandles(modal);

  // Ajouter la classe pour le style de base
  modal.classList.add('modal-draggable-enhanced');

  // Ajouter cursor grab sur le header si présent
  const header = modal.querySelector(HEADER_SELECTORS);
  if (header) {
    header.classList.add('modal-drag-handle');
  } else {
    // Pas de header → ajouter une mini grip bar en haut du modal
    const gripBar = document.createElement('div');
    gripBar.className = 'modal-drag-handle modal-grip-bar';
    gripBar.title = 'Glisser pour déplacer';
    // Insérer au tout début du modal
    modal.insertBefore(gripBar, modal.firstChild);
  }

  // L'en-tête devient focusable pour le déplacement au clavier.
  const handle = modal.querySelector('.modal-drag-handle');
  if (handle && !handle.hasAttribute('tabindex')) handle.setAttribute('tabindex', '0');

  // Restaurer la position/taille mémorisées de cette fenêtre.
  applyStoredGeometry(modal);
}

/* ------------------------------------------------------------------ */
/*  Observer : détecte l'apparition des modals dans le DOM             */
/* ------------------------------------------------------------------ */

function scanAndEnhance(root = document.body) {
  // Scanner les overlays et chercher les containers modals (enfants directs uniquement)
  const overlays = root.querySelectorAll(OVERLAY_SELECTORS);
  overlays.forEach((overlay) => {
    // Ne prendre que les enfants directs de l'overlay qui matchent
    let found = false;
    Array.from(overlay.children).forEach((child) => {
      if (child.matches(MODAL_SELECTORS)) {
        enhanceModal(child);
        found = true;
      }
    });
    // Fallback : si aucun enfant direct ne matche, prendre le premier enfant
    if (!found) {
      const firstChild = overlay.firstElementChild;
      if (firstChild && firstChild !== overlay) {
        enhanceModal(firstChild);
      }
    }
  });

  // Scanner aussi les portals (modals hors overlay)
  const directModals = root.querySelectorAll(MODAL_SELECTORS);
  directModals.forEach((modal) => {
    // Vérifier que le parent est bien un overlay ou un portal root
    const parent = modal.parentElement;
    if (
      parent &&
      (parent.matches(OVERLAY_SELECTORS) ||
        parent === document.body ||
        parent.id === 'emag-modal-root')
    ) {
      enhanceModal(modal);
    }
  });
}

/* ------------------------------------------------------------------ */
/*  Double-click header → reset position                               */
/* ------------------------------------------------------------------ */

function onDblClick(e) {
  const header = e.target.closest(HEADER_SELECTORS);
  if (!header) return;

  // Remonter depuis le parent du header pour trouver le vrai modal
  let modal = null;
  let candidate = header.parentElement;
  while (candidate) {
    if (isModalContainer(candidate)) {
      modal = candidate;
      break;
    }
    if (candidate.matches?.(OVERLAY_SELECTORS)) break;
    candidate = candidate.parentElement;
  }
  if (!modal || !modal.dataset.dragInitialized) return;

  // Reset position et taille
  modal.style.position = '';
  modal.style.left = '';
  modal.style.top = '';
  modal.style.margin = '';
  modal.style.transform = '';
  modal.style.width = '';
  modal.style.height = '';
  modal.style.maxWidth = '';
  modal.style.maxHeight = '';
  delete modal.dataset.dragInitialized;
  clearGeometry(modal);
}

/* ------------------------------------------------------------------ */
/*  Hook React                                                         */
/* ------------------------------------------------------------------ */

export function useDraggableModals() {
  useEffect(() => {
    // Event listeners globaux — Pointer Events : souris, tactile et stylet.
    document.addEventListener('pointerdown', onDragStart, true);
    document.addEventListener('pointerdown', onResizeStart, true);
    document.addEventListener('pointermove', onMouseMove, true);
    document.addEventListener('pointerup', onMouseUp, true);
    document.addEventListener('pointercancel', onMouseUp, true);
    document.addEventListener('dblclick', onDblClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', reclampVisibleModals);
    window.addEventListener('orientationchange', reclampVisibleModals);

    // Scan initial
    scanAndEnhance();

    // MutationObserver pour détecter les nouveaux modals
    const observer = new MutationObserver((mutations) => {
      let needsScan = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              // Check si le node ajouté est un overlay ou contient des modals
              if (
                node.matches?.(OVERLAY_SELECTORS) ||
                node.matches?.(MODAL_SELECTORS) ||
                node.querySelector?.(OVERLAY_SELECTORS) ||
                node.querySelector?.(MODAL_SELECTORS)
              ) {
                needsScan = true;
                break;
              }
            }
          }
        }
        if (needsScan) break;
      }
      if (needsScan) {
        // Petit délai pour laisser React finir le rendu
        requestAnimationFrame(() => scanAndEnhance());
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      document.removeEventListener('pointerdown', onDragStart, true);
      document.removeEventListener('pointerdown', onResizeStart, true);
      document.removeEventListener('pointermove', onMouseMove, true);
      document.removeEventListener('pointerup', onMouseUp, true);
      document.removeEventListener('pointercancel', onMouseUp, true);
      document.removeEventListener('dblclick', onDblClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', reclampVisibleModals);
      window.removeEventListener('orientationchange', reclampVisibleModals);
      observer.disconnect();
    };
  }, []);
}
