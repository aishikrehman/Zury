export const escapeHtml = (v: unknown): string => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const th = (t: (s: string) => string, sentence: string, pieces: Record<string, string> = {}): string =>
  escapeHtml(t(sentence)).replace(/\{(\w+)\}/g, (m, key: string) => (key in pieces ? String(pieces[key]) : m));
