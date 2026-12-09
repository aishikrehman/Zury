// The app: the service worker registered once for every page; the browser's offer
// to install, kept for the footer's and Settings' install buttons; and this device's push subscription.
import { reactive } from 'vue';
import { api } from '@/lib/api';

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<unknown> }

export const pwa = reactive({
  /** The browser offers to install Zury now. */
  canInstall: false,
  /** Zury is open as an installed app. */
  installed: false,
});

let offer: InstallPrompt | null = null;
let reg: Promise<ServiceWorkerRegistration | null> = Promise.resolve(null);
let started = false;

export const pushable = (): boolean => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function startPwa(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  pwa.installed = window.matchMedia?.('(display-mode: standalone)').matches || false;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as InstallPrompt; pwa.canInstall = true; });
  window.addEventListener('appinstalled', () => { offer = null; pwa.canInstall = false; pwa.installed = true; });
  if ('serviceWorker' in navigator) reg = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
}

export async function install(): Promise<void> {
  if (!offer) return;
  const o = offer;
  offer = null;
  pwa.canInstall = false;
  await o.prompt().catch(() => null);
  await o.userChoice.catch(() => null);
}

const fromB64u = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

/** Whether this device gets Zury's notifications now. */
export async function pushOn(): Promise<boolean> {
  if (!pushable()) return false;
  const r = await reg;
  return !!(r && await r.pushManager.getSubscription().catch(() => null));
}

/** Turns this device's notifications on or off; throws when it could not. */
export async function setPush(on: boolean): Promise<void> {
  const r = (await reg) || await navigator.serviceWorker.ready;
  if (on) {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('denied');
    const { key } = await api<{ key: string }>('/api/push/key');
    const sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
    const res = await api<{ ok: boolean }>('/api/push/subscribe', { method: 'POST', body: sub.toJSON() }).catch(() => ({ ok: false }));
    if (!res.ok) { await sub.unsubscribe().catch(() => null); throw new Error('refused'); }
  } else {
    const sub = await r.pushManager.getSubscription();
    if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => null); await sub.unsubscribe(); }
  }
}
