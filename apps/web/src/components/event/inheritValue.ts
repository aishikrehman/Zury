// A series' or edition's setting value in a few words: yes/no, a number, a date (wall time), or a list (marks, rounds, prizes,
// hashtags…) by its items' names. Used by the series' settings and the event's "From the series" card.
type T = (s: string, v?: Record<string, unknown>) => string;

const item = (x: unknown): string => {
  if (x && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    if (o.name) return String(o.name);
    if (o.prize) return o.place ? `${o.place}: ${o.prize}` : String(o.prize);
    return String(o.q || o.label || '');
  }
  return String(x);
};

export function inheritValueText(v: unknown, t: T): string {
  if (typeof v === 'boolean') return t(v ? 'Yes' : 'No');
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return v.replace('T', ' ');
  if (Array.isArray(v)) {
    if (!v.length) return '—';
    const s = v.map(item).filter(Boolean).join(', ');
    return s.length > 120 ? `${s.slice(0, 117)}…` : s;
  }
  if (typeof v === 'object') return t('{n} rules', { n: Object.keys(v as object).length });
  return String(v);
}
