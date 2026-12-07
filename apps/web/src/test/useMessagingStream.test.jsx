import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApi, mockNotificationSound } = vi.hoisted(() => ({
  mockApi: { getUnreadCount: vi.fn() },
  mockNotificationSound: {
    playNotificationVariant: vi.fn(),
    playNotificationSound: vi.fn(),
    requestNotificationPermission: vi.fn(),
    showBrowserNotification: vi.fn(),
  },
}));

vi.mock('../utils/api', () => ({ default: mockApi }));
vi.mock('../utils/notificationSound', () => mockNotificationSound);

class MockEventSource {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    this.onopen = null;
    this.onerror = null;
    this.closed = false;
    MockEventSource.instances.push(this);
  }

  addEventListener(name, callback) {
    this.listeners.set(name, callback);
  }

  emit(name, payload) {
    const callback = this.listeners.get(name);
    if (callback) callback({ data: JSON.stringify(payload) });
  }

  close() {
    this.closed = true;
  }
}

const originalEventSource = globalThis.EventSource;

/** Recharge le module pour repartir d'un flux vierge entre deux tests. */
async function loadModules() {
  vi.resetModules();
  const manager = await import('../utils/messagingStream');
  const { useMessagingStream } = await import('../hooks/useMessagingStream');
  return { manager, useMessagingStream };
}

async function flushBootstrap() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('messagingStream — connexion SSE partagée', () => {
  let modules;

  beforeEach(async () => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource;
    mockApi.getUnreadCount.mockResolvedValue({ unread: 0 });
    modules = await loadModules();
  });

  afterEach(() => {
    modules?.manager.closeMessagingStream();
    globalThis.EventSource = originalEventSource;
  });

  it('n’ouvre qu’une seule connexion pour plusieurs abonnés', () => {
    const onUnread = vi.fn();
    const onMessage = vi.fn();

    const off1 = modules.manager.subscribeMessaging({ onUnread });
    const off2 = modules.manager.subscribeMessaging({ onMessage });

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0].url).toBe('/api/messaging/sse');

    off1();
    expect(MockEventSource.instances[0].closed).toBe(false);

    off2();
    expect(MockEventSource.instances[0].closed).toBe(true);
  });

  it('rediffuse unread_update et new_message aux abonnés', () => {
    const onUnread = vi.fn();
    const onMessage = vi.fn();
    modules.manager.subscribeMessaging({ onUnread, onNewMessage: onMessage });

    const es = MockEventSource.instances[0];
    es.emit('unread_update', { unread: 4, conversation_id: 7, conversation_unread: 1 });
    es.emit('new_message', { id: 12, content: 'Salut' });

    expect(onUnread).toHaveBeenCalledWith({
      unread: 4,
      conversation_id: 7,
      conversation_unread: 1,
    });
    expect(onMessage).toHaveBeenCalledWith({ id: 12, content: 'Salut' });
  });

  it('bascule sur le polling si le flux ne s’ouvre pas', async () => {
    vi.useFakeTimers();
    try {
      const onUnread = vi.fn();
      modules.manager.subscribeMessaging({ onUnread });

      // Aucun onopen ni onerror : connexion muette (flux bufferisé).
      await vi.advanceTimersByTimeAsync(6000);

      expect(mockApi.getUnreadCount).toHaveBeenCalled();
      expect(onUnread).toHaveBeenCalledWith({ unread: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('arrête le polling une fois le flux ouvert', async () => {
    vi.useFakeTimers();
    try {
      modules.manager.subscribeMessaging({});
      await vi.advanceTimersByTimeAsync(6000);
      const callsAprèsRepli = mockApi.getUnreadCount.mock.calls.length;
      expect(callsAprèsRepli).toBeGreaterThan(0);

      MockEventSource.instances[0].onopen();
      await vi.advanceTimersByTimeAsync(30000);

      expect(mockApi.getUnreadCount.mock.calls.length).toBe(callsAprèsRepli);
    } finally {
      vi.useRealTimers();
    }
  });

  it('signale l’état de la connexion aux nouveaux abonnés', () => {
    modules.manager.subscribeMessaging({});
    const onStatus = vi.fn();
    modules.manager.subscribeMessaging({ onStatus });

    expect(onStatus).toHaveBeenCalledWith('closed');

    act(() => {
      MockEventSource.instances[0].onopen();
    });

    const lateStatus = vi.fn();
    modules.manager.subscribeMessaging({ onStatus: lateStatus });
    expect(lateStatus).toHaveBeenCalledWith('open');
  });
});

describe('useMessagingStream — notifications et préférences', () => {
  let modules;
  let toast;

  beforeEach(async () => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource;
    mockApi.getUnreadCount.mockResolvedValue({ unread: 1 });
    toast = { info: vi.fn() };
    modules = await loadModules();
  });

  afterEach(() => {
    modules?.manager.closeMessagingStream();
    globalThis.EventSource = originalEventSource;
  });

  it('ouvre une connexion et joue la variante de son choisie', async () => {
    const userPrefsRef = {
      current: {
        soundEnabled: true,
        notificationsEnabled: true,
        notificationSoundVariant: 'chime',
      },
    };
    renderHook(() =>
      modules.useMessagingStream({
        currentUser: { id: 1 },
        userPrefsRef,
        showMessagingRef: { current: false },
        toast,
      }),
    );
    await flushBootstrap();

    expect(MockEventSource.instances).toHaveLength(1);

    act(() => {
      MockEventSource.instances[0].emit('unread_update', { unread: 3 });
    });

    expect(mockNotificationSound.playNotificationVariant).toHaveBeenCalledWith('chime');
    expect(toast.info).toHaveBeenCalledWith('💬 2 nouveaux messages');
    expect(mockNotificationSound.showBrowserNotification).toHaveBeenCalled();
  });

  it('respecte soundEnabled et notificationsEnabled à false', async () => {
    const userPrefsRef = {
      current: { soundEnabled: false, notificationsEnabled: false },
    };
    renderHook(() =>
      modules.useMessagingStream({
        currentUser: { id: 1 },
        userPrefsRef,
        showMessagingRef: { current: false },
        toast,
      }),
    );
    await flushBootstrap();

    act(() => {
      MockEventSource.instances[0].emit('unread_update', { unread: 2 });
    });

    expect(mockNotificationSound.playNotificationVariant).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(mockNotificationSound.showBrowserNotification).not.toHaveBeenCalled();
  });

  it('n’affiche ni toast ni notification navigateur si la messagerie est ouverte', async () => {
    renderHook(() =>
      modules.useMessagingStream({
        currentUser: { id: 1 },
        userPrefsRef: { current: { notificationsEnabled: true } },
        showMessagingRef: { current: true },
        toast,
      }),
    );
    await flushBootstrap();

    act(() => {
      MockEventSource.instances[0].emit('unread_update', { unread: 5 });
    });

    expect(mockNotificationSound.playNotificationVariant).toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(mockNotificationSound.showBrowserNotification).not.toHaveBeenCalled();
  });

  it('transmet new_message à onNewMessage', async () => {
    const onNewMessage = vi.fn();
    renderHook(() => modules.useMessagingStream({ currentUser: { id: 1 }, onNewMessage }));
    await flushBootstrap();

    act(() => {
      MockEventSource.instances[0].emit('new_message', { id: 9, content: 'Bonjour' });
    });

    expect(onNewMessage).toHaveBeenCalledWith({ id: 9, content: 'Bonjour' });
  });

  it('ferme la connexion au démontage', async () => {
    const { unmount } = renderHook(() => modules.useMessagingStream({ currentUser: { id: 1 } }));
    await flushBootstrap();
    expect(MockEventSource.instances[0].closed).toBe(false);

    unmount();

    expect(MockEventSource.instances[0].closed).toBe(true);
  });

  it('ne se connecte pas sans utilisateur', () => {
    renderHook(() => modules.useMessagingStream({ currentUser: null }));

    expect(MockEventSource.instances).toHaveLength(0);
  });
});
