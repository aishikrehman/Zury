// Site-wide features that administrators turn on or off, and the numbers some of them use. Read from memory, reloaded at most every minute.
import { prisma } from '@zury/db';

// key: [label, description, beta?, default]
export const SWITCHES: Record<string, [string, string, boolean, boolean]> = {
  chat: ['Event chat', 'Each event’s room for everyone, on the chat page.', true, true],
  juryChat: ['Reviewers’ room', 'A private chat room for each event’s reviewers and organizers.', true, true],
  levelChat: ['Series and edition chat', 'Rooms for series and editions, on the chat page, for people in their events.', true, true],
  liveChat: ['Live chat', 'On: new messages arrive by themselves, with a dot on the chat icon. Off: a refresh button brings new ones.', true, true],
  directMessages: ['Direct messages', 'Anyone can write to anyone.', true, true],
  inbox: ['Chat page', 'The chat page (/inbox) and its icon in the header.', true, true],
  toasts: ['Pop-up alerts', 'New notifications and messages pop up at the corner of the page.', true, true],
  massMessages: ['Mass messages', 'Organizers can send a message to many people, or make a MassMessage list on the wiki.', false, true],
  certificateTool: ['Certificate tool', 'Make certificate and wiki-medal designs for an event, edition or series, with a live preview (Tools menu).', true, true],
  copyCheck: ['Copy check', 'Checks an article for copying, on the web (Earwig) and in the wiki’s other articles: a button on the review page (runs only when tapped) and a page in the Tools menu.', true, true],
  countdown: ['Countdown clock', 'A clock in each event’s header that counts down, second by second, to its start or end.', false, false],
  reminders: ['Deadline reminders', 'Participants hear three days and one day before an event ends.', false, true],
};
// key: [label, description, default, min, max]
export const NUMBERS: Record<string, [string, string, number, number, number]> = {
  checkSeconds: ['How often pages check for news (seconds)', 'For pop-up alerts and the inbox count.', 45, 15, 600],
  oldEventDays: ['Chats of events that ended more than … days ago leave the lists', '', 90, 7, 3650],
  directDays: ['Direct messages are kept for … days', '', 90, 7, 3650],
};
export type Features = Record<string, boolean | number>;

let cache: Features | null = null;
let loadedAt = 0;

async function load(): Promise<Features> {
  const rows = await prisma.siteSetting.findMany({ where: { NOT: [{ key: { startsWith: 'eventDraft:' } }, { key: { startsWith: 'results:' } }] } }).catch(() => []);
  const raw = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const out: Features = {};
  for (const [k, def] of Object.entries(SWITCHES)) out[k] = raw[k] === undefined ? def[3] : raw[k] === 'on';
  for (const [k, def] of Object.entries(NUMBERS)) { const n = Number(raw[k]); out[k] = Number.isFinite(n) && n >= def[3] && n <= def[4] ? n : def[2]; }
  cache = out;
  loadedAt = Date.now();
  return out;
}

export async function all(): Promise<Features> {
  if (!cache || Date.now() - loadedAt > 60000) await load();
  return cache!;
}
