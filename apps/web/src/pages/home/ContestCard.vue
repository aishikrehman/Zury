<script setup lang="ts">
import { sized } from '@/lib/thumb';
import { stRing } from '@/lib/stRing';
import { text } from '@/lib/shell';

/* eslint-disable @typescript-eslint/no-explicit-any */
defineProps<{ c: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const ROLE_LABELS: Record<string, string> = { organizer: 'Organizer', jury: 'Jury', participant: 'Participant', coordinator: 'Coordinator', patroller: 'Patroller' };
</script>

<template>
<div :class="`card h-100 z-ev2 z-camp${c.communities > 1 ? ' is-multi' : ''} is-${c.stColor} st-${c.status}`" :style="`--z-proj-c: ${c.projColor}`">
  <div class="card-body">
    <div class="z-camp-top">
      
      <span v-if="c.communities <= 1" class="z-camp-chip" :title="c.typeLabel"><span class="text-truncate">{{ c.multiKind ? t('Multi-wiki event') : c.kind }}</span></span>
      <span v-if="c.srcBadge" style="display: contents" v-html="c.srcBadge"></span>
      <span v-if="c.private" class="badge bg-yellow-lt">{{ t('Private') }}</span>
      <span v-if="c.over && c.endShort" class="ms-auto small text-secondary text-nowrap">{{ c.endShort }}</span>
    </div>
    <div class="z-camp-head">
      <span :class="['z-camp-logo', stRing(c.status)]" :title="t(c.stLabel)" role="img" :aria-label="t(c.stLabel)"><i class="z-st-dot"></i><img v-if="c.logo" :src="sized(c.logo, 96)" alt="" loading="lazy"><img v-else class="is-proj" :src="c.projLogo" alt="" loading="lazy"></span>
      <div class="z-camp-tt"><h3 class="z-camp-title"><a :href="c.href" class="text-reset">{{ c.title }}</a></h3><nav v-if="c.crumbs && c.crumbs.length" class="z-camp-crumbs" :aria-label="t('Series')"><template v-for="(b, i) in c.crumbs" :key="b.href"><i v-if="i" class="ti ti-chevron-right z-camp-sep" aria-hidden="true"></i><a :href="b.href" :title="b.label">{{ b.label }}</a></template></nav></div>
    </div>
    <template v-if="!c.over">
    <p v-if="c.desc" class="z-camp-desc" :title="c.desc">{{ c.desc }}</p>
    <div class="z-camp-when">
      <span v-if="c.toStart != null && c.toStart > 0" class="is-soon"><i class="ti ti-clock"></i>{{ tn('Starts in {n} day', 'Starts in {n} days', c.toStart) }}</span>
      <span v-else-if="c.toEnd != null && c.toEnd >= 0 && !c.closed" :class="c.toEnd === 0 ? 'is-last' : 'is-live'"><i class="ti ti-hourglass-low"></i>{{ c.toEnd === 0 ? t('Ends today') : tn('{n} day left', '{n} days left', c.toEnd) }}</span>
      <span v-else-if="c.ended" class="is-done"><i class="ti ti-flag-check"></i>{{ t('Ended') }}</span>
      <span class="z-camp-type">{{ c.whenShort }}</span>
    </div>
    <div class="z-camp-bar"><i :style="`width: ${c.pct}%`"></i></div>
    </template>
    <div v-if="!c.notYet || !c.single" class="z-camp-stats">
      <span v-if="!c.notYet" :title="t('Entries')"><i class="ti ti-file-text"></i><b>{{ c.n ? fmt(c.n.e) : '–' }}</b> <span class="z-camp-lbl">{{ t('Submitted') }}</span></span>
      <span v-if="!c.notYet" :title="t('Accepted')"><i class="ti ti-circle-check"></i><b>{{ c.n ? fmt(c.n.a) : '–' }}</b> <span class="z-camp-lbl">{{ t('Accepted') }}</span></span>
      <span v-if="!c.single" class="ms-auto z-camp-comm" :title="tn('{n} community', '{n} communities', c.communities)"><span v-if="c.wikiList.length" class="z-camp-langs"><i v-for="w in c.wikiList" :key="w.code" :title="w.name">{{ w.code }}</i><i v-if="c.communities > 4" class="is-more">+{{ fmt(c.communities - 4) }}</i></span><template v-else><i class="ti ti-world"></i><b>{{ fmt(c.communities) }}</b> {{ t('communities') }}</template></span>
    </div>
    <div class="z-camp-cuts"><span class="z-camp-grp"><a v-if="c.communities > 1" class="z-camp-go is-multi" :href="c.href" :title="t('Many communities, one campaign')"><i class="ti ti-world"></i>{{ tn('{n} community', '{n} communities', c.communities) }}</a><a v-else class="z-camp-go" :href="c.href"><i class="ti ti-calendar-event"></i>{{ t('View event') }}</a><span v-if="!c.notYet" class="z-camp-icons"><a v-for="[u, ic, lb] in c.cuts" :key="u" class="z-camp-ico" :href="u" :title="t(lb)" :aria-label="t(lb)"><i :class="`ti ti-${ic}`"></i></a></span></span><a v-if="c.localLink" class="z-camp-local" :href="c.localLink.href" :title="c.localLink.name"><i class="ti ti-language"></i><span class="z-camp-local-t">{{ c.localLink.name }}</span></a></div>
    <div v-if="c.roles && c.roles.length" class="mt-2"><span v-for="r in c.roles" :key="r" class="badge bg-blue-lt me-1">{{ ROLE_LABELS[r] ? t(ROLE_LABELS[r]) : r }}</span></div>
  </div>
</div>
</template>
