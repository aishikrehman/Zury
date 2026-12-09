// Photo events: award categories. Each entry competes in one (or none). The participant picks it
// when submitting; if not, the photo's Commons categories place it; a reviewer may change it.
// Settings: typeConfig.awardCategories, one per line: "Name" or "Name | Commons cat, Commons cat".
import type { Loose } from '../types';

export interface Award { name: string; cats: string[] }

const clean = (c: unknown): string => String(c || '').replace(/^(Category|বিষয়শ্রেণী):/i, '').replace(/_/g, ' ').trim().toLowerCase();

// [{ name, cats: [lower-case Commons category names] }]
export function list(typeConfig: Loose | null | undefined): Award[] {
  const raw = Array.isArray(typeConfig && typeConfig.awardCategories) ? typeConfig!.awardCategories : [];
  const out: Award[] = [];
  for (const line of raw) {
    const [name, cats = ''] = String(line).split('|');
    const n = name.trim().slice(0, 80);
    if (n && !out.some((x) => x.name === n)) out.push({ name: n, cats: cats.split(',').map(clean).filter(Boolean) });
  }
  return out;
}

// The category an entry's Commons categories place it in ('' if none matches).
export function auto(meta: Loose | null | undefined, awards: Award[]): string {
  const mine = new Set((meta && meta.categories || []).map(clean));
  const hit = awards.find((a) => a.cats.some((c) => mine.has(c)));
  return hit ? hit.name : '';
}

// What to store: a known name, or ''.
export const pick = (name: unknown, awards: Award[]): string => (awards.some((a) => a.name === name) ? (name as string) : '');

