import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { useRoute } from 'vue-router';
import { api, onForget } from './api';
import type { RoundNowData } from '@/components/RoundNow.vue';
import type { ControlsModel } from '@/components/EventControls.vue';

type Href = { href: string };
export interface HeadTab { key: string; label: string; href: string; icon: string; team: boolean; divider: boolean }
export interface HeadModel {
  banner: string;
  proj: { color: string; label: string; logo: string };
  typeName: string;
  art?: { type?: string; wikis?: string[] };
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
  clock: string | null;
  checks: { key: string; icon: string; label: string; ok: boolean; href: string }[] | null;
  log?: boolean;
  more: ({ href: string; icon: string; label: string; assign?: { action: string; back: string; mode: string } } | null)[];
  tabs: HeadTab[];
  chat?: boolean;
  controls: ControlsModel | null;
}

export const eventHere = shallowRef<Record<string, any> | null>(null); // eslint-disable-line @typescript-eslint/no-explicit-any

export const headNow = shallowRef<{ id: number; head: HeadModel } | null>(null);

const lastHead = new Map<string, HeadModel>();
onForget(() => lastHead.clear());

export function useEventHead(event: () => Record<string, any>, active: () => string, then?: () => void): { head: Ref<HeadModel | null>; activeKey: Ref<string> } { // eslint-disable-line @typescript-eslint/no-explicit-any
  const route = useRoute();
  const head = ref<HeadModel | null>(null);
  watch(() => [event().contest.id, event().wikiScope?.code || '', active()] as const, async ([id, code, act]) => {
    const q = new URLSearchParams({ active: act, path: route.path });
    if (code) q.set('wiki', code);
    const key = `${id}|${code}`;
    if (!head.value && lastHead.has(key)) head.value = lastHead.get(key)!;
    const fresh = await api<HeadModel>(`/api/events/${id}/head?${q}`);
    lastHead.set(key, fresh);
    head.value = fresh;
    headNow.value = { id: Number(id), head: fresh };
    if (then) then();
  }, { immediate: true });
  const activeKey = computed(() => {
    const keys = (head.value?.tabs || []).map((x) => x.key);
    const a = active();
    return !keys.includes(a) && a === 'overview' && keys.includes('about') ? 'about' : a;
  });
  return { head, activeKey };
}
