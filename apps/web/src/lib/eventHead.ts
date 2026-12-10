// An event's header, as the API works it out (/api/events/:id/head): used by the event header on top of
// every event page and by the review page's tab rail, so both show the same tabs.
import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { useRoute } from 'vue-router';
import { api, onForget } from './api';
import type { RoundNowData } from '@/components/RoundNow.vue';
import type { ControlsModel } from '@/components/EventControls.vue';

type Href = { href: string };
export interface HeadTab { key: string; label: string; href: string; icon: string; team: boolean; divider: boolean }
export interface HeadModel {
  banner: string;
  /** No banner: a colour and a drawn pattern chosen by the organizers. */
  art?: { pattern: string; color: string } | null;
  proj: { color: string; label: string; logo: string };
  typeName: string;
  logo: string;
  path: { series: (Href & { title: string }) | null; edition: (Href & { text: string }) | null; event: (Href & { title: string }) | null };
  title: string;
  scopeCode: string | null;
  srcMarks: { key: 'feather' | 'fountain'; on: boolean }[];
  status: { label: string; color: string };
  pill: { kind: 'starts' | 'left' | 'ended'; n: number } | null;
  private: boolean;
  roundNow: (RoundNowData & Href) | null;
  dates: { start: string; end: string | null; tz: string; cal: { google: string; outlook: string; ics: string } | null } | null;
  type: { icon: string; label: string };
  orgs: { name: string; href: string }[];
  wikis: { one: string } | { count: number } | null;
  picker: { code: string | null; allHref: string; items: { code: string; href: string; active: boolean; name: string | null; note: string | null }[] } | null;
  myPage: string | null;
  myDetails?: string | null;
  join: { kind: 'login' | 'page'; href: string } | { kind: 'wikis'; action: string; wikis: { wiki: string; name: string }[] } | { kind: 'form'; action: string } | null;
  sync: { name: string } | null;
  review: { href: string; sync: boolean } | null;
  submit: { kind: 'sync' | 'import' | 'submit' | 'feather' | 'fountain'; href: string } | null;
  upload: { href: string; auto: boolean } | null;
  manage: boolean;
  // Before the start, for organizers: what is set (ok) and what is missing.
  // On the overview: organizers and reviewers, each with their roles.
  clock: string | null;
  checks: { key: string; icon: string; label: string; ok: boolean; href: string }[] | null;
  more: ({ href: string; icon: string; label: string; assign?: { action: string; back: string; mode: string } } | null)[];
  tabs: HeadTab[];
  /** The event's chat is open to this person: the floating chat button shows. */
  chat?: boolean;
  controls: ControlsModel | null;
}

/** The event whose page is on screen (EventPage.vue), or null: the floating chat opens its room. */
export const eventHere = shallowRef<Record<string, any> | null>(null); // eslint-disable-line @typescript-eslint/no-explicit-any

/** The header last loaded, by event: what the floating chat button (and others) read without asking again. */
export const headNow = shallowRef<{ id: number; head: HeadModel } | null>(null);

// Each event's last header (by event and wiki), to draw the next page's header without waiting.
const lastHead = new Map<string, HeadModel>();
onForget(() => lastHead.clear());

// Loads the header for the event and page, again when either changes; `then` runs after each load.
export function useEventHead(event: () => Record<string, any>, active: () => string, then?: () => void): { head: Ref<HeadModel | null>; activeKey: Ref<string> } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const route = useRoute();
  const head = ref<HeadModel | null>(null);
  watch(() => [event().contest.id, event().wikiScope?.code || '', active()] as const, async ([id, code, act]) => {
    const q = new URLSearchParams({ active: act, path: route.path });
    if (code) q.set('wiki', code);
    // The same event's header from the last page, drawn at once; the fresh one replaces it when it comes.
    const key = `${id}|${code}`;
    if (!head.value && lastHead.has(key)) head.value = lastHead.get(key)!;
    const fresh = await api<HeadModel>(`/api/events/${id}/head?${q}`);
    lastHead.set(key, fresh);
    head.value = fresh;
    headNow.value = { id: Number(id), head: fresh };
    if (then) then();
  }, { immediate: true });
  // The tab that is lit: the page's own, or About on an event whose front page is its About (no Overview tab).
  const activeKey = computed(() => {
    const keys = (head.value?.tabs || []).map((x) => x.key);
    const a = active();
    return !keys.includes(a) && a === 'overview' && keys.includes('about') ? 'about' : a;
  });
  return { head, activeKey };
}
