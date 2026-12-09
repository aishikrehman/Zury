// The site's main navigation, as data: the top bar and the chat page's rail both draw it from here.
import { computed, reactive, watch } from 'vue';
import { useRoute } from 'vue-router';
import { i18n } from '@zury/shared';
import { shell, text, can, type Shell } from './shell';

export interface NavItem { href?: string; icon: string; label: string; active: boolean; count?: number; countTitle?: string; children?: NavItem[] }

export function useNav() {
  const route = useRoute();
  const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
  const path = computed(() => route.path);
  const isActive = (prefix: string, exact = false) => (exact ? path.value === prefix : path.value === prefix || path.value.startsWith(prefix + '/'));

  const navItems = computed<NavItem[]>(() => {
    const user = shell.user;
    const f = shell.features || {};
    const items: NavItem[] = [
      { href: user ? '/home' : '/', icon: 'home', label: t('Home'), active: isActive('/', true) || isActive('/home', true) },
      ...(user ? [{ href: '/dashboard', icon: 'layout-dashboard', label: t('Dashboard'), active: isActive('/dashboard') }] : []),
      {
        icon: 'calendar-event', label: t('Events'), active: isActive('/events') || path.value === '/series' || path.value.startsWith('/organizers'),
        children: [
          { href: '/events', icon: 'list', label: t('All events'), active: path.value === '/events' },
          { href: '/events/active', icon: 'player-play', label: t('Active'), active: isActive('/events/active') },
          { href: '/series', icon: 'stack-2', label: t('Series'), active: path.value === '/series' },
          { href: '/organizers', icon: 'users-group', label: t('Organizations'), active: path.value.startsWith('/organizers') },
        ],
      },
    ];
    if (user && shell.onJury) items.push({ href: '/review', icon: 'grid-scan', label: t('Review'), active: isActive('/review') });
    const tools: NavItem[] = [{ href: '/tools/tracking', icon: 'radar', label: t('Tracking'), active: path.value.startsWith('/tools/tracking') }];
    if (f.copyCheck !== false) tools.push({ href: '/tools/copy', icon: 'copy-check', label: t('Copy check'), active: path.value.startsWith('/tools/copy') });
    if (user && f.certificateTool !== false) tools.push({ href: '/tools/certificates', icon: 'certificate', label: t('Certificate tool'), active: path.value.startsWith('/tools/certificates') });
    tools.push({ href: '/verify', icon: 'rosette-discount-check', label: t('Check a certificate'), active: path.value.startsWith('/verify') });
    if (user && can('accessAdmin')) tools.push({ href: '/tools/mass', icon: 'speakerphone', label: t('Mass message'), active: isActive('/tools/mass') });
    items.push({ icon: 'tools', label: t('Tools'), active: tools.some((k) => k.active), children: tools });
    if (can('createEvent')) items.push({ href: '/create/event', icon: 'plus', label: t('Organize'), active: isActive('/create/event') || isActive('/create/import') || isActive('/create/series') });
    if (can('accessAdmin')) items.push({ href: '/admin', icon: 'shield-lock', label: t('Administration'), active: isActive('/admin'), count: shell.approvalsWaiting || 0, countTitle: t('Waiting for approval') });
    return items;
  });

  return {
    route,
    t,
    fmt: (n: number) => text.value.formatNumber(n),
    navItems,
    languages: Object.values(i18n.LANGUAGES),
    unread: computed(() => shell.unreadNotifications || 0),
    noteIcon: (level: string) => ({ good: 'circle-check', urgent: 'alert-triangle' } as Record<string, string>)[level] || 'bell',
  };
}

// The bell: a quiet check of the unread count every 45 seconds while the
// page is in front, a soft chime when it grows (one tab only), the list fetched again each time the menu opens,
// and the sound switch (localStorage "zury.sound").
const store = {
  get: (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};
export const bell = reactive({ sound: store.get('zury.sound') !== 'off' });

let audio: AudioContext | null = null;
function chime(): void {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audio = audio || new AC();
    const t0 = audio.currentTime;
    for (const [f, d] of [[880, 0], [1320, 0.12]]) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.12, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.35);
      o.connect(g).connect(audio.destination);
      o.start(t0 + d);
      o.stop(t0 + d + 0.4);
    }
  } catch { /* no audio here */ }
}

export function toggleSound(): void {
  bell.sound = !bell.sound;
  store.set('zury.sound', bell.sound ? 'on' : 'off');
  if (bell.sound) chime();
}

function setUnread(n: number): void {
  if (n > (shell.unreadNotifications || 0)) {
    // Several tabs open: only one chimes.
    const last = Number(store.get('zury.chimeAt')) || 0;
    if (bell.sound && Date.now() - last > 20000) { store.set('zury.chimeAt', String(Date.now())); chime(); }
  }
  shell.unreadNotifications = n;
}

const getJson = async (url: string): Promise<Record<string, unknown> | number> => {
  const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  return r.ok ? r.json() : r.status;
};

/** The menu's list and the count, fetched again (each time the menu opens). */
export async function loadBell(): Promise<void> {
  if (!shell.user) return;
  const d = await getJson('/api/notifications.json').catch(() => 0);
  if (typeof d === 'number') return;
  shell.bellNotes = (d.items as Shell['bellNotes']) || [];
  setUnread(Number(d.unread) || 0);
}

let bellStarted = false;
let bellStopped = false;
async function checkBell(): Promise<void> {
  if (!shell.user || bellStopped || document.hidden) return;
  const d = await getJson('/api/notifications/count.json').catch(() => 0);
  if (d === 401) { bellStopped = true; return; }
  if (typeof d === 'number') return;
  const n = Number(d.unread) || 0;
  const was = shell.unreadNotifications || 0;
  if (n === was) return;
  setUnread(n);
  // Something new: the menu's list too, so it is there when the menu opens.
  if (n > was) void loadBell();
}

/** Starts the bell's quiet check, once for the tab. */
export function startBell(): void {
  if (bellStarted || typeof window === 'undefined') return;
  bellStarted = true;
  setInterval(checkBell, 45_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkBell(); });
}

/** A menu kept open on clicks inside it (data-bs-auto-close="outside") closes once a link in it has changed
 *  the page. Give it an element inside the menu. */
export function closeOnPageChange(inside: { value: HTMLElement | null }): void {
  const route = useRoute();
  watch(() => route.fullPath, () => {
    const box = inside.value?.closest('.dropdown, .dropend, .dropup, .dropstart');
    const btn = box?.querySelector<HTMLElement>(':scope > [data-bs-toggle="dropdown"]');
    if (btn && btn.getAttribute('aria-expanded') === 'true') btn.click();
  });
}
