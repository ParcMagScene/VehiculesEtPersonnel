// Notifications Web Push — abonnement de l'appareil (service worker + VAPID).
// Le service worker n'existe qu'en PROD (racine /). En DEV (/dev/), ces
// fonctions renvoient un échec doux et l'app garde les notifications locales.
import api from './api';

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

function isPushSupported() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function getActiveRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  const registrations = await navigator.serviceWorker.getRegistrations();
  return (
    registrations.find((reg) => {
      try {
        return new URL(reg.scope).pathname === '/';
      } catch {
        return false;
      }
    }) || null
  );
}

function sameApplicationServerKey(existingKey, publicKey) {
  try {
    const existing = new Uint8Array(existingKey);
    const expected = urlBase64ToUint8Array(publicKey);
    if (existing.length !== expected.length) return false;
    for (let i = 0; i < existing.length; i += 1) {
      if (existing[i] !== expected[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Abonne l'appareil au push. Renvoie { ok, reason? }. */
export async function subscribeToPush() {
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };
  if (Notification.permission !== 'granted') return { ok: false, reason: 'permission-denied' };

  let registration = null;
  try {
    registration = await getActiveRegistration();
  } catch {
    registration = null;
  }
  if (!registration) return { ok: false, reason: 'no-service-worker' };

  try {
    const { publicKey } = await api.getPushPublicKey();
    if (!publicKey) return { ok: false, reason: 'no-vapid-key' };

    let subscription = await registration.pushManager.getSubscription();
    if (
      subscription &&
      subscription.options?.applicationServerKey &&
      !sameApplicationServerKey(subscription.options.applicationServerKey, publicKey)
    ) {
      await subscription.unsubscribe();
      subscription = null;
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await api.subscribePush(subscription.toJSON());
    return { ok: true, endpoint: subscription.endpoint };
  } catch (error) {
    console.warn('Abonnement push impossible:', error);
    return { ok: false, reason: 'error' };
  }
}

/** Supprime l'abonnement de l'appareil et prévient le serveur. */
export async function unsubscribeFromPush() {
  if (!isPushSupported()) return { ok: true };
  try {
    const registration = await getActiveRegistration();
    const subscription = registration?.pushManager
      ? await registration.pushManager.getSubscription()
      : null;
    if (!subscription) return { ok: true };
    const { endpoint } = subscription;
    try {
      await api.unsubscribePush(endpoint);
    } catch (error) {
      console.warn('Désabonnement push serveur impossible:', error);
    }
    try {
      await subscription.unsubscribe();
    } catch (error) {
      console.warn('Désabonnement push navigateur impossible:', error);
    }
    return { ok: true };
  } catch (error) {
    console.warn('Désabonnement push impossible:', error);
    return { ok: false, reason: 'error' };
  }
}
