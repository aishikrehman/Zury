type Saved = { at: number; v: [string, string][] };

const KEEP_MS = 14 * 864e5;
const keyOf = (k: string) => `z-draft:${k}`;

function pairs(form: HTMLFormElement): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of new FormData(form)) if (typeof v === 'string' && k !== '_csrf') out.push([k, v]);
  return out;
}
const same = (a: [string, string][], b: [string, string][]) => JSON.stringify(a) === JSON.stringify(b);

export function readDraft(key: string): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(keyOf(key)) || 'null') as Saved | null;
    if (!s || !Array.isArray(s.v) || Date.now() - s.at > KEEP_MS) { localStorage.removeItem(keyOf(key)); return null; }
    return s;
  } catch { return null; }
}
export function dropDraft(key: string): void { try { localStorage.removeItem(keyOf(key)); } catch { /* storage off */ } }

export function fill(form: HTMLFormElement, v: [string, string][]): void {
  const by = new Map<string, string[]>();
  for (const [k, x] of v) by.set(k, [...(by.get(k) || []), x]);
  const names = new Set([...form.elements].map((e) => (e as HTMLInputElement).name).filter(Boolean));
  for (const name of names) {
    if (name === '_csrf') continue;
    const vals = by.get(name) || [];
    const els = [...form.elements].filter((e) => (e as HTMLInputElement).name === name) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
    let i = 0;
    for (const el of els) {
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) el.checked = vals.includes(el.value);
      else if (el instanceof HTMLSelectElement && el.multiple) for (const o of el.options) o.selected = vals.includes(o.value);
      else if (el instanceof HTMLInputElement && ['file', 'submit', 'button', 'hidden'].includes(el.type)) continue;
      else { el.value = vals[i] ?? el.value; i += 1; }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
}

export function watchDraft(form: HTMLFormElement, key: string, onDirty: (d: boolean) => void): () => void {
  const start = pairs(form);
  let t = 0;
  const save = () => {
    const now = pairs(form);
    const dirty = !same(now, start);
    onDirty(dirty);
    try { if (dirty) localStorage.setItem(keyOf(key), JSON.stringify({ at: Date.now(), v: now })); else localStorage.removeItem(keyOf(key)); } catch { /* storage full or off */ }
  };
  const later = () => { window.clearTimeout(t); t = window.setTimeout(save, 400); };
  form.addEventListener('input', later);
  form.addEventListener('change', later);
  const warn = (e: BeforeUnloadEvent) => { if (!same(pairs(form), start)) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', warn);
  return () => { window.clearTimeout(t); form.removeEventListener('input', later); form.removeEventListener('change', later); window.removeEventListener('beforeunload', warn); };
}
