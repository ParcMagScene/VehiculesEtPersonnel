import { useEffect } from 'react';

const MIN_THUMB_HEIGHT = 28;
const HIDE_DELAY_MS = 900;

/**
 * Ajoute une barre de défilement verticale superposée à un conteneur scrollable.
 *
 * Le conteneur ne réserve plus la largeur de la barre native : les colonnes
 * gardent toute leur largeur et restent alignées avec les en-têtes. La barre
 * overlay est un enfant absolu du conteneur, repositionné à chaque scroll pour
 * rester visible en haut du viewport.
 */
export function useOverlayScrollbar(ref) {
  useEffect(() => {
    const element = ref?.current;
    if (!element) return undefined;

    element.classList.add('ui-overlay-scroll-host');

    const bar = document.createElement('div');
    bar.className = 'ui-overlay-scrollbar';
    bar.setAttribute('role', 'scrollbar');
    bar.setAttribute('aria-orientation', 'vertical');
    bar.setAttribute('aria-valuemin', '0');

    const thumb = document.createElement('div');
    thumb.className = 'ui-overlay-scrollbar-thumb';
    bar.appendChild(thumb);
    element.appendChild(bar);

    let frame = 0;
    let hideTimer = 0;
    let drag = null;

    const measure = () => {
      const viewHeight = element.clientHeight;
      const scrollHeight = element.scrollHeight;
      const overflow = scrollHeight - viewHeight;

      if (viewHeight <= 0 || overflow < 2) {
        bar.dataset.hidden = 'true';
        return;
      }

      bar.dataset.hidden = 'false';
      const thumbHeight = Math.max(
        MIN_THUMB_HEIGHT,
        Math.round((viewHeight * viewHeight) / scrollHeight),
      );
      const maxTop = Math.max(0, viewHeight - thumbHeight);
      const thumbTop = overflow > 0 ? (element.scrollTop / overflow) * maxTop : 0;

      bar.style.height = `${viewHeight}px`;
      bar.style.transform = `translate3d(0, ${element.scrollTop}px, 0)`;
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`;
      bar.setAttribute('aria-valuemax', String(Math.max(0, overflow)));
      bar.setAttribute('aria-valuenow', String(Math.round(element.scrollTop)));
    };

    const scheduleMeasure = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };

    const reveal = () => {
      bar.classList.add('is-visible');
      clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (!drag) bar.classList.remove('is-visible');
      }, HIDE_DELAY_MS);
    };

    const onScroll = () => {
      scheduleMeasure();
      reveal();
    };

    const setScrollFromPointer = (clientY) => {
      const rect = element.getBoundingClientRect();
      const thumbHeight = thumb.offsetHeight;
      const maxTop = Math.max(1, element.clientHeight - thumbHeight);
      const offsetY = Math.min(maxTop, Math.max(0, clientY - rect.top - thumbHeight / 2));
      const overflow = element.scrollHeight - element.clientHeight;
      element.scrollTop = (offsetY / maxTop) * overflow;
    };

    const onPointerDown = (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = event.pointerId;
      bar.classList.add('is-dragging');
      reveal();
      if (bar.setPointerCapture) {
        try {
          bar.setPointerCapture(event.pointerId);
        } catch {
          // Le pointeur a pu être relâché avant la capture.
        }
      }
      setScrollFromPointer(event.clientY);
    };

    const onPointerMove = (event) => {
      if (drag === null || event.pointerId !== drag) return;
      setScrollFromPointer(event.clientY);
      reveal();
    };

    const onPointerUp = (event) => {
      if (drag === null) return;
      if (bar.releasePointerCapture) {
        try {
          bar.releasePointerCapture(event.pointerId);
        } catch {
          // La capture n'est plus active.
        }
      }
      drag = null;
      bar.classList.remove('is-dragging');
      reveal();
    };

    const onPointerEnter = () => {
      clearTimeout(hideTimer);
      bar.classList.add('is-visible');
    };

    const onPointerLeave = () => {
      if (drag !== null) return;
      hideTimer = window.setTimeout(() => bar.classList.remove('is-visible'), 180);
    };

    element.addEventListener('scroll', onScroll, { passive: true });
    bar.addEventListener('pointerdown', onPointerDown);
    bar.addEventListener('pointermove', onPointerMove);
    bar.addEventListener('pointerup', onPointerUp);
    bar.addEventListener('pointercancel', onPointerUp);
    bar.addEventListener('pointerenter', onPointerEnter);
    bar.addEventListener('pointerleave', onPointerLeave);

    const resizeObserver = new ResizeObserver(scheduleMeasure);
    resizeObserver.observe(element);

    const contentObserver = new ResizeObserver(scheduleMeasure);
    const observeContent = () => {
      contentObserver.disconnect();
      for (const child of element.children) {
        if (child !== bar) contentObserver.observe(child);
      }
    };

    const mutationObserver = new MutationObserver(() => {
      observeContent();
      scheduleMeasure();
    });
    // Seuls les remplacements d'enfants directs changent la cible observée ;
    // les hauteurs internes sont déjà suivies par le ResizeObserver du contenu.
    mutationObserver.observe(element, { childList: true });

    observeContent();
    measure();

    return () => {
      element.removeEventListener('scroll', onScroll);
      bar.removeEventListener('pointerdown', onPointerDown);
      bar.removeEventListener('pointermove', onPointerMove);
      bar.removeEventListener('pointerup', onPointerUp);
      bar.removeEventListener('pointercancel', onPointerUp);
      bar.removeEventListener('pointerenter', onPointerEnter);
      bar.removeEventListener('pointerleave', onPointerLeave);
      clearTimeout(hideTimer);
      if (frame) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      contentObserver.disconnect();
      mutationObserver.disconnect();
      bar.remove();
      element.classList.remove('ui-overlay-scroll-host');
    };
  }, [ref]);
}

export default useOverlayScrollbar;
