import { prisma } from '@zury/db';
import * as wikimediaApi from './wikimediaApi';
import * as wikiApi from '../wiki/api';

export function normalizeUsername(raw: unknown): string {
  const name = String(raw || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
}

type Person = { id: number; username: string; wikimediaId: number; nameCheckedAt?: Date | null };

const NAME_CHECK_EVERY = 24 * 60 * 60 * 1000;
const LOOKUPS_PER_CHECK = 60;
const FORMER_MAX = 2000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STAND_IN = / \(renamed \d+\)$/;

export const formerNamesOf = (u: { formerNames?: string | null }): string[] =>
  String(u.formerNames || '').split('\n').map((s) => s.trim()).filter(Boolean);

export async function freeName(name: string, wikimediaId: number, depth = 0): Promise<void> {
  const holders = await prisma.user.findMany({ where: { username: name, NOT: { wikimediaId } }, select: { id: true, username: true, wikimediaId: true } });
  for (const h of holders) {
    const standIn = await prisma.user.update({ where: { id: h.id }, data: { username: `${name} (renamed ${h.wikimediaId})`.slice(0, 190), nameCheckedAt: null } });
    if (depth > 2) continue;
    const info = await wikimediaApi.fetchGlobalUserInfo(h.wikimediaId).catch(() => null);
    if (info && info.name && info.name !== name) await renameTo({ ...standIn, username: name }, info.name, depth + 1, standIn.username).catch(() => null);
  }
}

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
  const oldNames = depth === 0 && !shownAs && old ? [old] : [];
  await prisma.contribution.updateMany({
    where: { OR: [{ userId: current.id }, { userId: null, username: { in: oldNames } }], NOT: { username: newName } },
    data: { username: newName, userId: current.id },
  });
  return updated;
}

export async function findByFormerName(name: string) {
  const rows = await prisma.user.findMany({ where: { formerNames: { contains: name } }, orderBy: { updatedAt: 'desc' }, take: 20 });
  return rows.find((u) => formerNamesOf(u).includes(name)) || null;
}

export async function findOrImport(rawUsername: unknown) {
  const username = normalizeUsername(rawUsername);
  if (!username || username.length > 85) return null;

  const local = await prisma.user.findUnique({ where: { username } });
  if (local) return local.status === 'active' ? local : null;

  const info = await wikimediaApi.fetchGlobalUserInfoByName(username);
  if (!info) {
    const former = await findByFormerName(username);
    return former && former.status === 'active' ? former : null;
  }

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
    try { ids = await centralIds(wiki, part.map((p) => p.username)); } catch { continue; }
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
