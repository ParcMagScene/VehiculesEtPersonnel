import { ChevronDown } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Button, TabBadge } from '@/design-system';

import { preloadModule } from '../../router/moduleLoaders';
import {
  DESKTOP_EXTERNAL_LINKS,
  DESKTOP_MODULES,
  isModuleAllowed,
} from '../../router/routes.config';

/**
 * Calcule le nombre d'entrées visibles dans la barre de modules.
 * `available <= 0` (tests sans mise en page) affiche tout.
 */
export function computeVisibleCount(widths, available, gap, moreWidth) {
  const count = widths.length;
  if (count === 0) return 0;
  if (!(available > 0)) return count;
  const total = widths.reduce((sum, width) => sum + width, 0) + gap * (count - 1);
  if (total <= available) return count;
  if (!(moreWidth > 0) || moreWidth > available) return 0;
  let used = moreWidth;
  let visible = 0;
  for (let index = 0; index < count; index += 1) {
    const next = used + gap + widths[index];
    if (next > available) break;
    used = next;
    visible += 1;
  }
  return visible;
}

const ModuleTabsNav = ({
  currentUser,
  tabPrefs = {},
  activeModule,
  setActiveModule,
  pendingRequestsCounts = {},
  pendingMaterialRequests = 0,
  controlsBadge = {},
  magtrisInviteCount = 0,
}) => {
  const barRef = useRef(null);
  const measureRef = useRef(null);
  const moreMeasureRef = useRef(null);
  const moreRef = useRef(null);
  const [visibleCount, setVisibleCount] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const entries = useMemo(() => {
    const allTabs = DESKTOP_MODULES.filter((tab) => isModuleAllowed(tab, currentUser));
    const hiddenTabs = tabPrefs.hiddenTabs || [];
    const tabOrder = tabPrefs.tabOrder || allTabs.map((tab) => tab.id);
    const orderedTabs = tabOrder
      .map((id) => allTabs.find((tab) => tab.id === id))
      .filter((tab) => tab && !hiddenTabs.includes(tab.id));
    allTabs.forEach((tab) => {
      if (!orderedTabs.find((item) => item.id === tab.id) && !hiddenTabs.includes(tab.id)) {
        orderedTabs.push(tab);
      }
    });

    const tabBadges = currentUser?.isAdmin
      ? {
          vehicles: pendingRequestsCounts.reservationRequests || 0,
          orders: pendingMaterialRequests || 0,
        }
      : {};
    const controlsCount = controlsBadge.late > 0 ? controlsBadge.late : controlsBadge.soon;
    const controlsVariant = controlsBadge.late > 0 ? 'late' : 'soon';
    const controlsLabel =
      controlsBadge.late > 0
        ? `${controlsBadge.late} contrôle(s) dépassé(s)`
        : `${controlsBadge.soon} contrôle(s) sous 7 jours`;

    const moduleEntries = orderedTabs.map((tab) => {
      const badges = [];
      const badgeCount = tabBadges[tab.id] || 0;
      if (badgeCount > 0) {
        badges.push({
          key: 'requests',
          count: badgeCount,
          label: `${badgeCount} demande(s) en attente`,
        });
      }
      if (tab.id === 'controles' && controlsCount > 0) {
        badges.push({
          key: 'controls',
          variant: controlsVariant,
          count: controlsCount,
          label: controlsLabel,
        });
      }
      if (tab.id === 'magtris' && magtrisInviteCount > 0) {
        badges.push({
          key: 'magtris',
          count: magtrisInviteCount,
          label: `${magtrisInviteCount} défi(s) TetriMag en attente`,
        });
      }
      return {
        key: `module-${tab.id}`,
        kind: 'module',
        tab,
        Icon: tab.icon,
        label: tab.label,
        badges,
        badgeTotal: badges.reduce((sum, badge) => sum + badge.count, 0),
      };
    });

    const linkEntries = DESKTOP_EXTERNAL_LINKS.map((link) => ({
      key: `link-${link.id}`,
      kind: 'link',
      link,
      Icon: link.icon,
      label: link.label,
      badges: [],
      badgeTotal: 0,
    }));

    return [...moduleEntries, ...linkEntries];
  }, [
    currentUser,
    tabPrefs.hiddenTabs,
    tabPrefs.tabOrder,
    pendingRequestsCounts.reservationRequests,
    pendingMaterialRequests,
    controlsBadge.late,
    controlsBadge.soon,
    magtrisInviteCount,
  ]);

  const entriesKey = entries.map((entry) => `${entry.key}:${entry.badgeTotal}`).join('|');

  const updateVisibleCount = useCallback(() => {
    const bar = barRef.current;
    const measure = measureRef.current;
    if (!bar || !measure) return;
    const available = bar.clientWidth;
    if (!(available > 0)) {
      setVisibleCount(null);
      return;
    }
    const style = window.getComputedStyle(bar);
    const padding =
      (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const gap = Number.parseFloat(window.getComputedStyle(measure).columnGap) || 4;
    const widths = Array.from(measure.children).map((child) => child.getBoundingClientRect().width);
    const moreWidth = moreMeasureRef.current?.getBoundingClientRect().width || 0;
    setVisibleCount(computeVisibleCount(widths, available - padding, gap, moreWidth));
  }, []);

  useLayoutEffect(() => {
    updateVisibleCount();
    const bar = barRef.current;
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateVisibleCount) : null;
    if (observer && bar) observer.observe(bar);
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) updateVisibleCount();
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [entriesKey, updateVisibleCount]);

  const visibleEntries = visibleCount === null ? entries : entries.slice(0, visibleCount);
  const overflowEntries = visibleCount === null ? [] : entries.slice(visibleCount);
  const overflowBadgeTotal = overflowEntries.reduce((sum, entry) => sum + entry.badgeTotal, 0);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (event) => {
      if (moreRef.current && !moreRef.current.contains(event.target)) setMenuOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const renderEntryContent = (entry) => {
    const { Icon } = entry;
    return (
      <>
        <Icon size={18} />
        <span>{entry.label}</span>
        {entry.badges.map((badge) => (
          <TabBadge
            key={badge.key}
            variant={badge.variant}
            count={badge.count}
            label={badge.label}
          />
        ))}
      </>
    );
  };

  const renderTab = (entry, { measure = false } = {}) => {
    const isActive = entry.kind === 'module' && activeModule === entry.tab.id;
    if (measure) {
      return (
        <span
          key={entry.key}
          className={`ui-btn ui-btn--ghost ui-btn--md module-tab ${isActive ? 'active' : ''}`}
          aria-hidden="true"
        >
          {renderEntryContent(entry)}
        </span>
      );
    }
    if (entry.kind === 'link') {
      return (
        <a
          key={entry.key}
          className="ui-btn ui-btn--ghost ui-btn--md module-tab"
          href={entry.link.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {renderEntryContent(entry)}
        </a>
      );
    }
    return (
      <Button
        variant="ghost"
        key={entry.key}
        className={`module-tab ${isActive ? 'active' : ''}`}
        onClick={() => setActiveModule(entry.tab.id)}
        onMouseEnter={() => preloadModule(entry.tab.id)}
        onFocus={() => preloadModule(entry.tab.id)}
        role="tab"
        aria-selected={isActive}
      >
        {renderEntryContent(entry)}
      </Button>
    );
  };

  const renderMenuItem = (entry) => {
    if (entry.kind === 'link') {
      return (
        <a
          key={entry.key}
          className="module-more-item"
          href={entry.link.href}
          target="_blank"
          rel="noopener noreferrer"
          role="menuitem"
          onClick={() => setMenuOpen(false)}
        >
          {renderEntryContent(entry)}
        </a>
      );
    }
    return (
      <Button
        key={entry.key}
        variant="ghost"
        className={`module-more-item ${activeModule === entry.tab.id ? 'active' : ''}`}
        role="menuitem"
        onClick={() => {
          setActiveModule(entry.tab.id);
          setMenuOpen(false);
        }}
        onMouseEnter={() => preloadModule(entry.tab.id)}
        onFocus={() => preloadModule(entry.tab.id)}
      >
        {renderEntryContent(entry)}
      </Button>
    );
  };

  return (
    <div className="header-modules" ref={barRef}>
      {visibleEntries.length > 0 && (
        <div className="module-tabs" role="tablist" aria-label="Module principal">
          {visibleEntries.map((entry) => renderTab(entry))}
        </div>
      )}

      {overflowEntries.length > 0 && (
        <div className="module-more" ref={moreRef}>
          <Button
            variant="ghost"
            className="module-tab"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls="module-more-menu"
            title="Afficher les modules supplémentaires"
          >
            <ChevronDown size={18} />
            <span>Plus</span>
            {overflowBadgeTotal > 0 && (
              <TabBadge
                count={overflowBadgeTotal}
                label={`${overflowBadgeTotal} notification(s) dans les autres modules`}
              />
            )}
          </Button>
          {menuOpen && (
            <div
              className="module-more-menu"
              id="module-more-menu"
              role="menu"
              aria-label="Modules supplémentaires"
            >
              {overflowEntries.map((entry) => renderMenuItem(entry))}
            </div>
          )}
        </div>
      )}

      <div className="module-tabs-measure" ref={measureRef} aria-hidden="true">
        {entries.map((entry) => renderTab(entry, { measure: true }))}
      </div>
      <span
        className="ui-btn ui-btn--ghost ui-btn--md module-tab module-tabs-measure-more"
        ref={moreMeasureRef}
        aria-hidden="true"
      >
        <ChevronDown size={18} />
        <span>Plus</span>
      </span>
    </div>
  );
};

export default React.memo(ModuleTabsNav);
