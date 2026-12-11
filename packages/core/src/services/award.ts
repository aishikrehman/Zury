import type { Loose } from '../types';

export interface Award { name: string; cats: string[] }

const clean = (c: unknown): string => String(c || '').replace(/^(Category|বিষয়শ্রেণী):/i, '').replace(/_/g, ' ').trim().toLowerCase();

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

export function auto(meta: Loose | null | undefined, awards: Award[]): string {
  const mine = new Set((meta && meta.categories || []).map(clean));
  const hit = awards.find((a) => a.cats.some((c) => mine.has(c)));
  return hit ? hit.name : '';
}

export const pick = (name: unknown, awards: Award[]): string => (awards.some((a) => a.name === name) ? (name as string) : '');

