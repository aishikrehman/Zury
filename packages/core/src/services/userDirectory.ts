// People are one row each, matched by their permanent Wikimedia (CentralAuth) id. A username can change (a
// global rename): the row keeps its id, takes the new name, and keeps the old ones in formerNames.
import { prisma } from '@zury/db';
import * as wikimediaApi from './wikimediaApi';
import * as wikiApi from '../wiki/api';

// MediaWiki canonical form: underscores are spaces, first letter upper case.
export function normalizeUsername(raw: unknown): string {
  const name = String(raw || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
}

type Person = { id: number; username: string; wikimediaId: number; nameCheckedAt?: Date | null };

// How often a name is checked against the wikis, and how many single-account lookups one check may make.
const NAME_CHECK_EVERY = 24 * 60 * 60 * 1000;
const LOOKUPS_PER_CHECK = 60;
const FORMER_MAX = 2000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The stand-in name given to a row whose name another account now holds, until its own new name is known.
const STAND_IN = / \(renamed \d+\)$/;

export const formerNamesOf = (u: { formerNames?: string | null }): string[] =>
  String(u.formerNames || '').split('\n').map((s) => s.trim()).filter(Boolean);

// A username another account now holds: the row still holding it is someone renamed away. It gets a stand-in
// name at once, and its real new name (looked up by its id) if the lookup works.
export async function freeName(name: string, wikimediaId: number, depth = 0): Promise<void> {
  const holders = await prisma.user.findMany({ where: { username: name, NOT: { wikimediaId } }, select: { id: true, username: true, wikimediaId: true } });
  for (const h of holders) {
    const standIn = await prisma.user.update({ where: { id: h.id }, data: { username: `${name} (renamed ${h.wikimediaId})`.slice(0, 190), nameCheckedAt: null } });
    if (depth > 2) continue;
    const info = await wikimediaApi.fetchGlobalUserInfo(h.wikimediaId).catch(() => null);
    if (info && info.name && info.name !== name) await renameTo({ ...standIn, username: name }, info.name, depth + 1, standIn.username).catch(() => null);
  }
}

// The account (by its id) is now called newName: the row takes it, the old name joins formerNames, and the
// edits tracking stored under the old name stay this person's, under the new name.
// shownAs: the name the row has in the database now, when it differs from user.username (a stand-in).
export async function renameTo(user: Person, newName: string, depth = 0, shownAs?: string) {
  const current = await prisma.user.findUnique({ where: { id: user.id } });
  if (!current) return null;
  if (!newName || current.username === newName) return current;
  await freeName(newName, current.wikimediaId, depth);
  const old = user.username;
  const former = formerNamesOf(current).filter((n) => n !== newName && n !== old);
  if (old && !STAND_IN.test(old)) former.push(old);
  while (former.length && former.join('\n').length > FORMER_MAX) former.shift();
  const updated = await prisma.user.update({ where: { id: current.id }, data: { username: newName, formerNames: former.join('\n'), nameCheckedAt: new Date() } });
  // Unlinked edits under the old name are taken along only for a plain rename (not when the name was taken
  // from this row by someone else: then whose they were is not known).
  const oldNames = depth === 0 && !shownAs && old ? [old] : [];
  await prisma.contribution.updateMany({
    where: { OR: [{ userId: current.id }, { userId: null, username: { in: oldNames } }], NOT: { username: newName } },
    data: { username: newName, userId: current.id },
  });
  return updated;
}

// Someone who once had this name (newest change first); null if nobody did.
export async function findByFormerName(name: string) {
  const rows = await prisma.user.findMany({ where: { formerNames: { contains: name } }, orderBy: { updatedAt: 'desc' }, take: 20 });
  return rows.find((u) => formerNamesOf(u).includes(name)) || null;
}

// Finds a Zury user by Wikimedia username, creating a local record from
// CentralAuth if they haven't logged in yet (e.g. a juror being invited).
// The account is matched by its id: a renamed person keeps their row, which takes the new name.
export async function findOrImport(rawUsername: unknown) {
  const username = normalizeUsername(rawUsername);
  if (!username || username.length > 85) return null;

  const local = await prisma.user.findUnique({ where: { username } });
  if (local) return local.status === 'active' ? local : null;

  const info = await wikimediaApi.fetchGlobalUserInfoByName(username);
  if (!info) {
    // No account has this name any more: someone who had it (and was renamed since).
    const former = await findByFormerName(username);
    return former && former.status === 'active' ? former : null;
  }

  // Same account under an older username: refresh the name instead of duplicating.
  const known = await prisma.user.findUnique({ where: { wikimediaId: info.id } });
  if (known) return (await renameTo(known, info.name)) || known;
  await freeName(info.name, info.id);
  return prisma.user.upsert({
    where: { wikimediaId: info.id },
    update: { username: info.name },
    create: {
      wikimediaId: info.id,
      username: info.name,
      homeWiki: info.home,
      wikimediaRegisteredAt: info.registeredAt,
      globalEditCount: info.editCount,
      nameCheckedAt: new Date(),
    },
  });
}

// The central ids behind usernames, read on one wiki (50 names a request). A name with no account there is left out.
async function centralIds(wiki: string, names: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < names.length; i += 50) {
    const part = names.slice(i, i + 50);
    const data = await wikiApi.get(wiki, { action: 'query', list: 'users', ususers: part.join('|'), usprop: 'centralids' });
    const asked = new Map<string, string>(((data?.query?.normalized || []) as { from: string; to: string }[]).map((n) => [n.to, n.from]));
    for (const r of (data?.query?.users || []) as { name?: string; missing?: boolean; invalid?: boolean; centralids?: { CentralAuth?: number } }[]) {
      const id = Number(r.centralids?.CentralAuth);
      if (!r.name || r.missing || r.invalid || !Number.isInteger(id) || id <= 0) continue;
      out.set(r.name, id);
      if (asked.has(r.name)) out.set(asked.get(r.name)!, id);
    }
  }
  return out;
}

// Brings people's usernames up to date before their edits are read by name (the wikis list edits under the
// current name only). Each name is checked at most once a day: a batch read of the wiki first (the name still
// belongs to the same central id: nothing to do); a name that is gone or belongs to someone else is looked up
// by the person's id, and a rename is taken over. Returns the people with their current names.
export async function checkNames<T extends Person>(people: T[], wiki: string): Promise<T[]> {
  const now = Date.now();
  const due = people.filter((p) => p.wikimediaId > 0 && (!p.nameCheckedAt || now - new Date(p.nameCheckedAt).getTime() > NAME_CHECK_EVERY));
  if (!due.length) return people;
  const result = new Map<number, T>(people.map((p) => [p.id, p]));
  const fine: number[] = [];
  const unsure: T[] = [];
  for (let i = 0; i < due.length; i += 50) {
    const part = due.slice(i, i + 50);
    let ids: Map<string, number>;
    try { ids = await centralIds(wiki, part.map((p) => p.username)); } catch { continue; } // tried again next time
    for (const p of part) { if (ids.get(p.username) === p.wikimediaId) fine.push(p.id); else unsure.push(p); }
  }
  if (fine.length) await prisma.user.updateMany({ where: { id: { in: fine } }, data: { nameCheckedAt: new Date() } });
  for (const p of unsure.slice(0, LOOKUPS_PER_CHECK)) {
    const info = await wikimediaApi.fetchGlobalUserInfo(p.wikimediaId);
    if (info && info.name && info.name !== p.username) {
      const updated = await renameTo(p, info.name);
      if (updated) result.set(p.id, { ...p, username: updated.username, nameCheckedAt: updated.nameCheckedAt });
    } else if (info && info.name) {
      await prisma.user.updateMany({ where: { id: p.id }, data: { nameCheckedAt: new Date() } });
    }
    await wait(200);
  }
  return people.map((p) => result.get(p.id) || p);
}

// Zury's people behind usernames as a wiki lists them now (current names), name → user id. A name that is not
// a Zury username may still be a Zury person under an older name: such names are matched by central id (read
// on the wiki, 50 names a request) and the row takes the new name. Others are left out.
export async function resolveNames(wiki: string, names: string[], { maxAsk = 2000 }: { maxAsk?: number } = {}): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const wanted = [...new Set(names.filter(Boolean))];
  for (let i = 0; i < wanted.length; i += 500) {
    for (const u of await prisma.user.findMany({ where: { username: { in: wanted.slice(i, i + 500) } }, select: { id: true, username: true } })) out.set(u.username, u.id);
  }
  const rest = wanted.filter((n) => !out.has(n) && !/^\d{1,3}(\.\d{1,3}){3}$|:/.test(n)).slice(0, maxAsk);
  if (!rest.length) return out;
  let ids: Map<string, number>;
  try { ids = await centralIds(wiki, rest); } catch { return out; }
  const byCentral = new Map<number, string>();
  for (const [name, id] of ids) if (rest.includes(name)) byCentral.set(id, name);
  if (!byCentral.size) return out;
  const known = await prisma.user.findMany({ where: { wikimediaId: { in: [...byCentral.keys()] } } });
  for (const k of known) {
    const name = byCentral.get(k.wikimediaId)!;
    const updated = await renameTo(k, name).catch(() => null);
    if (updated) out.set(name, k.id);
  }
  return out;
}
