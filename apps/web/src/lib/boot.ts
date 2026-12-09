// What the server put in the page for its first draw (the frame's data and, at an event's address, the
// event): each is used once, so nothing is asked twice. Later pages and refreshes ask the API as usual.
import { boot as B } from '@zury/shared';

function read(): Partial<B.Boot> {
  try { return JSON.parse(document.getElementById(B.BOOT_ID)?.textContent || '{}') || {}; } catch { return {}; }
}
const given = read();

/** The frame's data, if the page came with it. */
export function takeShell<T>(): T | null {
  const s = given.shell as T | undefined;
  delete given.shell;
  return s || null;
}

/** The event at this address, if the page came with the answer: the event, null (no event there) or undefined (ask). */
export function takeEvent(path: string): Record<string, unknown> | null | undefined {
  const e = given.event;
  given.event = null;
  return e && e.path === path ? e.data : undefined;
}
