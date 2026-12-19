<script setup lang="ts">
import { sized } from '@/lib/thumb';
import { stRing } from '@/lib/stRing';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { text, zone } from '@/lib/shell';
import { EVENT_ROLE_LABELS } from '@/lib/entries';
import EvSrcBadge from './EvSrcBadge.vue';

const props = defineProps<{
  c: Record<string, any>; roles?: string[]; sub?: string; stats?: { e: number; a: number } | null; communityCount?: number;
  langs?: string[]; localLink?: { href: string; name: string } | null; entryCounts?: Record<string, { entries: number; accepted: number }>;
  wikiName: (db: string) => string;
}>();

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const STATUSES: Record<string, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'secondary' }, published: { label: 'Published', badge: 'info' }, upcoming: { label: 'Upcoming', badge: 'info' },
  active: { label: 'Active', badge: 'success' }, submission_closed: { label: 'Submission closed', badge: 'warning' }, under_review: { label: 'Under review', badge: 'warning' },
  completed: { label: 'Completed', badge: 'dark' }, archived: { label: 'Archived', badge: 'light' }, paused: { label: 'Paused', badge: 'secondary' }, cancelled: { label: 'Cancelled', badge: 'danger' },
};
const TYPES: Record<string, string> = {
  photo: 'Photo contest', writing: 'Writing contest', data: 'Data/Lexeme event', audio: 'Audio edit-a-thon', editathon: 'Edit-a-thon', workshop: 'Workshop',
  training: 'Training', photowalk: 'Photowalk', proofread: 'Proofread-a-thon', glam: 'GLAM partnership', digitization: 'Scanning and digitization',
};
const edShort = (ed: { title?: string | null; slug: string }, ser: { title?: string | null }) => { const t = String(ed.title || ''); const s = String(ser.title || ''); const rest = s && t.toLowerCase().startsWith(s.toLowerCase()) ? t.slice(s.length).replace(/^[\s:–—-]+/, '') : ''; return rest || ed.slug || t; };
const DAY = 86400000;
const D = computed(() => {
  const c = props.c;
  const st = STATUSES[c.status] || { label: c.status, badge: 'secondary' };
  const proj = c.proj || { color: '#595959', label: 'Wikimedia', logo: 'https://upload.wikimedia.org/wikipedia/commons/8/81/Wikimedia-logo.svg' };
  const stColor = st.badge === 'dark' ? 'secondary' : st.badge;
  const parentSeries = (c.editionOf && c.editionOf.series) || c.series || null;
  const logo = c.logoUrl || (c.editionOf && c.editionOf.logoUrl) || (parentSeries && parentSeries.logoUrl) || null;
  const nWikis = c.wikis && c.wikis.length ? c.wikis.length : 1;
  const kind = props.sub ? props.sub : (nWikis > 1 ? t('Multi-wiki event') : props.wikiName(c.primaryWiki));
  const ec = props.entryCounts && props.entryCounts[c.id];
  const n = props.stats ? props.stats : (ec ? { e: ec.entries, a: ec.accepted } : null);
  const communities = props.communityCount ? props.communityCount : nWikis;
  const single = !props.communityCount && nWikis === 1;
  const wikiList: string[] = !single ? [...new Set((props.langs ? props.langs : (c.wikis || []).map((w: any) => (w && w.wiki) || w)).filter(Boolean))] as string[] : [];
  const now = Date.now();
  const toStart = c.startDate ? Math.ceil((new Date(c.startDate).getTime() - now) / DAY) : null;
  const toEnd = c.endDate ? Math.ceil((new Date(c.endDate).getTime() - now) / DAY) : null;
  const href = c.path || `/contest/${c.id}`;
  const over = ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date());
  const span = c.startDate && c.endDate ? new Date(c.endDate).getTime() - new Date(c.startDate).getTime() : 0;
  const isGroup = !!props.communityCount;
  const cuts: [string, string, string][] = isGroup
    ? [[href + '?view=table', 'table', t('Table')], [href.split('/').filter(Boolean).length > 1 ? '/series' + href + '/statistics' : href + '/statistics', 'chart-bar', t('Statistics')]]
    : [[href, 'info-circle', t('Details')], over ? [href + '/results', 'trophy', t('Results')] : [href + '/submissions', 'files', t('Entries')], [href + '/statistics', 'chart-bar', t('Statistics')]];
  const pct = span > 0 ? Math.max(0, Math.min(100, Math.round(((now - new Date(c.startDate).getTime()) / span) * 100))) : 0;
  const crumbs: { label: string; href: string }[] = [];
  if (parentSeries && parentSeries.slug) crumbs.push({ label: parentSeries.title || parentSeries.slug, href: `/${parentSeries.slug}` });
  if (c.editionOf && c.editionOf.slug && parentSeries && parentSeries.slug && c.editionOf.title !== c.title) crumbs.push({ label: edShort(c.editionOf, parentSeries), href: `/${parentSeries.slug}/${c.editionOf.slug}` });
  const notYet = ['draft', 'published', 'upcoming'].includes(c.status) || (toStart != null && toStart > 0);
  const range = c.startDate && c.endDate ? `${short(c.startDate)} – ${short(c.endDate)}` : c.endDate ? short(c.endDate) : '';
  const ago = c.endDate && new Date(c.endDate).getTime() < now ? Math.max(1, Math.floor((now - new Date(c.endDate).getTime()) / DAY)) : null;
  return { range, ago, crumbs, notYet, st, proj, stColor, logo, kind, n, communities, single, wikiList, toStart, toEnd, href, over, isGroup, cuts: isGroup ? cuts : cuts.slice(1), pct, ended: !!(c.endDate && new Date(c.endDate) < new Date()) };
});
const short = (d: unknown) => new Date(d as string).toLocaleDateString(text.value.lang.locale || 'en', { day: 'numeric', month: 'short', timeZone: zone() || props.c.timezone || 'UTC' });
const code = (w: string) => String(w).replace(/(wiki|wiktionary|wikibooks|wikiquote|wikisource|wikinews|wikivoyage|wikiversity)$/, '').replace(/_/g, '-').slice(0, 5) || 'w';
</script>

<template>
<div :class="['card h-100 z-ev2 z-camp', D.communities > 1 && 'is-multi', `is-${D.stColor}`, `st-${c.status}`]" :style="`--z-proj-c: ${D.proj.color}`">
  <div class="card-body">
    <div class="z-camp-top">
      
      <span v-if="D.communities <= 1" class="z-camp-chip" :title="TYPES[c.type] ? t(TYPES[c.type]) : c.type"><span class="text-truncate">{{ D.kind }}</span></span>
      <EvSrcBadge :c="c" />
      <span v-if="c.visibility === 'private'" class="badge bg-yellow-lt">{{ t('Private') }}</span>
    </div>
    <div class="z-camp-head">
      <span :class="['z-camp-logo', stRing(c.status)]" :title="t(D.st.label)" role="img" :aria-label="t(D.st.label)"><i class="z-st-dot"></i><img v-if="D.logo" :src="sized(D.logo, 96)" alt="" loading="lazy"><img v-else class="is-proj" :src="D.proj.logo" alt="" loading="lazy"></span>
      <div class="z-camp-tt"><h3 class="z-camp-title"><a :href="D.href" class="text-reset">{{ c.title }}</a></h3><nav v-if="D.crumbs.length" class="z-camp-crumbs" :aria-label="t('Series')"><template v-for="(b, i) in D.crumbs" :key="b.href"><i v-if="i" class="ti ti-chevron-right z-camp-sep" aria-hidden="true"></i><a :href="b.href" :title="b.label">{{ b.label }}</a></template></nav></div>
    </div>
    <div v-if="D.range" class="z-camp-when">
      <span class="z-camp-range"><i class="ti ti-calendar"></i>{{ D.range }}</span>
      <span v-if="D.toStart != null && D.toStart > 0" class="is-soon">{{ tn('Starts in {n} day', 'Starts in {n} days', D.toStart) }}</span>
      <span v-else-if="D.toEnd != null && D.toEnd >= 0 && !['completed', 'archived', 'cancelled'].includes(c.status)" :class="D.toEnd === 0 ? 'is-last' : 'is-live'">{{ D.toEnd === 0 ? t('Ends today') : tn('{n} day left', '{n} days left', D.toEnd) }}</span>
      <span v-else-if="D.ago" class="is-done">{{ tn('Ended {n} day ago', 'Ended {n} days ago', D.ago) }}</span>
      <span v-else-if="D.ended" class="is-done">{{ t('Ended') }}</span>
    </div>
    <div v-if="D.range" :class="['z-camp-bar', { 'is-done': D.over }]"><i :style="`width: ${D.pct}%`"></i><b v-if="!D.over && D.pct > 0 && D.pct < 100" class="z-camp-dot" :style="`inset-inline-start: ${D.pct}%`"></b></div>
    <div v-if="!D.notYet || !D.single" class="z-camp-stats">
      <span v-if="!D.notYet" :title="t('Entries')"><i class="ti ti-file-text"></i><b>{{ D.n ? fmt(D.n.e) : '–' }}</b> <span class="z-camp-lbl">{{ t('Submitted') }}</span></span>
      <span v-if="!D.notYet" :title="t('Accepted')"><i class="ti ti-circle-check"></i><b>{{ D.n ? fmt(D.n.a) : '–' }}</b> <span class="z-camp-lbl">{{ t('Accepted') }}</span></span>
      <span v-if="!D.single" class="ms-auto z-camp-comm" :title="tn('{n} community', '{n} communities', D.communities)"><span v-if="D.wikiList.length" class="z-camp-langs"><i v-for="w in D.wikiList.slice(0, 4)" :key="w" :title="wikiName(w)">{{ code(w) }}</i><i v-if="D.communities > 4" class="is-more">+{{ fmt(D.communities - 4) }}</i></span><template v-else><i class="ti ti-world"></i><b>{{ fmt(D.communities) }}</b> {{ t('communities') }}</template></span>
    </div>
    <div class="z-camp-cuts"><span class="z-camp-grp"><a v-if="D.communities > 1" class="z-camp-go is-multi" :href="D.href" :title="t('Many communities, one campaign')"><i class="ti ti-world"></i>{{ tn('{n} community', '{n} communities', D.communities) }}</a><a v-else class="z-camp-go" :href="D.href"><i class="ti ti-calendar-event"></i>{{ t('View event') }}</a><span v-if="!D.notYet" class="z-camp-icons"><a v-for="[u, ic, lb] in D.cuts" :key="u" class="z-camp-ico" :href="u" :title="lb" :aria-label="lb"><i :class="`ti ti-${ic}`"></i></a></span></span><a v-if="localLink" class="z-camp-local" :href="localLink.href" :title="localLink.name"><i class="ti ti-language"></i><span class="z-camp-local-t">{{ localLink.name }}</span></a></div>
    <div v-if="roles && roles.length" class="mt-2"><span v-for="r in roles" :key="r" class="badge bg-blue-lt me-1">{{ EVENT_ROLE_LABELS[r] ? t(EVENT_ROLE_LABELS[r]) : r }}</span></div>
  </div>
</div>
</template>
