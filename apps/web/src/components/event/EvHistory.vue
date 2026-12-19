<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';

const props = defineProps<{ eventId: number; scope: string }>();
const emit = defineEmits<{ close: [] }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fdt = (d: unknown) => text.value.formatDateTime(d);

const busy = ref(false);
const failed = ref('');
const rows = ref<any[]>([]);
const next = ref<string | null>(null);
const kind = ref('');
const q = ref('');

const KINDS: [string, string, string][] = [['', 'All', 'list'], ['settings', 'Settings', 'settings'], ['people', 'People', 'users'], ['reviews', 'Reviews', 'checks'], ['messages', 'Messages', 'mail']];
const ICON: Record<string, string> = { settings: 'settings', people: 'users', reviews: 'checks', messages: 'mail', other: 'point' };
const LABEL: Record<string, string> = {
  'contest.updated': 'Settings changed',
  'contest.statusChanged': 'Status changed',
  'contest.created': 'Event created',
  'settings.inherited': 'Took a setting from the series',
  'settings.keptOwn': 'Kept its own setting',
  'rounds.saved': 'Rounds saved',
  'round.closed': 'Round closed',
  'round.reopened': 'Round reopened',
  'round.ranked': 'Round ranked',
  'membership.added': 'Role given',
  'membership.removed': 'Role taken away',
  'membership.detailsChanged': 'Details changed',
  'membership.left': 'Left the event',
  'eventBlock.added': 'Blocked',
  'eventBlock.lifted': 'Block lifted',
  'people.bulk': 'Change to many people',
  'personNote.saved': 'Note saved',
  'personNote.deleted': 'Note deleted',
  'invitation.sent': 'Invitation sent',
  'invitation.accepted': 'Invitation accepted',
  'invitation.declined': 'Invitation declined',
  'invitation.withdrawn': 'Invitation withdrawn',
  'contestPermission.set': 'Permission changed',
  'contestPermission.removed': 'Permission removed',
  'entry.reviewed': 'Entry decided',
  'entry.review_changed': 'Review changed',
  'entry.status_changed': 'Entry status changed',
  'review.undone': 'Review undone',
  'review.deleted': 'Review deleted',
  'review.handover': 'Review handed over',
  'assignments.rebalanced': 'Reviews shared out again',
  'assignments.released': 'Reviews released',
  'appeal.created': 'Appeal made',
  'appeal.accepted': 'Appeal taken up',
  'appeal.upheld': 'Appeal upheld',
  'appeal.dismissed': 'Appeal dismissed',
  'submission.held': 'Entry held',
  'submission.deleted': 'Entry deleted',
  'submission.withdrawn': 'Entry withdrawn',
  'submission.award': 'Award given',
  'message.sent': 'Message sent',
  'medals.sent': 'Medals sent',
  'report.posted': 'Report posted',
};
const STATUS: Record<string, string> = { approved: 'Accepted', rejected: 'Not accepted', accept: 'Accept', reject: 'Reject', validated: 'Waiting', pending: 'Waiting', under_review: 'Under review', needs_fix: 'Needs fix', disqualified: 'Disqualified' };
const labelOf = (a: string) => (LABEL[a] ? t(LABEL[a]) : a);
const word = (s: unknown) => (s == null ? '' : STATUS[String(s)] ? t(STATUS[String(s)]) : String(s));
function detail(r: any): string {
  const d = r.d || {};
  if (Array.isArray(d.changed)) return d.changed.map((x: string) => x.replace(/^settings\./, '')).join(', ');
  if (d.from != null || d.to != null) return `${word(d.from)} → ${word(d.to)}`;
  if (d.role) return String(d.role);
  if (d.action) return String(d.action);
  return '';
}
const qs = computed(() => {
  const p = new URLSearchParams();
  if (props.scope) p.set('scope', props.scope);
  if (kind.value) p.set('kind', kind.value);
  if (q.value.trim()) p.set('q', q.value.trim());
  return p;
});

async function load(more = false) {
  busy.value = true;
  failed.value = '';
  try {
    const p = new URLSearchParams(qs.value);
    if (more && next.value) p.set('before', next.value);
    const r: any = await api(`/api/events/${props.eventId}/org/history?${p}`);
    rows.value = more ? rows.value.concat(r.rows) : r.rows;
    next.value = r.next;
  } catch (e) {
    failed.value = e instanceof ApiError ? e.message : 'Could not load.';
  } finally {
    busy.value = false;
  }
}
onMounted(() => { void load(); });
function pick(k: string) { kind.value = k; void load(); }
</script>

<template>
<Teleport to="body">
  <div class="z-share" role="dialog" aria-modal="true" :aria-label="t('Log')" @click.self="emit('close')" @keydown.esc="emit('close')">
  <div class="card z-share-card z-hist">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('Log') }}</h3><button type="button" class="btn-close ms-auto" :aria-label="t('Close')" @click="emit('close')"></button></div>
    <div class="card-body py-2 border-bottom z-hist-bar">
      <nav class="z-msg-chips" :aria-label="t('Show')">
        <a v-for="k in KINDS" :key="k[0]" href="#" :class="kind === k[0] ? 'is-on' : ''" @click.prevent="pick(k[0])"><i :class="`ti ti-${k[2]}`"></i>{{ t(k[1]) }}</a>
      </nav>
      <form class="z-hist-q" role="search" @submit.prevent="load()">
        <input v-model="q" class="form-control form-control-sm" type="search" :placeholder="t('Search by name, entry or setting')" :aria-label="t('Search')">
      </form>
    </div>
    <div v-if="failed" class="card-body text-danger">{{ t(failed) }}</div>
    <div v-else-if="!rows.length" class="card-body text-secondary">{{ busy ? t('Loading…') : t('Nothing here yet.') }}</div>
    <div v-else class="list-group list-group-flush">
      <div v-for="r in rows" :key="r.key" class="list-group-item z-hist-row">
        <i :class="`ti ti-${ICON[r.kind] || 'point'} text-secondary`"></i>
        <div class="z-hist-main">
          <div><b>{{ labelOf(r.action) }}</b><template v-if="r.target"> · {{ r.target }}</template></div>
          <div v-if="detail(r)" class="small text-secondary z-hist-d">{{ detail(r) }}</div>
        </div>
        <div class="z-hist-meta small text-secondary"><span v-if="r.by">{{ r.by }}</span><span>{{ fdt(r.at) }}</span></div>
      </div>
    </div>
    <div v-if="next" class="card-footer text-center"><button class="btn btn-sm" type="button" :disabled="busy" @click="load(true)">{{ t('Show more') }}</button></div>
  </div>
  </div>
</Teleport>
</template>
