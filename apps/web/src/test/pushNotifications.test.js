import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  subscribeToPush,
  unsubscribeFromPush,
  urlBase64ToUint8Array,
} from '../utils/pushNotifications';

const apiMock = vi.hoisted(() => ({
  getPushPublicKey: vi.fn(),
  subscribePush: vi.fn(),
  unsubscribePush: vi.fn(),
}));

vi.mock('../utils/api', () => ({ default: apiMock }));

const PUBLIC_KEY = 'AQIDBA'; // [1, 2, 3, 4] en base64url

let originalServiceWorker;
let originalPushManager;
let originalNotification;
let registration;
let pushManager;

beforeEach(() => {
  originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');
  originalNotification = Object.getOwnPropertyDescriptor(window, 'Notification');

  pushManager = {
    getSubscription: vi.fn().mockResolvedValue(null),
    subscribe: vi.fn(),
  };
  registration = {
    scope: 'http://localhost/',
    pushManager,
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistrations: vi.fn().mockResolvedValue([registration]),
    },
  });
  Object.defineProperty(window, 'PushManager', {
    configurable: true,
    value: function PushManager() {},
  });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: { permission: 'granted', requestPermission: vi.fn() },
  });
  apiMock.getPushPublicKey.mockReset().mockResolvedValue({ publicKey: PUBLIC_KEY });
  apiMock.subscribePush.mockReset().mockResolvedValue({ success: true });
  apiMock.unsubscribePush.mockReset().mockResolvedValue({ success: true });
});

afterEach(() => {
  if (originalServiceWorker) {
    Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
  } else {
    delete navigator.serviceWorker;
  }
  if (originalPushManager) {
    Object.defineProperty(window, 'PushManager', originalPushManager);
  } else {
    delete window.PushManager;
  }
  if (originalNotification) {
    Object.defineProperty(window, 'Notification', originalNotification);
  } else {
    delete window.Notification;
  }
});

describe('pushNotifications', () => {
  it('convertit la clé VAPID base64url en octets', () => {
    expect(Array.from(urlBase64ToUint8Array(PUBLIC_KEY))).toEqual([1, 2, 3, 4]);
  });

  it('abonne l’appareil et transmet l’abonnement à l’API', async () => {
    const subscription = {
      endpoint: 'https://push.example/device',
      options: {},
      toJSON: () => ({ endpoint: 'https://push.example/device', keys: { p256dh: 'p', auth: 'a' } }),
    };
    pushManager.subscribe.mockResolvedValue(subscription);

    const result = await subscribeToPush();

    expect(result).toEqual({ ok: true, endpoint: subscription.endpoint });
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    expect(apiMock.subscribePush).toHaveBeenCalledWith(subscription.toJSON());
  });

  it('renvoie no-service-worker sans service worker racine', async () => {
    navigator.serviceWorker.getRegistrations.mockResolvedValue([
      { scope: 'http://localhost/dev/' },
    ]);
    const result = await subscribeToPush();
    expect(result).toEqual({ ok: false, reason: 'no-service-worker' });
    expect(apiMock.getPushPublicKey).not.toHaveBeenCalled();
  });

  it('se désabonne côté serveur et navigateur', async () => {
    const subscription = {
      endpoint: 'https://push.example/device',
      unsubscribe: vi.fn().mockResolvedValue(true),
    };
    pushManager.getSubscription.mockResolvedValue(subscription);

    const result = await unsubscribeFromPush();

    expect(result).toEqual({ ok: true });
    expect(apiMock.unsubscribePush).toHaveBeenCalledWith(subscription.endpoint);
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });
});
