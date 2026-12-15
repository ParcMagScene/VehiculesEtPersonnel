import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { useDraggableModals } from '../hooks/useDraggableModals';

const GEOMETRY_KEY = 'emag:modal-geometry:v1:ui-modal.ui-modal--md';
const BROADCAST_GEOMETRY_KEY =
  'emag:modal-geometry:v1:broadcast-alert-modal-test.ui-modal.ui-modal--md';
const DESKTOP_GEOMETRY = { left: 350, top: 45, width: 580, height: 810 };

function setViewport(width, height) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
}

function DraggableModalHarness() {
  useDraggableModals();
  return (
    <div className="ui-modal-overlay">
      <div
        className="ui-modal ui-modal--md"
        role="dialog"
        aria-label="Modal test"
        style={{ zIndex: 10000, position: 'relative' }}
      >
        <div className="ui-modal-header">Titre</div>
      </div>
    </div>
  );
}

function BroadcastModalHarness() {
  useDraggableModals();
  return (
    <div className="ui-modal-overlay">
      <div
        className="ui-modal ui-modal--md broadcast-alert-modal-test"
        role="dialog"
        aria-label="Modal de diffusion test"
        style={{ zIndex: 10000, position: 'relative' }}
      >
        <div className="ui-modal-header">
          <div className="ui-modal-header-actions">
            <button type="button">Fermer</button>
          </div>
          Titre
        </div>
        <div className="ui-modal-body">
          <div className="ui-modal-content">
            <label className="ui-checkbox">
              <input type="checkbox" className="ui-checkbox__input" />
              <span className="ui-checkbox__box" aria-hidden="true" />
              <span className="ui-checkbox__label">
                <span className="broadcast-modal-user-label">
                  <strong>Essai DEV</strong>
                </span>
              </span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}

function dispatchPointer(type, target) {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 100,
      clientY: 100,
      button: 0,
    }),
  );
}

describe('useDraggableModals — position des modals aux petites largeurs', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('ignore la géométrie desktop mémorisée sur un écran étroit', () => {
    setViewport(390, 780);
    window.localStorage.setItem(GEOMETRY_KEY, JSON.stringify(DESKTOP_GEOMETRY));

    const { container } = render(<DraggableModalHarness />);
    const modal = container.querySelector('.ui-modal--md');

    expect(modal).toHaveAttribute('data-draggable-enhanced', '1');
    expect(modal.style.position).toBe('relative');
    expect(modal.style.left).toBe('');
    expect(modal.style.top).toBe('');
    expect(modal.style.width).toBe('');
    expect(modal.style.height).toBe('');
  });

  it('ignore une géométrie enregistrée sur mobile quand on repasse sur desktop', () => {
    setViewport(1280, 900);
    window.localStorage.setItem(
      GEOMETRY_KEY,
      JSON.stringify({ ...DESKTOP_GEOMETRY, width: 358, viewport: 'mobile' }),
    );

    const { container } = render(<DraggableModalHarness />);
    const modal = container.querySelector('.ui-modal--md');

    expect(modal).toHaveAttribute('data-draggable-enhanced', '1');
    expect(modal.style.position).toBe('relative');
    expect(modal.style.left).toBe('');
    expect(modal.style.top).toBe('');
    expect(modal.style.width).toBe('');
    expect(modal.style.height).toBe('');
  });

  it('conserve la géométrie mémorisée sur desktop', () => {
    setViewport(1280, 900);
    window.localStorage.setItem(GEOMETRY_KEY, JSON.stringify(DESKTOP_GEOMETRY));

    const { container } = render(<DraggableModalHarness />);
    const modal = container.querySelector('.ui-modal--md');

    expect(modal).toHaveAttribute('data-draggable-enhanced', '1');
    expect(modal.style.position).toBe('fixed');
    expect(modal.style.left).toBe('350px');
    expect(modal.style.top).toBe('45px');
    expect(modal.style.width).toBe('580px');
    expect(modal.style.height).toBe('810px');
  });

  it('ne déplace pas la modal au clic sur un libellé ou une case', () => {
    setViewport(1280, 900);
    const { container } = render(<BroadcastModalHarness />);
    const modal = container.querySelector('.broadcast-alert-modal-test');

    for (const target of [
      modal.querySelector('strong'),
      modal.querySelector('.ui-checkbox__box'),
      modal.querySelector('.ui-checkbox__input'),
    ]) {
      dispatchPointer('pointerdown', target);
      expect(modal.classList.contains('modal-dragging')).toBe(false);
      expect(modal.style.position).toBe('relative');
      dispatchPointer('pointerup', document);
    }
    expect(window.localStorage.getItem(BROADCAST_GEOMETRY_KEY)).toBeNull();
  });

  it('continue de déplacer la modal depuis son en-tête', () => {
    setViewport(1280, 900);
    const { container } = render(<BroadcastModalHarness />);
    const modal = container.querySelector('.broadcast-alert-modal-test');
    const header = modal.querySelector('.ui-modal-header');

    dispatchPointer('pointerdown', header);
    expect(modal.classList.contains('modal-dragging')).toBe(true);
    expect(modal.style.position).toBe('fixed');
    dispatchPointer('pointerup', document);
    expect(modal.classList.contains('modal-dragging')).toBe(false);
  });
});
