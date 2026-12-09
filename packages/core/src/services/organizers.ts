// Organizers: the groups that run events (affiliates, chapters, user groups, teams). An event names
// them in organizingCommunity, one per line; each name has a page at /organizers/<slug>, with a
// profile (logo, kind, links, about) kept in Organizer once someone fills it in.
import { prisma } from '@zury/db';
import type { Loose } from '../types';

export interface OrgEntry { role: string; name: string }

const KINDS = ['chapter', 'usergroup', 'affiliate', 'team', 'other'];
const PUBLIC = { deletedAt: null, visibility: 'public', approval: 'approved', status: { not: 'draft' } };

// Roles a group can have in an event; a line "sponsor|Name" (no role: organizer).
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
// From a form's pickers (org_organizer, org_partner…): the lines to keep; undefined when the form has none.
const textFromForm = (body: Loose): string | undefined => {
  if (!ROLES.some((r) => `org_${r}` in body)) return undefined;
  const listOf = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
  return textOf(Object.fromEntries(ROLES.map((r) => [r, listOf(body[`org_${r}`])]))).slice(0, 4000);
};
// An event's groups with those of its edition and series (theirs too): [{ role, name, from: '' | 'edition' | 'series' }].
const withLevels = (own: unknown, edition: unknown, series: unknown) => {
  const seen = new Set<string>(); const out: (OrgEntry & { from: string })[] = [];
  for (const [text, from] of [[own, ''], [edition, 'edition'], [series, 'series']]) for (const e of entriesOf(text)) { const k = e.role + slugOf(e.name); if (seen.has(k)) continue; seen.add(k); out.push({ ...e, from: from as string }); }
  return out;
};
// The page address of a name: letters (any script) and digits, joined by dashes, lower case.
const slugOf = (name: unknown): string => String(name).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120);

// A short address from an English name: its words' initials ("Bangla Wikimedians" → "bw"); one word stays whole.
const shortOf = (name: unknown): string => {
  const words = String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const init = words.map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
  return (words.length > 1 && init.length > 1 ? init : words.join('-')).slice(0, 40);
};

// Every group name used by an event, a series or an edition (as slugs).
async function usedNames() {
  const where = { organizingCommunity: { not: '' } }; const select = { organizingCommunity: true };
  const lists = await Promise.all([prisma.contest.findMany({ where, select }), prisma.eventSeries.findMany({ where, select }), prisma.edition.findMany({ where, select })]);
  return new Set(lists.flat().flatMap((r) => namesOf(r.organizingCommunity).map(slugOf)));
}
// A new profile's address, fixed from then on: the English name's initials, a digit added when taken. It is not
// another profile's address or name, nor a name another group goes by (the group's own names are fine).
async function newAddress(name: string, found: Loose, others: Loose[], ownNames: string[]): Promise<string> {
  const mine = new Set([found.slug, slugOf(found.name || ''), ...ownNames].filter(Boolean));
  const used = await usedNames();
  const taken = (s: string) => others.some((x) => slugsOf(x).includes(s)) || (used.has(s) && !mine.has(s));
  const base = shortOf(name) || found.slug;
  let slug = base;
  for (let i = 2; taken(slug); i += 1) slug = `${base}${i}`;
  return slug;
}

// Every name an organizer goes by: English, local and former ones (as page addresses).
const slugsOf = (p: Loose): string[] => [...new Set([p.slug, slugOf(p.name || ''), slugOf(p.localName || ''), ...String(p.aliases || '').split('\n').map((x) => slugOf(x.trim()))].filter(Boolean))];

// The names a group goes by in events, series and editions: its names, former names and its short address (an
// event writing "BW" means the group at /organizers/bw; a new address never takes another group's name).
const groupNames = (p: Loose): string[] => {
  const own = [p.slug, p.name, p.localName, ...String(p.aliases || '').split('\n')].map((n) => slugOf(String(n || '').trim())).filter(Boolean);
  return [...new Set(own)];
};
// The groups someone is an administrator of, as the names they go by. An administrator runs whatever names the
// group as its organizer: the series, its editions and events, an edition and its events, an event.
// Kept a minute per person (asked on every event page); any team or name change clears it.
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
// Does any of these "role|Name" texts name one of these groups as its organizer?
const organizedBy = (names: Set<string>, ...texts: unknown[]): boolean => names.size > 0 && texts.some((t) => entriesOf(t).some((e) => e.role === 'organizer' && names.has(slugOf(e.name))));

export { KINDS, PUBLIC, ROLES, entriesOf, textOf, namesOf, textFromForm, withLevels, slugOf, shortOf, usedNames, newAddress, slugsOf, groupNames, forgetAdmins, adminNames, organizedBy };
