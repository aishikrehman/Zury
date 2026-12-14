import { boot as B } from '@zury/shared';

function read(): Partial<B.Boot> {
  try { return JSON.parse(document.getElementById(B.BOOT_ID)?.textContent || '{}') || {}; } catch { return {}; }
}
const given = read();

export function takeShell<T>(): T | null {
  const s = given.shell as T | undefined;
  delete given.shell;
  return s || null;
}

export function takeEvent(path: string): Record<string, unknown> | null | undefined {
  const e = given.event;
  given.event = null;
  return e && e.path === path ? e.data : undefined;
}

const pre = new Map<string, unknown>(Object.entries(given.pre || {}));
delete given.pre;
export function takePre(url: string): unknown {
  if (!pre.has(url)) return undefined;
  const v = pre.get(url);
  pre.delete(url);
  return v;
}
