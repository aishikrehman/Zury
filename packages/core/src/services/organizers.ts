import { prisma } from '@zury/db';
import type { Loose } from '../types';

export interface OrgEntry { role: string; name: string }

const KINDS = ['chapter', 'usergroup', 'affiliate', 'team', 'other'];
const PUBLIC = { deletedAt: null, visibility: 'public', approval: 'approved', status: { not: 'draft' } };

const ROLES = ['organizer', 'partner', 'sponsor', 'supporter'];
const entriesOf = (text: unknown): OrgEntry[] => {
  const seen = new Set<string>(); const out: OrgEntry[] = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(organizer|partner|sponsor|supporter)\|(.+)$/);
    const role = m ? m[1] : 'organizer'; const name = (m ? m[2] : line).trim();
    if (!name || seen.has(role + name)) continue;
    seen.add(role + name); out.push({ role, name });
  }
  return out;
};
const textOf = (byRole: Record<string, unknown[] | undefined>): string => ROLES.flatMap((r) => (byRole[r] || []).map((n) => String(n).trim().slice(0, 200)).filter(Boolean).map((n) => (r === 'organizer' ? n : `${r}|${n}`))).join('\n');
const namesOf = (text: unknown): string[] => [...new Set(entriesOf(text).map((e) => e.name))];
const textFromForm = (body: Loose): string | undefined => {
  if (!ROLES.some((r) => `org_${r}` in body)) return undefined;
  const listOf = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
  return textOf(Object.fromEntries(ROLES.map((r) => [r, listOf(body[`org_${r}`])]))).slice(0, 4000);
};
const withLevels = (own: unknown, edition: unknown, series: unknown) => {
  const seen = new Set<string>(); const out: (OrgEntry & { from: string })[] = [];
  for (const [text, from] of [[own, ''], [edition, 'edition'], [series, 'series']]) for (const e of entriesOf(text)) { const k = e.role + slugOf(e.name); if (seen.has(k)) continue; seen.add(k); out.push({ ...e, from: from as string }); }
  return out;
};
const slugOf = (name: unknown): string => String(name).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120);

const shortOf = (name: unknown): string => {
  const words = String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const init = words.map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
  return (words.length > 1 && init.length > 1 ? init : words.join('-')).slice(0, 40);
};

async function usedNames() {
  const where = { organizingCommunity: { not: '' } }; const select = { organizingCommunity: true };
  const lists = await Promise.all([prisma.contest.findMany({ where, select }), prisma.eventSeries.findMany({ where, select }), prisma.edition.findMany({ where, select })]);
  return new Set(lists.flat().flatMap((r) => namesOf(r.organizingCommunity).map(slugOf)));
}
async function newAddress(name: string, found: Loose, others: Loose[], ownNames: string[]): Promise<string> {
  const mine = new Set([found.slug, slugOf(found.name || ''), ...ownNames].filter(Boolean));
  const used = await usedNames();
  const taken = (s: string) => others.some((x) => slugsOf(x).includes(s)) || (used.has(s) && !mine.has(s));
  const base = shortOf(name) || found.slug;
  let slug = base;
  for (let i = 2; taken(slug); i += 1) slug = `${base}${i}`;
  return slug;
}

const slugsOf = (p: Loose): string[] => [...new Set([p.slug, slugOf(p.name || ''), slugOf(p.localName || ''), ...String(p.aliases || '').split('\n').map((x) => slugOf(x.trim()))].filter(Boolean))];

const groupNames = (p: Loose): string[] => {
  const own = [p.slug, p.name, p.localName, ...String(p.aliases || '').split('\n')].map((n) => slugOf(String(n || '').trim())).filter(Boolean);
  return [...new Set(own)];
};
const adminCache = new Map<number, { at: number; names: Set<string> }>();
const forgetAdmins = () => adminCache.clear();
async function adminNames(userId: number | null | undefined): Promise<Set<string>> {
  if (!userId) return new Set<string>();
  const hit = adminCache.get(userId);
  if (hit && Date.now() - hit.at < 60000) return hit.names;
  const rows = await prisma.organizerMember.findMany({ where: { userId, role: 'admin' }, include: { organizer: true } });
  const names = new Set(rows.flatMap((r) => groupNames(r.organizer)));
  if (adminCache.size > 5000) adminCache.clear();
  adminCache.set(userId, { at: Date.now(), names });
  return names;
}
const organizedBy = (names: Set<string>, ...texts: unknown[]): boolean => names.size > 0 && texts.some((t) => entriesOf(t).some((e) => e.role === 'organizer' && names.has(slugOf(e.name))));

export { KINDS, PUBLIC, ROLES, entriesOf, textOf, namesOf, textFromForm, withLevels, slugOf, shortOf, usedNames, newAddress, slugsOf, groupNames, forgetAdmins, adminNames, organizedBy };
