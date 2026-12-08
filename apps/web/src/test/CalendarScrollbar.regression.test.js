/**
 * Garde anti-régression — barre verticale des plannings.
 *
 * Le bug initial venait de `.calendar-grid` : son `overflow-x: auto` créait
 * aussi un scroll vertical interne, et le gestionnaire global des fenêtres
 * déplaçables l'enrichissait avec une poignée. La barre native réduisait alors
 * la largeur utile de la grille par rapport aux en-têtes (décalage des jours).
 *
 * Le scroll doit rester sur `.calendar-scroll-area`, avec une barre overlay.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const appCss = readFileSync(resolve(__dirname, '../App.css'), 'utf8');
const indexCss = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
const calendarSource = readFileSync(
  resolve(__dirname, '../components/vehicles/Calendar.jsx'),
  'utf8',
);
const draggableModalsSource = readFileSync(
  resolve(__dirname, '../hooks/useDraggableModals.js'),
  'utf8',
);
const planningTaskRowSource = readFileSync(
  resolve(__dirname, '../components/planning/PlanningTaskRow.jsx'),
  'utf8',
);
const planningWeekSource = readFileSync(
  resolve(__dirname, '../components/planning/PlanningWeekView.jsx'),
  'utf8',
);

/** Extrait le premier bloc CSS dont la liste de sélecteurs contient `selector`. */
function extractBlock(source, selector) {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const normalized = selector.replace(/\s+/g, ' ').trim();
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(stripped)) !== null) {
    const selectors = match[1].split(',').map((item) => item.replace(/\s+/g, ' ').trim());
    if (selectors.includes(normalized)) return match[2];
  }
  return '';
}

describe('Calendrier — garde anti-régression scrollbar', () => {
  it('ne crée pas de scroll vertical interne sur .calendar-grid', () => {
    const block = extractBlock(appCss, '.calendar-grid');

    expect(block).not.toBe('');
    expect(block).toMatch(/overflow\s*:\s*visible/);
    expect(block).not.toMatch(/overflow-x\s*:\s*auto/);
    expect(block).not.toMatch(/overflow\s*:\s*auto/);
  });

  it('exclut la grille du gestionnaire de fenêtres déplaçables', () => {
    expect(calendarSource).toMatch(/className=\{`calendar-grid[^`]*no-drag-resize/);
    expect(draggableModalsSource).toMatch(/calendar-grid\|pp-grid\|planning-grid/);
  });

  it('ne transforme pas les conteneurs de scroll overlay en fenêtres déplaçables', () => {
    expect(draggableModalsSource).toContain(
      '[class*="-overlay"]:not([class*="ui-overlay-scroll"])',
    );
    expect(draggableModalsSource).toMatch(/wk-days-row/);
  });

  it('applique l’overlay aux sections Événements/Tâches de la semaine', () => {
    expect(planningWeekSource).toContain('const WeekScrollSection');
    expect(planningWeekSource).toContain('useOverlayScrollbar(ref)');
    expect(planningWeekSource).not.toMatch(/<div\s+className="wk-section\s/);
  });

  it('garde la localisation dans la colonne Titre/Nom sans colonne flex supplémentaire', () => {
    const nomIndex = planningTaskRowSource.indexOf('ev-col ev-col-nom');
    const locationIndex = planningTaskRowSource.indexOf('task-location-badge');
    const spacerIndex = planningTaskRowSource.indexOf('ev-col-spacer');

    expect(nomIndex).toBeGreaterThan(-1);
    expect(locationIndex).toBeGreaterThan(nomIndex);
    expect(spacerIndex).toBeGreaterThan(locationIndex);
    expect(planningTaskRowSource).not.toContain('ev-col task-location-badge');
  });

  it('conserve une barre overlay sans largeur réservée', () => {
    const block = extractBlock(indexCss, '.ui-overlay-scroll-host::-webkit-scrollbar');

    expect(block).not.toBe('');
    expect(block).toMatch(/width\s*:\s*0\s*!important/);
    expect(block).toMatch(/height\s*:\s*var\(--scrollbar-width\)\s*!important/);
  });

  it('ne réserve plus de gouttière sur les conteneurs de planning', () => {
    const block = extractBlock(indexCss, '.ui-drawer-body');

    expect(block).not.toBe('');
    expect(block).not.toMatch(/calendar-scroll-area|planning-grid-container|pp-scroll-area/);
  });
});
