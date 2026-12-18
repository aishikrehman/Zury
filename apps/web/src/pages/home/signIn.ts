import { needLogin } from '@/lib/login';

export async function transitionDone(): Promise<void> {
  const vt = (document as unknown as { activeViewTransition?: { finished: Promise<unknown> } | null }).activeViewTransition;
  if (vt) await vt.finished.catch(() => null);
  else await new Promise((go) => setTimeout(go, 250));
}

export async function leaveFor(url: string): Promise<void> {
  await transitionDone();
  location.replace(url);
}

export async function toLogin(): Promise<void> {
  needLogin();
}
