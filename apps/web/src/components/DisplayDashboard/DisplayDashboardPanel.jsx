// ═══════════════════════════════════════════════════════════════
// DisplayDashboardPanel — Panneau principal du module Dashboard
// Sous-module de Planning → onglet « Dashboard Écrans »
//
// Les paramètres de la TV (apparence, messages, couleurs, icônes,
// alertes, photo furtive, Sonos) sont dans les paramètres de
// l'application, section « Dashboard TV » (DashboardTvSettings).
// Ce panneau ne garde que le suivi des tâches et l'aperçu TV.
// ═══════════════════════════════════════════════════════════════

import './DisplayDashboardPanel.css';

import { ExternalLink } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { Toolbar, ToolbarGroup } from '@/design-system';

const TVPreviewPanel = lazy(() => import('./TVPreviewPanel'));
const DashboardTasksSidebar = lazy(() => import('./DashboardTasksSidebar'));

function getTvUrl() {
  const { hostname, port } = window.location;
  // Dev (Vite) → backend sur 3003 ; Preview/Prod → backend sur 3002
  if (port === '5174' || port === '5175') return `http://${hostname}:3003/tv`;
  if (port === '4173') return `http://${hostname}:3002/tv`;
  return `http://${hostname}:${port}/tv`;
}

function DisplayDashboardPanel() {
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem('ddp-sidebar-width');
    return saved ? Number(saved) : 280;
  });
  const isDragging = useRef(false);
  const bodyRef = useRef(null);
  const [resizing, setResizing] = useState(false);

  // Nettoyage si le panneau démonte pendant un glisser (évite un curseur bloqué).
  useEffect(
    () => () => {
      isDragging.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    },
    [],
  );

  // Glisser du séparateur sidebar ↔ aperçu.
  //
  // Pointer Events + capture : le séparateur garde la main même quand le curseur
  // passe au-dessus de l'iframe de l'aperçu. Avec l'ancien `mousedown` +
  // écouteurs `mousemove` sur `document`, l'iframe avalait les événements et le
  // glisser se figeait ; le `mouseup` émis dans l'iframe ne relâchait plus rien.
  const handleDividerPointerDown = useCallback((e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();

    const divider = e.currentTarget;
    isDragging.current = true;
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    try {
      divider.setPointerCapture(e.pointerId);
    } catch {
      // Capture indisponible (navigateur ancien) : les iframes restent
      // neutralisées par `pointer-events: none` pendant le glisser.
    }

    const onPointerMove = (ev) => {
      if (!isDragging.current || !bodyRef.current) return;
      const rect = bodyRef.current.getBoundingClientRect();
      const newWidth = Math.round(ev.clientX - rect.left);
      setSidebarWidth(Math.max(200, Math.min(newWidth, 500)));
    };

    const stopDragging = () => {
      if (!isDragging.current) return;
      isDragging.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setResizing(false);
      divider.removeEventListener('pointermove', onPointerMove);
      divider.removeEventListener('pointerup', stopDragging);
      divider.removeEventListener('pointercancel', stopDragging);
      divider.removeEventListener('lostpointercapture', stopDragging);
      try {
        divider.releasePointerCapture(e.pointerId);
      } catch {
        // Déjà relâchée.
      }
      setSidebarWidth((w) => {
        localStorage.setItem('ddp-sidebar-width', w);
        return w;
      });
    };

    divider.addEventListener('pointermove', onPointerMove);
    divider.addEventListener('pointerup', stopDragging);
    divider.addEventListener('pointercancel', stopDragging);
    divider.addEventListener('lostpointercapture', stopDragging);
  }, []);

  return (
    <div className="display-dashboard">
      <Toolbar variant="three-zone" label="Navigation du dashboard écrans">
        <ToolbarGroup />
        <ToolbarGroup />
        <ToolbarGroup align="end">
          <a
            href={getTvUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="display-tv-link"
            title="Ouvrir le Dashboard TV dans un nouvel onglet"
          >
            <ExternalLink size={14} />
            <span>{getTvUrl()}</span>
          </a>
        </ToolbarGroup>
      </Toolbar>

      {/* Corps : tâches du jour | divider | aperçu TV */}
      <div className={`display-body split${resizing ? ' is-resizing' : ''}`} ref={bodyRef}>
        <Suspense fallback={<div className="display-loading">Chargement…</div>}>
          <DashboardTasksSidebar style={{ width: sidebarWidth }} />
        </Suspense>

        <div
          className="display-split-divider"
          onPointerDown={handleDividerPointerDown}
          role="separator"
          aria-orientation="vertical"
          title="Glisser pour redimensionner"
        />

        <Suspense fallback={<div className="tv-preview-loading">Chargement aperçu…</div>}>
          <TVPreviewPanel style={{ flex: 1, minWidth: 0 }} />
        </Suspense>
      </div>
    </div>
  );
}

export default memo(DisplayDashboardPanel);
