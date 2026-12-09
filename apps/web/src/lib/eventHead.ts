// An event's header, as the API works it out (/api/events/:id/head): used by the event header on top of
// every event page and by the review page's tab rail, so both show the same tabs.
import { computed, ref, watch, type Ref } from 'vue';
import { useRoute } from 'vue-router';
import { api } from './api';
import type { RoundNowData } from '@/components/RoundNow.vue';
import type { ControlsModel } from '@/components/EventControls.vue';

type Href = { href: string };
export interface HeadTab { key: string; label: string; href: string; icon: string; team: boolean; divider: boolean }
export interface HeadModel {
  banner: string;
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
  join: { kind: 'login' | 'page'; href: string } | { kind: 'wikis'; action: string; wikis: { wiki: string; name: string }[] } | { kind: 'form'; action: string } | null;
  sync: { name: string } | null;
  review: { href: string; sync: boolean } | null;
  submit: { kind: 'sync' | 'import' | 'submit' | 'feather' | 'fountain'; href: string } | null;
  upload: { href: string; auto: boolean } | null;
  manage: boolean;
  // Before the start, for organizers: what is set (ok) and what is missing.
  // On the overview: organizers and reviewers, each with their roles.
  clock: string | null;
  people: { list: { username: string; roles: string[]; site: string }[]; more: number; href: string } | null;
  checks: { key: string; icon: string; label: string; ok: boolean; href: string }[] | null;
  more: ({ href: string; icon: string; label: string; assign?: { action: string; back: string; mode: string } } | null)[];
  tabs: HeadTab[];
  controls: ControlsModel | null;
}

// Loads the header for the event and page, again when either changes; `then` runs after each load.
export function useEventHead(event: () => Record<string, any>, active: () => string, then?: () => void): { head: Ref<HeadModel | null>; activeKey: Ref<string> } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const route = useRoute();
  const head = ref<HeadModel | null>(null);
  watch(() => [event().contest.id, event().wikiScope?.code || '', active()] as const, async ([id, code, act]) => {
    const q = new URLSearchParams({ active: act, path: route.path });
    if (code) q.set('wiki', code);
    head.value = await api<HeadModel>(`/api/events/${id}/head?${q}`);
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
