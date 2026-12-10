// The page frame's data (/api/shell) and the text helpers built from it: one copy for the whole app.
import { reactive, shallowRef } from 'vue';
import { i18n, display } from '@zury/shared';
import { takeShell } from './boot';

export interface Shell {
  lang: i18n.Language;
  ui: display.Ui;
  uiClasses: string;
  features: Record<string, boolean | number>;
  permissions: string[];
  csrfToken: string;
  user: { id: number; username: string; avatarUrl: string | null; homeWiki?: string | null; preferredLanguage: string | null } | null;
  onJury: boolean;
  approvalsWaiting: number;
  unreadNotifications: number;
  unreadRooms: number;
  bellNotes: { id: number; text: string; href: string; when: string; unread: boolean; kind: string; level: string }[];
}

// Each language's dictionary is its own file, fetched only when that language is used.
const dictionaries = import.meta.glob<{ default: i18n.Dictionary }>('@dict/*.json');

export const shell = reactive({ ready: false }) as { ready: boolean } & Partial<Shell>;
export const text = shallowRef<i18n.Helpers>(i18n.helpers('en', {}));
export const can = (p: string) => (shell.permissions || []).includes(p);

/** The viewer's own time zone (dates and times are shown in it). */
export function zone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

export async function loadShell(): Promise<void> {
  // The page tells the server where the viewer is (their time zone).
  const tz = zone();
  if (tz && !document.cookie.includes(`zury_tz=${encodeURIComponent(tz)}`)) document.cookie = `zury_tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax`;
  // The frame's data. A server that is just starting answers nothing for a moment: asked again a few times.
  // The page's first answer usually brings it (lib/boot.ts); otherwise it is asked for.
  let data = takeShell<Shell>() as Shell;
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
  // The display's classes; those the page set itself (z-embed in a frame) stay.
  html.className = [data.uiClasses, html.classList.contains('z-embed') ? 'z-embed' : ''].filter(Boolean).join(' ');
}
