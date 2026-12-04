import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    getGoogleEventsV2: vi.fn(),
  },
}));

vi.mock('../utils/api', () => ({ default: mockApi }));

import { useGoogleSync } from '../hooks/useGoogleSync';
import { invalidateGoogleEventsCache } from '../utils/googleEventsCache';

class MockBroadcastChannel {
  static instances = [];

  constructor(name) {
    this.name = name;
    this.closed = false;
    this.onmessage = null;
    this.postMessage = vi.fn();
    MockBroadcastChannel.instances.push(this);
  }

  close() {
    this.closed = true;
  }
}

describe('useGoogleSync', () => {
  const originalBroadcastChannel = globalThis.BroadcastChannel;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    invalidateGoogleEventsCache();
    MockBroadcastChannel.instances = [];
    globalThis.BroadcastChannel = MockBroadcastChannel;
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    invalidateGoogleEventsCache();
    globalThis.BroadcastChannel = originalBroadcastChannel;
  });

  // Avance le debounce de 300 ms puis laisse se terminer la chaîne de promesses
  // (lecture mémoire/IDB → fetch → setState).
  async function flushHook(ms = 350) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it('closes channel and clears scheduled timers on unmount', () => {
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    const { unmount } = renderHook(() =>
      useGoogleSync({
        isSignedIn: false,
        view: '',
        currentDate: new Date('2026-06-25T12:00:00.000Z'),
        calendarId: 'primary',
      }),
    );

    expect(MockBroadcastChannel.instances).toHaveLength(1);

    act(() => {
      MockBroadcastChannel.instances[0].onmessage?.({
        data: { type: 'leader-heartbeat', tabId: 'other-tab' },
      });
    });

    unmount();

    expect(MockBroadcastChannel.instances[0].closed).toBe(true);
    expect(clearIntervalSpy).toHaveBeenCalled();

    clearIntervalSpy.mockRestore();
  });

  it('switches to follower when receiving a foreign heartbeat', () => {
    const { result } = renderHook(() =>
      useGoogleSync({
        isSignedIn: false,
        view: '',
        currentDate: new Date('2026-06-25T12:00:00.000Z'),
        calendarId: 'primary',
      }),
    );

    expect(MockBroadcastChannel.instances).toHaveLength(1);
    expect(result.current.isLeader).toBe(true);

    act(() => {
      MockBroadcastChannel.instances[0].onmessage?.({
        data: { type: 'leader-heartbeat', tabId: 'other-tab' },
      });
    });

    expect(result.current.isLeader).toBe(false);
  });

  it('sert une entrée de cache fraîche sans second appel réseau au remontage', async () => {
    mockApi.getGoogleEventsV2.mockResolvedValue({
      items: [
        {
          id: 'ev-1',
          summary: 'AF 123',
          start: { date: '2026-06-22' },
          end: { date: '2026-06-23' },
        },
      ],
    });

    const currentDate = new Date('2026-06-25T12:00:00.000Z');
    const props = { isSignedIn: true, view: 'week', currentDate, calendarId: 'primary' };

    const first = renderHook(() => useGoogleSync(props));
    await flushHook();

    expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(1);
    expect(first.result.current.events.map((e) => e.id)).toEqual(['ev-1']);
    first.unmount();

    // Navigation : le module est démonté puis remonté, le cache mémoire est encore frais.
    const second = renderHook(() => useGoogleSync(props));
    // Les événements sont disponibles dès le premier rendu, sans attendre le réseau.
    expect(second.result.current.events.map((e) => e.id)).toEqual(['ev-1']);

    await flushHook();
    expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(1);
    second.unmount();
  });

  it('recharge les événements quand la vue change de plage', async () => {
    mockApi.getGoogleEventsV2
      .mockResolvedValueOnce({ items: [{ id: 'week-1' }] })
      .mockResolvedValueOnce({ items: [{ id: 'month-1' }] });

    const currentDate = new Date('2026-06-25T12:00:00.000Z');
    const { result, rerender, unmount } = renderHook(
      ({ view }) => useGoogleSync({ isSignedIn: true, view, currentDate, calendarId: 'primary' }),
      { initialProps: { view: 'week' } },
    );

    await flushHook();
    expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(1);
    expect(result.current.events.map((e) => e.id)).toEqual(['week-1']);

    rerender({ view: 'month' });
    await flushHook();

    expect(mockApi.getGoogleEventsV2).toHaveBeenCalledTimes(2);
    expect(result.current.events.map((e) => e.id)).toEqual(['month-1']);

    const [weekQuery, monthQuery] = mockApi.getGoogleEventsV2.mock.calls.map(([params]) => params);
    expect(weekQuery.timeMin).not.toBe(monthQuery.timeMin);
    expect(weekQuery.timeMax).not.toBe(monthQuery.timeMax);

    unmount();
  });
});
