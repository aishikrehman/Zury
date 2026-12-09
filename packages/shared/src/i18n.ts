// Interface languages.
// Text is written in English; each other language has a dictionary from that English text to its own
// (packages/shared/i18n/<code>.json). Anything missing shows in English. The dictionary is
// passed in, so the same code runs in the API (read from disk) and the browser (loaded with the page).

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

// English messages with figures, and the dictionary key that translates each.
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
];
const escapeRe = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const PATTERNS: [RegExp, string][] = PATTERN_KEYS.map((key) => [new RegExp('^' + key.split(/\{[a-d]\}/).map(escapeRe).join('(.+?)') + '$'), key]);
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** t('Step {n} of {total}', { n: 2, total: 5 }) → "ধাপ ২ / ৫" in Bangla; numbers in the values in the language's digits. */
export function translator(code: string, dict: Dictionary) {
  const lang = LANGUAGES[code] || LANGUAGES[DEFAULT_LANGUAGE];
  const number = new Intl.NumberFormat(lang.locale);
  return (text: unknown, values?: Values | null): string => {
    if (text == null) return '';
    const source = String(text);
    let out = has(dict, source) ? dict[source] : null;
    // Messages built with figures in them ("Article has 223 words; …"): matched to a pattern with {a}, {b}.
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

/** The first supported language in an Accept-Language header. */
export function fromAcceptLanguage(header: unknown): string | null {
  for (const part of String(header || '').split(',')) {
    const code = part.trim().split(';')[0].toLowerCase().split('-')[0];
    if (LANGUAGES[code]) return code;
  }
  return null;
}

/** Everything a page writes text and figures with. own: the viewer's time zone, when known. */
export function helpers(code: string, dict: Dictionary, own: string | null = null) {
  const lang = LANGUAGES[code] || LANGUAGES[DEFAULT_LANGUAGE];
  const t = translator(lang.code, dict);
  const numbers = new Intl.NumberFormat(lang.locale);
  // Times in the viewer's own zone once known; dates alone keep the zone passed (the event's).
  const dateFormat = (options: Intl.DateTimeFormatOptions) => (date: unknown, timeZone = 'UTC'): string => {
    if (!date) return '';
    try {
      if (own && options.timeStyle) timeZone = own;
      return new Intl.DateTimeFormat(lang.locale, { ...options, timeZone }).format(new Date(date as string));
    } catch {
      return new Date(date as string).toISOString().slice(0, 16).replace('T', ' ');
    }
  };
  return {
    lang,
    t,
    // tn('{n} event', '{n} events', 3): English needs both; Bangla uses one form for both.
    tn: (one: string, other: string, n: number, values: Values = {}) => t(n === 1 ? one : other, { n, ...values }),
    formatDate: dateFormat({ dateStyle: 'medium' }),
    formatDateTime: dateFormat({ dateStyle: 'medium', timeStyle: 'short' }),
    formatDay: dateFormat({ day: 'numeric', month: 'short' }),
    formatNumber: (n: unknown) => numbers.format(Number(n) || 0),
    // Digits inside names (an edition called 2026) in the page's digits.
    digits: (s: unknown) => { const zero = numbers.format(0).charCodeAt(0) - 48; const str = String(s == null ? '' : s); return zero ? str.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + zero)) : str; },
  };
}
export type Helpers = ReturnType<typeof helpers>;
