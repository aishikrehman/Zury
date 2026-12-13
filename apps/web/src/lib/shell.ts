import { reactive, shallowRef } from 'vue';
import { i18n, display } from '@zury/shared';
import { takeShell } from './boot';

export interface Shell {
  lang: i18n.Language;
  wikiOrder?: { wiki?: string; lang?: string }[];
  ui: display.Ui;
  uiClasses: string;
  features: Record<string, boolean | number>;
  permissions: string[];
  csrfToken: string;
  user: { id: number; username: string; avatarUrl: string | null; homeWiki?: string | null; preferredLanguage: string | null } | null;
  onJury: boolean;
  askSetup?: boolean;
  approvalsWaiting: number;
  unreadNotifications: number;
  unreadRooms: number;
  bellNotes: { id: number; text: string; href: string; when: string; unread: boolean; kind: string; level: string }[];
}

const dictionaries = import.meta.glob<{ default: i18n.Dictionary }>('@dict/*.json');

export const shell = reactive({ ready: false }) as { ready: boolean } & Partial<Shell>;
export const text = shallowRef<i18n.Helpers>(i18n.helpers('en', {}));
export const can = (p: string) => (shell.permissions || []).includes(p);

export function zone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

export async function loadShell(): Promise<void> {
  const tz = zone();
  // The first visit: the page came before the time zone was known, and the site's language may follow it.
  const first = !!tz && !/(?:^|;\s*)zury_tz=/.test(document.cookie);
  if (tz && !document.cookie.includes(`zury_tz=${encodeURIComponent(tz)}`)) document.cookie = `zury_tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax`;
  let data = takeShell<Shell>() as Shell;
  if (first) data = null as unknown as Shell;
  for (let tries = 0; !data; tries++) {
    try {
      const r = await fetch('/api/shell', { credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      data = await r.json();
      break;
    } catch (err) {
      if (tries >= 5) throw err;
      await new Promise((go) => setTimeout(go, 400 * (tries + 1)));
    }
  }
  const code = data.lang.code;
  const file = Object.keys(dictionaries).find((k) => k.endsWith(`/${code}.json`));
  const dict = code !== 'en' && file ? (await dictionaries[file]()).default : {};
  text.value = i18n.helpers(code, dict, tz);
  Object.assign(shell, data, { ready: true });
  const html = document.documentElement;
  html.lang = code;
  html.dir = data.lang.dir;
  html.dataset.locale = data.lang.locale;
  html.className = [data.uiClasses, html.classList.contains('z-embed') ? 'z-embed' : ''].filter(Boolean).join(' ');
}
