import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useSelectDropdown } from './useSelectDropdown';

const keyEvent = (key) => ({ key, preventDefault: vi.fn() });

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('useSelectDropdown', () => {
  it('ouvre, bascule et ferme', () => {
    const { result } = renderHook(() => useSelectDropdown());

    expect(result.current.open).toBe(false);

    act(() => result.current.toggleDropdown());
    expect(result.current.open).toBe(true);

    act(() => result.current.toggleDropdown());
    expect(result.current.open).toBe(false);

    act(() => result.current.toggleDropdown());
    expect(result.current.open).toBe(true);

    act(() => result.current.close());
    expect(result.current.open).toBe(false);
  });

  it('refuse ouverture et clavier quand disabled', () => {
    const { result } = renderHook(() => useSelectDropdown({ disabled: true }));

    act(() => result.current.toggleDropdown());
    expect(result.current.open).toBe(false);

    const event = keyEvent('ArrowDown');
    act(() => result.current.handleKeyDown(event));
    expect(result.current.open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('ignore le clavier et la bascule si disabled devient vrai pendant ouverture', () => {
    const { result, rerender } = renderHook(
      ({ disabled }) => useSelectDropdown({ disabled, itemCount: 2 }),
      { initialProps: { disabled: false } },
    );

    act(() => result.current.toggleDropdown());
    expect(result.current.open).toBe(true);

    rerender({ disabled: true });
    const event = keyEvent('ArrowDown');
    act(() => result.current.handleKeyDown(event));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(result.current.highlightIdx).toBe(0);

    act(() => result.current.toggleDropdown());
    expect(result.current.open).toBe(true);

    act(() => result.current.close());
    expect(result.current.open).toBe(false);
  });

  it('ouvre au clavier quand la liste est fermee', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
      const { result, unmount } = renderHook(() => useSelectDropdown());
      const event = keyEvent(key);

      act(() => result.current.handleKeyDown(event));

      expect(result.current.open).toBe(true);
      expect(event.preventDefault).toHaveBeenCalled();
      unmount();
    }
  });

  it('ignore une touche sans action quand la liste est fermee', () => {
    const { result } = renderHook(() => useSelectDropdown());
    const event = keyEvent('a');

    act(() => result.current.handleKeyDown(event));

    expect(result.current.open).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('gere les fleches, Entree, Echap et Tab quand la liste est ouverte', () => {
    const onSelect = vi.fn();
    const { result } = renderHook(() => useSelectDropdown({ itemCount: 3 }));

    act(() => result.current.toggleDropdown());

    act(() => result.current.handleKeyDown(keyEvent('ArrowDown'), onSelect));
    expect(result.current.highlightIdx).toBe(1);

    act(() => result.current.handleKeyDown(keyEvent('ArrowDown'), onSelect));
    expect(result.current.highlightIdx).toBe(2);

    act(() => result.current.handleKeyDown(keyEvent('ArrowDown'), onSelect));
    expect(result.current.highlightIdx).toBe(2);

    act(() => result.current.handleKeyDown(keyEvent('ArrowUp'), onSelect));
    expect(result.current.highlightIdx).toBe(1);

    const enter = keyEvent('Enter');
    act(() => result.current.handleKeyDown(enter, onSelect));
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith(1);

    const escape = keyEvent('Escape');
    act(() => result.current.handleKeyDown(escape, onSelect));
    expect(escape.preventDefault).toHaveBeenCalled();
    expect(result.current.open).toBe(false);

    act(() => result.current.toggleDropdown());
    act(() => result.current.handleKeyDown(keyEvent('Tab'), onSelect));
    expect(result.current.open).toBe(false);
  });

  it('ne selectionne rien sur Entree avec une liste vide ou sans callback', () => {
    const onSelect = vi.fn();
    const { result } = renderHook(() => useSelectDropdown({ itemCount: 0 }));

    act(() => result.current.toggleDropdown());

    const enter = keyEvent('Enter');
    act(() => result.current.handleKeyDown(enter, onSelect));
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();

    const enterWithoutCallback = keyEvent('Enter');
    act(() => result.current.handleKeyDown(enterWithoutCallback));
    expect(enterWithoutCallback.preventDefault).toHaveBeenCalled();
  });

  it('ne selectionne pas un index hors liste apres reduction des elements', () => {
    const onSelect = vi.fn();
    const { result, rerender } = renderHook(({ itemCount }) => useSelectDropdown({ itemCount }), {
      initialProps: { itemCount: 3 },
    });

    act(() => result.current.toggleDropdown());
    act(() => result.current.handleKeyDown(keyEvent('ArrowDown'), onSelect));
    act(() => result.current.handleKeyDown(keyEvent('ArrowDown'), onSelect));
    expect(result.current.highlightIdx).toBe(2);

    rerender({ itemCount: 1 });
    act(() => result.current.handleKeyDown(keyEvent('Enter'), onSelect));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('reinitialise le surlignage a l ouverture et quand resetKey change', () => {
    const { result, rerender } = renderHook(
      ({ resetKey }) => useSelectDropdown({ itemCount: 3, resetKey }),
      { initialProps: { resetKey: 'a' } },
    );

    act(() => result.current.toggleDropdown());
    act(() => result.current.handleKeyDown(keyEvent('ArrowDown')));
    expect(result.current.highlightIdx).toBe(1);

    rerender({ resetKey: 'b' });
    expect(result.current.highlightIdx).toBe(0);

    act(() => result.current.handleKeyDown(keyEvent('ArrowDown')));
    expect(result.current.highlightIdx).toBe(1);

    act(() => result.current.close());
    act(() => result.current.toggleDropdown());
    expect(result.current.highlightIdx).toBe(0);
  });

  it('ferme au mousedown exterieur et laisse ouvert un mousedown interieur', () => {
    const container = document.createElement('div');
    const inside = document.createElement('button');
    const outside = document.createElement('div');
    container.appendChild(inside);
    document.body.append(container, outside);

    const { result } = renderHook(() => useSelectDropdown());
    result.current.containerRef.current = container;

    act(() => result.current.toggleDropdown());
    act(() => {
      inside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(result.current.open).toBe(true);

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(result.current.open).toBe(false);
  });

  it('laisse ouvert un mousedown dans une ref supplementaire', () => {
    const container = document.createElement('div');
    const portal = document.createElement('div');
    const portalItem = document.createElement('button');
    const outside = document.createElement('div');
    portal.appendChild(portalItem);
    document.body.append(container, portal, outside);
    const portalRef = { current: portal };

    const { result } = renderHook(() => useSelectDropdown({ insideRefs: [portalRef] }));
    result.current.containerRef.current = container;

    act(() => result.current.toggleDropdown());
    act(() => {
      portalItem.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(result.current.open).toBe(true);

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(result.current.open).toBe(false);
  });

  it('garde le listener stable quand insideRefs change d identite', () => {
    const container = document.createElement('div');
    const portal = document.createElement('div');
    const portalItem = document.createElement('button');
    const outside = document.createElement('div');
    portal.appendChild(portalItem);
    document.body.append(container, portal, outside);
    const portalRef = { current: portal };
    const addSpy = vi.spyOn(document, 'addEventListener');

    const { result, rerender } = renderHook(({ refs }) => useSelectDropdown({ insideRefs: refs }), {
      initialProps: { refs: [portalRef] },
    });
    result.current.containerRef.current = container;

    act(() => result.current.toggleDropdown());
    const mousedownAdds = () => addSpy.mock.calls.filter(([type]) => type === 'mousedown').length;
    const initialAdds = mousedownAdds();

    rerender({ refs: [portalRef] });
    expect(mousedownAdds()).toBe(initialAdds);

    act(() => {
      portalItem.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(result.current.open).toBe(true);

    act(() => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(result.current.open).toBe(false);
    addSpy.mockRestore();
  });

  it('reste ouvert quand le mousedown detache la cible avant le listener document', () => {
    const container = document.createElement('div');
    const target = document.createElement('button');
    container.appendChild(target);
    document.body.appendChild(container);
    target.addEventListener('mousedown', () => target.remove());

    const { result } = renderHook(() => useSelectDropdown());
    result.current.containerRef.current = container;

    act(() => result.current.toggleDropdown());
    act(() => {
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(result.current.open).toBe(true);
  });
});
