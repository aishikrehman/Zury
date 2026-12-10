<!-- One event on my review page: what is waiting for me, my
     verdicts, how far the event is decided, and the way in. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { text } from '@/lib/shell';

const props = defineProps<{ e: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const TYPE_ICONS: Record<string, string> = { photo: 'photo', writing: 'writing', data: 'database', audio: 'microphone', editathon: 'users-group', workshop: 'presentation', training: 'school', photowalk: 'walk', proofread: 'book', glam: 'building-bank', digitization: 'scan' };
const TYPE_COLORS: Record<string, string> = { photo: 'blue', writing: 'green', data: 'purple', audio: 'pink', editathon: 'orange', workshop: 'teal', training: 'cyan', photowalk: 'pink', proofread: 'indigo', glam: 'yellow', digitization: 'lime' };
const prog = computed(() => (props.e.total ? Math.round((props.e.decided / props.e.total) * 100) : 0));
</script>

<template>
  <div class="card z-rv-card" :data-type-color="TYPE_COLORS[e.type] || 'blue'">
    <div class="card-body">
      <div class="z-rv-card-top">
        <span class="avatar avatar-sm z-type-icon" :title="t(e.typeLabel)"><i :class="`ti ti-${TYPE_ICONS[e.type] || 'calendar'}`"></i></span>
        <div class="min-w-0">
          <RouterLink :to="e.path" class="z-rv-card-title">{{ e.title }}</RouterLink>
          <div class="text-secondary small text-truncate">{{ t(e.typeLabel) }}{{ e.wikiNames ? ' · ' + e.wikiNames.join(', ') : '' }}</div>
        </div>
        <span v-if="e.daysLeft != null" class="z-rv-left" :title="tn('{n} day left', '{n} days left', e.daysLeft)"><i class="ti ti-clock"></i>{{ fmt(e.daysLeft) }}</span>
      </div>
      <div class="z-rv-card-mid">
        <div :class="['z-rv-wait', e.remaining ? 'is-on' : 'is-done']"><b>{{ fmt(e.remaining) }}</b><span>{{ t('waiting for you') }}</span>
          <span v-if="e.overdue" class="d-block small text-red fw-bold"><i class="ti ti-alarm me-1"></i>{{ t('{n} overdue', { n: fmt(e.overdue) }) }}</span>
          <span v-else-if="e.nextDue" class="d-block small text-secondary"><i class="ti ti-alarm me-1"></i>{{ t('Next due {when}', { when: text.formatDate(e.nextDue) }) }}</span>
        </div>
        <div class="z-rv-mine">
          <span :title="t('{n} reviewed by you', { n: fmt(e.reviewed) })"><i class="ti ti-user-check"></i>{{ fmt(e.reviewed) }}</span>
          <span class="text-green" :title="t('Accepted')"><i class="ti ti-check"></i>{{ fmt(e.mineAccept || 0) }}</span>
          <span class="text-red" :title="t('Not accepted')"><i class="ti ti-x"></i>{{ fmt(e.mineReject || 0) }}</span>
        </div>
      </div>
      <div class="z-rv-prog" :title="`${t('Event decided')}: ${fmt(e.decided)} / ${fmt(e.total)}`">
        <div class="progress progress-sm"><div class="progress-bar bg-green" :style="`width: ${prog}%`" role="progressbar" :aria-valuenow="prog" aria-valuemin="0" aria-valuemax="100" :aria-label="`${t('Event decided')} ${prog}%`"></div></div>
        <span>{{ fmt(e.decided) }} / {{ fmt(e.total) }}</span>
      </div>
      <div class="z-rv-acts">
        <RouterLink :class="['btn btn-sm', { 'btn-primary': e.remaining }]" :to="`${e.path}/review`"><i class="ti ti-grid-scan me-1"></i>{{ e.remaining ? t('Start reviewing') : t('Open review') }}</RouterLink>
        <RouterLink class="btn btn-sm btn-icon" :to="`${e.path}/submissions`" :title="t('Submissions')" :aria-label="t('Submissions')"><i class="ti ti-list"></i></RouterLink>
        <RouterLink v-if="e.appeals" class="btn btn-sm btn-outline-warning" :to="`${e.path}/patrol?show=appeals`" :title="tn('{n} appeal', '{n} appeals', e.appeals)"><i class="ti ti-scale me-1"></i>{{ fmt(e.appeals) }}</RouterLink>
      </div>
    </div>
  </div>
</template>
