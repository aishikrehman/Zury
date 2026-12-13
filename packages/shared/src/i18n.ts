
export interface Language { code: string; name: string; native: string; locale: string; dir: 'ltr' | 'rtl' }
export const LANGUAGES: Record<string, Language> = {
  en: { code: 'en', name: 'English', native: 'English', locale: 'en-GB', dir: 'ltr' },
  bn: { code: 'bn', name: 'Bangla', native: 'বাংলা', locale: 'bn-BD', dir: 'ltr' },
  hi: { code: 'hi', name: 'Hindi', native: 'हिन्दी', locale: 'hi-IN', dir: 'ltr' },
  ar: { code: 'ar', name: 'Arabic', native: 'العربية', locale: 'ar', dir: 'rtl' },
  es: { code: 'es', name: 'Spanish', native: 'Español', locale: 'es', dir: 'ltr' },
  zh: { code: 'zh', name: 'Chinese', native: '中文', locale: 'zh-CN', dir: 'ltr' },
};
export const DEFAULT_LANGUAGE = 'en';
export type Dictionary = Record<string, string>;
export type Values = Record<string, unknown>;

const PATTERN_KEYS = [
  'Article has {a} words; at least {b} needed.',
  'Article is {a} bytes; at least {b} needed.',
  'Entries must come from {a}.',
  'Has {a} statements; at least {b} needed.',
  'Limit of {a} entries per participant reached.',
  'Missing required properties: {a}.',
  'Missing the category “{a}”.',
  'Pages in namespace {a} are not eligible (allowed: {b}).',
  'Resolution {a} MP is below the {b} MP minimum.',
  'The licence {a} is not accepted.',
  'The page is {a}; at least {b} is needed.',
  '{a} entities are not accepted.',
  '{a} files are not accepted (accepted: {b}).',
  '{a} is not part of this event.',
  'Could not check this entry: {a}',
  '{a} is blocked from this event.',
  'No Wikimedia user named “{a}” was found.',
  '{a} is not a participant in this event. Add them first.',
  'Missing the required category “{a}”.',
  'Missing the batch category “{a}”.',
  '{a} words were added during the event; at least {b} needed.',
  '{a} bytes were added during the event; at least {b} needed.',
  'The participant added {a}% of the new text; at least {b}% needed.',
  'Has {a} references; at least {b} needed.',
  '“{a}” is a redirect to “{b}”; redirects are not accepted.',
  'The page was created by {a}; only its creator can submit it.',
];
const escapeRe = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const PATTERNS: [RegExp, string][] = PATTERN_KEYS.map((key) => [new RegExp('^' + key.split(/\{[a-d]\}/).map(escapeRe).join('(.+?)') + '$'), key]);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

const lowers = new WeakMap<object, Map<string, string>>();
function lowerOf(dict: Record<string, string>): Map<string, string> {
  let m = lowers.get(dict);
  if (!m) { m = new Map(); for (const k of Object.keys(dict)) { const l = k.toLowerCase(); if (!m.has(l)) m.set(l, dict[k]); } lowers.set(dict, m); }
  return m;
}

export function translator(code: string, dict: Dictionary) {
  const lang = LANGUAGES[code] || LANGUAGES[DEFAULT_LANGUAGE];
  const number = new Intl.NumberFormat(lang.locale);
  return (text: unknown, values?: Values | null): string => {
    if (text == null) return '';
    const source = String(text);
    let out = has(dict, source) ? dict[source] : null;
    if (out == null) { const lc = lowerOf(dict).get(source.toLowerCase()); if (lc != null) out = lc; }
    if (out == null) {
      out = source;
      for (const [re, key] of PATTERNS) {
        const m = source.match(re);
        if (m && has(dict, key)) {
          const vals = m.slice(1);
          out = dict[key].replace(/\{([a-d])\}/g, (_x, k: string) => { const v = vals['abcd'.indexOf(k)] ?? ''; return /^\d+$/.test(v) ? number.format(Number(v)) : v; });
          break;
        }
      }
    }
    if (values) {
      out = out.replace(/\{(\w+)\}/g, (m, key: string) => {
        if (!(key in values)) return m;
        const v = values[key];
        return typeof v === 'number' ? number.format(v) : String(v);
      });
    }
    return out;
  };
}

export function fromAcceptLanguage(header: unknown): string | null {
  for (const part of String(header || '').split(',')) {
    const code = part.trim().split(';')[0].toLowerCase().split('-')[0];
    if (LANGUAGES[code]) return code;
  }
  return null;
}

export function helpers(code: string, dict: Dictionary, own: string | null = null) {
  const lang = LANGUAGES[code] || LANGUAGES[DEFAULT_LANGUAGE];
  const t = translator(lang.code, dict);
  const numbers = new Intl.NumberFormat(lang.locale);
  // A day on its own (no time) is shown as that day in the zone it was given, such as an event's own time zone, so an
  // event ending 31 March 23:59 does not show 1 April to someone east of it. Times are shown in the viewer's own zone.
  const dateFormat = (options: Intl.DateTimeFormatOptions, dayOnly = false) => (date: unknown, timeZone?: string | null): string => {
    if (!date) return '';
    try {
      timeZone = (dayOnly && timeZone) || own || timeZone || 'UTC';
      return new Intl.DateTimeFormat(lang.locale, { ...options, timeZone }).format(new Date(date as string));
    } catch {
      return new Date(date as string).toISOString().slice(0, 16).replace('T', ' ');
    }
  };
  return {
    lang,
    t,
    tn: (one: string, other: string, n: number, values: Values = {}) => t(n === 1 ? one : other, { n, ...values }),
    formatDate: dateFormat({ dateStyle: 'medium' }, true),
    formatDateTime: dateFormat({ dateStyle: 'medium', timeStyle: 'short' }),
    formatDay: dateFormat({ day: 'numeric', month: 'short' }, true),
    formatNumber: (n: unknown) => numbers.format(Number(n) || 0),
    digits: (s: unknown) => { const zero = numbers.format(0).charCodeAt(0) - 48; const str = String(s == null ? '' : s); return zero ? str.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + zero)) : str; },
  };
}
export type Helpers = ReturnType<typeof helpers>;
