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

  return { ...view, loadConversations, loadMessages, markConversationRead };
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

  it('ajoute un new_message, met à jour le compteur et diffère l’accusé de lecture', () => {
    let conversationsState = [{ id: 9, unread_count: 1, last_message: null }];
    let messagesState = [];
    const setConversations = vi.fn((updater) => {
      conversationsState = typeof updater === 'function' ? updater(conversationsState) : updater;
    });
    const setMessages = vi.fn((updater) => {
      messagesState = typeof updater === 'function' ? updater(messagesState) : updater;
    });

    const { markConversationRead } = setup({
      conversations: conversationsState,
      setConversations,
      setMessages,
    });

    const payload = {
      id: 42,
      conversation_id: 9,
      sender_id: 7,
      sender_name: 'Alex',
      content: 'Salut',
      type: 'text',
      created_at: '2026-12-07T15:20:00.000Z',
    };

    act(() => {
      streamState.handlers.onNewMessage(payload);
    });

    expect(messagesState).toHaveLength(1);
    expect(messagesState[0]).toMatchObject({ id: 42, conversation_id: 9, content: 'Salut' });
    expect(conversationsState[0]).toMatchObject({
      id: 9,
      last_message: 'Salut',
      last_message_sender: 'Alex',
      unread_count: 0,
    });

    // L'accusé de lecture ne part qu'après le différé, pas à chaque message.
    expect(markConversationRead).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(markConversationRead).toHaveBeenCalledWith(9);
    expect(markConversationRead).toHaveBeenCalledTimes(1);

    // Un doublon du même message ne crée pas une seconde bulle.
    act(() => {
      streamState.handlers.onNewMessage(payload);
    });
    expect(messagesState).toHaveLength(1);
  });

  it('incrémente le compteur sans toucher aux messages d’une autre conversation', () => {
    let conversationsState = [
      { id: 9, unread_count: 0 },
      { id: 11, unread_count: 2 },
    ];
    let messagesState = [];

    setup({
      conversations: conversationsState,
      activeConversation: { id: 9 },
      setConversations: vi.fn((updater) => {
        conversationsState = typeof updater === 'function' ? updater(conversationsState) : updater;
      }),
      setMessages: vi.fn((updater) => {
        messagesState = typeof updater === 'function' ? updater(messagesState) : updater;
      }),
    });

    act(() => {
      streamState.handlers.onNewMessage({
        id: 77,
        conversation_id: 11,
        sender_name: 'Ailleurs',
        content: 'Hors écran',
        created_at: '2026-12-07T15:21:00.000Z',
      });
    });

    expect(messagesState).toHaveLength(0);
    expect(conversationsState.find((c) => c.id === 11)).toMatchObject({
      last_message: 'Hors écran',
      unread_count: 2,
    });
    expect(conversationsState[0].id).toBe(11);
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
