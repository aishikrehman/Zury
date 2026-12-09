// The home area's pages that need a sign-in: to the login, coming back to this very address afterwards
//.
import { api } from '@/lib/api';

/** Waits for the page's arriving view transition (zury.css: navigation auto) to end: leaving while it runs
 *  aborts it with an error in the console. */
export async function transitionDone(): Promise<void> {
  const vt = (document as unknown as { activeViewTransition?: { finished: Promise<unknown> } | null }).activeViewTransition;
  if (vt) await vt.finished.catch(() => null);
  else await new Promise((go) => setTimeout(go, 250));
}

/** Leaves for another address without a step in history, once the arriving transition is over. */
export async function leaveFor(url: string): Promise<void> {
  await transitionDone();
  location.replace(url);
}

export async function toLogin(): Promise<void> {
  const here = location.pathname + location.search + location.hash;
  await api(`/api/home/return-to?to=${encodeURIComponent(here)}`).catch(() => null);
  await leaveFor('/login');
}
