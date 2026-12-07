import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { subscribeMessagingMock, streamState } = vi.hoisted(() => {
  const streamState = { handlers: null, status: 'closed' };
  const subscribeMessagingMock = vi.fn((handlers = {}) => {
    streamState.handlers = handlers;
    if (handlers.onStatus) handlers.onStatus(streamState.status);
    return () => {
      streamState.handlers = null;
    };
  });
  return { subscribeMessagingMock, streamState };
});

vi.mock('../utils/messagingStream', () => ({ subscribeMessaging: subscribeMessagingMock }));

import { FALLBACK_POLL_MS, useMessagingFeed } from '../hooks/useMessagingFeed';

function setup(overrides = {}) {
  const loadConversations = vi.fn();
  const loadMessages = vi.fn(() => Promise.resolve());
  const markConversationRead = vi.fn();

  const view = renderHook((props) => useMessagingFeed(props), {
    initialProps: {
      enabled: true,
      conversations: [{ id: 9, unread_count: 1 }],
      activeConversation: { id: 9 },
      loadConversations,
      loadMessages,
      markConversationRead,
      setConversations: vi.fn(),
      setMessages: vi.fn(),
      ...overrides,
    },
  });

  return { ...view, loadConversations, loadMessages };
}

describe('useMessagingFeed — repli polling du panneau desktop', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    streamState.handlers = null;
    streamState.status = 'closed';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rafraîchit la liste et la conversation ouverte toutes les 30 s quand le flux est fermé', () => {
    const { loadConversations, loadMessages } = setup();

    expect(FALLBACK_POLL_MS).toBe(30000);
    expect(loadConversations).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(FALLBACK_POLL_MS);
    });

    expect(loadConversations).toHaveBeenCalledTimes(1);
    expect(loadMessages).toHaveBeenCalledWith(9, { markAsRead: false });

    act(() => {
      vi.advanceTimersByTime(FALLBACK_POLL_MS);
    });

    expect(loadConversations).toHaveBeenCalledTimes(2);
    expect(loadMessages).toHaveBeenCalledTimes(2);
  });

  it('ne scrute pas quand le flux est ouvert', () => {
    streamState.status = 'open';
    const { loadConversations, loadMessages } = setup();

    act(() => {
      vi.advanceTimersByTime(120000);
    });

    expect(loadConversations).not.toHaveBeenCalled();
    expect(loadMessages).not.toHaveBeenCalled();
  });

  it('arrête le repli dès que le flux s’ouvre', () => {
    const { loadConversations } = setup();

    act(() => {
      vi.advanceTimersByTime(FALLBACK_POLL_MS);
    });
    expect(loadConversations).toHaveBeenCalledTimes(1);

    act(() => {
      streamState.handlers.onStatus('open');
    });

    act(() => {
      vi.advanceTimersByTime(120000);
    });

    expect(loadConversations).toHaveBeenCalledTimes(1);
  });

  it('ne scrute pas tant que l’écran est fermé, puis démarre à l’ouverture', () => {
    const { rerender, loadConversations } = setup({ enabled: false });

    act(() => {
      vi.advanceTimersByTime(90000);
    });
    expect(loadConversations).not.toHaveBeenCalled();

    rerender({
      enabled: true,
      conversations: [],
      activeConversation: null,
      loadConversations,
      loadMessages: vi.fn(() => Promise.resolve()),
      markConversationRead: vi.fn(),
      setConversations: vi.fn(),
      setMessages: vi.fn(),
    });

    act(() => {
      vi.advanceTimersByTime(FALLBACK_POLL_MS);
    });
    expect(loadConversations).toHaveBeenCalledTimes(1);
  });
});
