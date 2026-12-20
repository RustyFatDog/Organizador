// Suscripción a notificaciones push en este dispositivo.
import { api } from './ui.js';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let registration = null;

export async function initPush() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  registration = await navigator.serviceWorker.register('/sw.js');
  if (!pushSupported()) return;
  const sub = await registration.pushManager.getSubscription();
  if (sub) api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } }).catch(() => {});
}

export async function currentSubscription() {
  if (!registration || !pushSupported()) return null;
  return registration.pushManager.getSubscription();
}

export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('No has dado permiso para las notificaciones');
  const { publicKey } = await api('/api/push/key');
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  return sub;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await sub.unsubscribe();
  await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
}

export async function testPush() {
  const sub = await currentSubscription();
  if (!sub) throw new Error('Activa primero los avisos');
  await api('/api/push/test', { method: 'POST', body: { endpoint: sub.endpoint } });
}
