<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { needLogin } from '@/lib/login';
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { shell, text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { zDialog } from '@/lib/dialog';
import { wikiLocal as wikiName } from '@/lib/reviewText';
import { entryUrl, statusOf } from '@/lib/entries';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const route = useRoute();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const formatNumber = (n: unknown) => text.value.formatNumber(n);
const formatDate = (d: unknown) => text.value.formatDate(d, contest.value.timezone || undefined);
const formatDateTime = (d: unknown) => text.value.formatDateTime(d, contest.value.timezone || undefined);
const wikiLocal = (db: string) => wikiName(db, text.value.lang.locale, (s) => t(s));

const contest = computed(() => props.event.contest as Any);
const base = computed(() => props.event.base as string);
const apiBase = computed(() => `/api/events/${contest.value.id}`);
const scopeQ = computed(() => { const c = props.event.wikiScope && props.event.wikiScope.code; return c ? `scope=${encodeURIComponent(c)}` : ''; });
const perms = computed(() => new Set<string>(props.event.permissions || []));
const can = (p: string) => perms.value.has(p);
const sim = ref<{ busy: boolean; data: Any }>({ busy: false, data: null });
async function checkSimilar() {
  sim.value = { ...sim.value, busy: true };
  try { sim.value = { busy: false, data: await api(`${apiBase.value}/patrol/similar${scopeQ.value ? `?${scopeQ.value}` : ''}`) }; } catch (e) { sim.value = { ...sim.value, busy: false }; say('error', e instanceof Error ? e.message : String(e)); }
}
const me = computed(() => shell.user || null);

const over = computed(() => ['completed', 'archived', 'cancelled'].includes(contest.value.status) && !can('deleteAnything'));
const statusColor: Record<string, string> = { open: 'yellow', upheld: 'green', dismissed: 'secondary' };
const statusLabel = (s: string) => ({ open: t('Open'), upheld: t('Upheld'), dismissed: t('Dismissed') } as Record<string, string>)[s] || s;
const photoEv = computed(() => ['photo', 'photowalk'].includes(contest.value.type));
const FLAGS = computed<Record<string, string[]>>(() => {
  const all: Record<string, string[]> = { deleted: ['Deleted', 'trash', 'red'], redirect: ['Now a redirect', 'arrow-forward-up', 'orange'], moved: ['Moved', 'arrows-right-left', 'blue'], shrunk: ['Much shorter since the decision', 'trending-down', 'yellow'], grew: ['Much improved since it was rejected', 'trending-up', 'green'], split: ['Reviewers disagree', 'arrows-split', 'purple'] , synced: ['Removed by sync', 'refresh-off', 'secondary'] };
  if (photoEv.value) { delete all.shrunk; delete all.grew; }
  return all;
});

const d = ref<Any | null>(null);
const q = ref(typeof route.query.q === 'string' ? route.query.q : '');
const kind = ref(typeof route.query.kind === 'string' ? route.query.kind : '');
const appeals = computed<Any[]>(() => (d.value ? d.value.appeals : []));
const flagged = computed<Any[]>(() => (d.value ? d.value.flagged : []));
const syncSum = computed<Any[]>(() => (d.value && d.value.syncSum) || []);
const toolName = (k: string) => (k === 'feather' ? 'Feather' : 'Fountain');
const staff = computed(() => !!(d.value && d.value.staff));
const show = computed<string>(() => (d.value ? d.value.show : 'all'));
const view = computed<string>(() => (d.value ? d.value.view : ''));
const extra = computed<Any>(() => (d.value ? d.value.extra : null));
const rights = computed<Record<number, Any>>(() => (d.value ? d.value.rights : {}));
const openAppeals = computed(() => appeals.value.filter((a) => a.status === 'open').length);
const onMine = (a: Any) => !!me.value && (a.submission.reviews || []).some((rv: Any) => rv.jurorId === me.value!.id);
const mineCount = computed(() => appeals.value.filter((a) => a.status === 'open' && onMine(a)).length);
const countOf = (k: string) => flagged.value.filter((r) => r.flags.includes(k)).length;
const shown = computed(() => (show.value === 'all' ? flagged.value : ['appeals', 'mine'].includes(show.value) ? [] : flagged.value.filter((r) => r.flags.includes(show.value))));
const listA = computed(() => (show.value === 'mine' ? appeals.value.filter(onMine) : appeals.value));
const openA = computed(() => listA.value.filter((a) => a.status === 'open'));
const doneA = computed(() => listA.value.filter((a) => a.status !== 'open'));
const decidedGroups = computed(() => (extra.value && view.value === 'decided' ? [['accept', 'check', 'green', t('Accepted')], ['reject', 'x', 'red', t('Not accepted')], ['other', 'circle-dashed', 'secondary', t('Other')]].filter(([k]) => extra.value[k].length || k !== 'other').map(([k, icon, color, label]) => ({ k, icon, color, label, list: extra.value[k] as Any[] })) : []));
const LOGI: Record<string, string> = { submission: 'file-text', review: 'checks', appeal: 'scale', assignment: 'arrows-split', conflict: 'user-x' };
const wikiBase = (r: Any) => entryUrl(r).replace(/\/wiki\/.*$/, '');

let seq = 0;
async function load(quiet = false) {
  const my = ++seq;
  const p = new URLSearchParams();
  for (const k of ['show', 'view']) if (typeof route.query[k] === 'string') p.set(k, route.query[k] as string);
  if (q.value) p.set('q', q.value);
  if (kind.value) p.set('kind', kind.value);
  if (scopeQ.value) p.set('scope', props.event.wikiScope.code);
  p.set('back', route.fullPath);
  try {
    const data = await api(`${apiBase.value}/patrol?${p}`);
    if (my === seq) d.value = data;
  } catch (e) {
    if (my !== seq) return;
    if (e instanceof ApiError && e.status === 401) { needLogin(); return; }
    if (!quiet) say('error', e instanceof ApiError ? t(e.message) : t('Could not load.'));
  }
}
let typeTimer = 0;
const typed = () => { clearTimeout(typeTimer); typeTimer = window.setTimeout(() => load(true), 400); };
function resetFilters() { q.value = ''; kind.value = ''; void load(true); }

const msg = (m: Any) => (typeof m === 'string' ? t(m) : m ? t(m.text, m.params || {}) : '');
async function act(path: string, body: Record<string, unknown> = {}, confirm = '') {
  if (confirm && !(await zDialog.confirm(confirm, { danger: true }))) return;
  let r: Any = null;
  try { r = await api(`${apiBase.value}${path}${scopeQ.value ? '?' + scopeQ.value : ''}`, { method: 'POST', body }); } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); }
  if (r) {
    if (r.success) say('success', msg(r.success));
    if (r.danger) say('error', msg(r.danger));
  }
  await load(true);
}
const responses = ref<Record<number, string>>({});
const settle = (a: Any, action: string) => act(`/appeals/${a.id}/${action}`, { response: responses.value[a.id] || '' });
const rowAct = (r: Any, a: string, confirm = '', flag = '') => act(`/patrol/${r.id}/${a}`, { show: show.value, ...(flag ? { flag } : {}) }, confirm);
const seenFlag = (r: Any) => (r.flags.length === 1 && ['shrunk', 'grew', 'split', 'synced'].includes(r.flags[0]) ? r.flags[0] : 'state');
const picked = ref(new Set<number>());
const busy = ref(false);
const allPicked = computed(() => shown.value.length > 0 && shown.value.every((r) => picked.value.has(r.id)));
function pick(id: number) { const n = new Set(picked.value); if (n.has(id)) n.delete(id); else n.add(id); picked.value = n; }
function pickAll() { picked.value = allPicked.value ? new Set() : new Set(shown.value.map((r) => r.id)); }
async function bulk(action: string, confirm = '') {
  const rows = shown.value.filter((r) => picked.value.has(r.id));
  if (!rows.length || (confirm && !(await zDialog.confirm(confirm, { danger: action === 'withdraw' })))) return;
  busy.value = true;
  let ok = 0;
  for (const r of rows) {
    try {
      const res: Any = await api(`${apiBase.value}/patrol/${r.id}/${action}${scopeQ.value ? '?' + scopeQ.value : ''}`, { method: 'POST', body: { show: show.value, ...(action === 'seen' ? { flag: seenFlag(r) } : {}) } });
      if (res && res.ok !== false && !res.danger) ok += 1;
    } catch {}
  }
  busy.value = false;
  picked.value = new Set();
  say(ok === rows.length ? 'success' : 'error', t('{n} of {m} done.', { n: formatNumber(ok), m: formatNumber(rows.length) }));
  await load(true);
}

onMounted(async () => {
  setTitle(`Patrol room — ${contest.value.title}`);
  await load();
  if (route.hash === '#patrol-list') setTimeout(() => document.getElementById('patrol-list')?.scrollIntoView(), 50);
});
</script>

<template>
<div class="page-body"><div class="container-xl" data-live>
<template v-if="d">
<template v-if="view">
  <form v-if="view !== 'sections'" method="get" class="z-ptools" @submit.prevent="load(true)">
    <div class="input-icon flex-fill"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="q" class="form-control form-control-sm" type="search" name="q" enterkeyhint="search" autocomplete="off" :placeholder="view === 'decided' ? t('Title or participant') : t('Title or person')" :aria-label="t('Search')" @input="typed"></div>
    <select v-if="view === 'log'" v-model="kind" class="form-select form-select-sm" name="kind" :aria-label="t('Kind')" @change="load(true)"><option value="">{{ t('Everything') }}</option><option v-for="[k, l] in [['submission', 'Entries'], ['review', 'Reviews'], ['appeal', 'Appeals'], ['assignment', 'Assignments']]" :key="k" :value="k">{{ t(l) }}</option></select>
    <a v-if="q || kind" class="btn btn-sm btn-icon btn-ghost-danger z-f-reset" :href="`?view=${view}`" :title="t('Reset filters')" :aria-label="t('Reset filters')" @click.prevent="resetFilters"><i class="ti ti-filter-off"></i></a>
  </form>
  <template v-if="view === 'decided'">
      <details v-for="g in decidedGroups" :key="g.k" class="card mb-2 z-pblock" :open="!!g.list.length">
        <summary class="card-header"><i :class="`ti ti-${g.icon} text-${g.color} me-2`"></i><b>{{ g.label }}</b><span :class="`badge bg-${g.color}-lt ms-2`">{{ formatNumber(g.list.length) }}</span></summary>
        <div class="list-group list-group-flush"><RouterLink v-for="(r, i) in g.list" :key="i" class="list-group-item list-group-item-action z-prow" :to="`${base}/review?entry=${r.submission.id}`"><span class="text-truncate">{{ r.submission.title }}</span><span class="text-secondary small text-truncate">{{ r.submission.participant ? r.submission.participant.username : '' }}</span><span class="text-secondary small text-nowrap">{{ formatDate(r.updatedAt) }}</span></RouterLink>
          <div v-if="!g.list.length" class="list-group-item text-secondary small">{{ t('None.') }}</div></div>
      </details>
  </template>
  <template v-else-if="view === 'log'">
    <div class="card"><div class="list-group list-group-flush">
      <div v-if="!extra.rows.length" class="list-group-item text-secondary">{{ t('Nothing yet.') }}</div>
        <div v-for="r in extra.rows" :key="r.id" class="list-group-item z-logrow"><i :class="`ti ti-${LOGI[r.action.split('.')[0]] || 'point'} text-secondary`"></i>
          <span class="min-w-0"><b>{{ r.actor ? r.actor.username : t('Zury') }}</b> <span class="text-secondary">{{ r.action }}</span><template v-if="r.d.title"> · <RouterLink v-if="r.entityType === 'Submission' && r.entityId" :to="`${base}/review?entry=${r.entityId}`">{{ r.d.title }}</RouterLink><template v-else>{{ r.d.title }}</template></template><template v-if="r.d.decision"> · <span :class="`badge bg-${r.d.decision === 'accept' ? 'green' : 'red'}-lt`">{{ r.d.decision === 'accept' ? t('Accepted') : t('Not accepted') }}</span></template><div v-if="r.d.note || r.d.comment" class="small text-secondary text-truncate">{{ r.d.note || r.d.comment }}</div></span>
          <span class="small text-secondary text-nowrap ms-auto">{{ formatDateTime(r.createdAt) }}</span></div>
    </div></div>
  </template>
  <template v-else-if="view === 'sections'">
    <div v-if="!extra.needed.length" class="card"><div class="card-body text-secondary">{{ t('No required sections are set for this event.') }} <RouterLink :to="`${base}/config#submission`">{{ t('Settings') }} →</RouterLink></div></div>
    <template v-else>
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><span class="text-secondary small">{{ t('Required') }}:</span><span v-for="h in extra.needed" :key="h" class="badge bg-blue-lt">{{ h }}</span>
        <form v-if="can('manageEvent') && !over" method="post" class="ms-auto" @submit.prevent="act('/submissions/revalidate-all')"><button class="btn btn-sm" type="submit" :title="t('Check every waiting entry again')"><i class="ti ti-refresh me-1"></i>{{ t('Check again') }}</button></form></div>
      <div class="card"><div class="list-group list-group-flush">
        <div v-if="!extra.rows.length" class="list-group-item text-secondary">{{ t('Every waiting entry has them.') }}</div>
        <RouterLink v-for="s in extra.rows" :key="s.id" class="list-group-item list-group-item-action z-prow" :to="`${base}/review?entry=${s.id}`"><span class="text-truncate">{{ s.title }}</span><span class="small text-secondary text-truncate">{{ s.participant ? s.participant.username : '' }}</span><span class="small text-nowrap"><template v-if="s.missing"><span v-for="m in s.missing" :key="m" class="badge bg-red-lt ms-1">{{ m }}</span></template><span v-else class="text-secondary">{{ t('Not checked yet') }}</span></span></RouterLink>
      </div></div>
    </template>
  </template>
</template>
<div v-else class="d-flex flex-column gap-3 z-patrol-one">
  <template v-if="!staff || appeals.length">
  <section class="card z-sec">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-scale me-2"></i>{{ t('Appeals') }}<template v-if="openAppeals"> <span class="badge bg-red-lt ms-2">{{ formatNumber(openAppeals) }}</span></template></h3>
      <div v-if="mineCount" class="card-actions z-chips"><RouterLink :class="['z-chip', { 'is-on': show !== 'mine' }]" :to="`${base}/patrol`">{{ t('All') }}</RouterLink><RouterLink :class="['z-chip', { 'is-on': show === 'mine' }]" :to="`${base}/patrol?show=mine`">{{ t('On my reviews') }} <b>{{ formatNumber(mineCount) }}</b></RouterLink></div>
    </div>
    <div class="card-body">
    <p v-if="!openA.length" class="text-secondary m-0">{{ t('No appeals') }}</p>
    <div class="z-appeals">
        <div v-for="a in openA" :key="a.id" class="z-appeal">
          <div class="d-flex flex-wrap gap-2 align-items-baseline">
            <RouterLink class="fw-semibold" :to="`${base}/review?entry=${a.submission.id}`">{{ a.submission.title }}</RouterLink>
            <a class="text-secondary" :href="entryUrl(a.submission)" target="_blank" rel="noopener" :title="t('Open on the wiki')"><i class="ti ti-external-link"></i></a>
            <span class="text-secondary small ms-auto">{{ a.user.username }} · {{ formatDateTime(a.createdAt) }}</span>
          </div>
          <p class="mb-1 mt-1" style="white-space: pre-line">{{ a.reason }}</p>
          <div v-if="a.submission.reviews && a.submission.reviews.length" class="small text-secondary"><template v-for="(rv, i) in a.submission.reviews" :key="i">{{ i ? ' · ' : '' }}<i :class="`ti ti-${rv.decision === 'accept' ? 'check text-green' : 'x text-red'}`"></i> {{ rv.juror ? rv.juror.username : '' }}{{ rv.comment ? ': ' + rv.comment : '' }}</template></div>
            <form v-if="!over && rights[a.id] && (rights[a.id].accept || rights[a.id].uphold || rights[a.id].dismiss)" method="post" class="z-appeal-act" @submit.prevent="settle(a, 'dismiss')">
              <input v-model="responses[a.id]" class="form-control form-control-sm" name="response" maxlength="2000" :placeholder="t('Reply to the participant (optional)')">
              <button v-if="rights[a.id].accept" class="btn btn-sm btn-icon btn-success" type="button" :title="t('Accept the entry')" :aria-label="t('Accept the entry')" @click="settle(a, 'accept')"><i class="ti ti-check"></i></button>
              <button v-if="rights[a.id].uphold" class="btn btn-sm btn-icon" type="button" :title="t('Review again')" :aria-label="t('Review again')" @click="settle(a, 'uphold')"><i class="ti ti-refresh"></i></button>
              <button v-if="rights[a.id].dismiss" class="btn btn-sm btn-icon btn-outline-danger" type="submit" :title="t('Dismiss')" :aria-label="t('Dismiss')"><i class="ti ti-x"></i></button>
            </form>
        </div>
    </div>
      <details v-if="doneA.length" class="mt-3"><summary class="z-set-head">{{ t('Settled') }} · {{ formatNumber(doneA.length) }}</summary>
        <div class="z-appeals">
            <div v-for="a in doneA" :key="a.id" class="z-appeal is-done">
              <div class="d-flex flex-wrap gap-2 align-items-baseline"><RouterLink :to="`${base}/review?entry=${a.submission.id}`">{{ a.submission.title }}</RouterLink><span :class="`badge bg-${statusColor[a.status]}-lt`">{{ statusLabel(a.status) }}</span><span class="text-secondary small ms-auto">{{ a.user.username }}</span>
                <form v-if="can('deleteAnything')" method="post" @submit.prevent="act(`/appeals/${a.id}/delete`, {}, t('Delete this appeal from the log?'))"><button class="btn btn-sm btn-ghost-danger btn-icon" type="submit" :title="t('Delete')"><i class="ti ti-trash"></i></button></form>
              </div>
              <div class="small text-secondary">{{ a.reason }}</div>
              <div v-if="a.resolvedBy || a.response" class="small mt-1"><i class="ti ti-message-reply me-1"></i>{{ a.resolvedBy ? a.resolvedBy.username : '' }}{{ a.response ? ': ' + a.response : '' }}</div>
            </div>
        </div>
      </details>
    </div>
  </section>
  </template>
  <section v-if="staff" id="patrol-list" class="card z-sec">
    <div class="card-header flex-wrap gap-2"><h3 class="card-title"><i class="ti ti-list-search me-2"></i>{{ t('Articles to look at') }} <span class="badge bg-secondary-lt ms-2">{{ formatNumber(flagged.length) }}</span></h3>
      <div v-if="!over" class="card-actions"><form method="post" @submit.prevent="act('/patrol/check')"><button class="btn btn-sm btn-icon" type="submit" :title="t('Check all articles now')" :aria-label="t('Check all articles now')"><i class="ti ti-refresh"></i></button></form></div>
    </div>
    <div class="card-body py-2 border-bottom">
      <nav class="z-msg-chips z-patrol-chips" :aria-label="t('Show')">
        <RouterLink :class="show === 'all' || !FLAGS[show] ? 'is-on' : ''" :to="`${base}/patrol`"><i class="ti ti-list"></i>{{ t('All') }}<b>{{ formatNumber(flagged.length) }}</b></RouterLink>
        <template v-for="(fl, k) in FLAGS" :key="k"><RouterLink v-if="countOf(String(k))" :class="show === k ? 'is-on' : ''" :to="`${base}/patrol?show=${k}`"><i :class="`ti ti-${fl[1]} text-${fl[2]}`"></i>{{ t(fl[0]) }}<b>{{ formatNumber(countOf(String(k))) }}</b></RouterLink></template>
      </nav>
      <p v-for="x in syncSum" :key="x.kind + x.wiki" class="small text-secondary mb-0 mt-2"><i class="ti ti-refresh me-1"></i>{{ wikiLocal(x.wiki) }} · {{ t('{tool}: {there} there, {here} here', { tool: toolName(x.kind), there: formatNumber(x.tool), here: formatNumber(x.here) }) }}<template v-if="x.twice"> · {{ t('{n} pages entered twice, counted once', { n: formatNumber(x.twice) }) }}</template><template v-if="x.gone"> · {{ t('{n} no longer on {tool}', { n: formatNumber(x.gone), tool: toolName(x.kind) }) }}</template></p>
    </div>
    <div v-if="!over && shown.length" class="z-patrol-bulk">
      <label class="form-check m-0"><input class="form-check-input" type="checkbox" :checked="allPicked" :indeterminate.prop="picked.size > 0 && !allPicked" @change="pickAll"><span class="form-check-label">{{ picked.size ? t('{n} chosen', { n: formatNumber(picked.size) }) : t('Choose all') }}</span></label>
      <div v-if="picked.size" class="btn-list ms-auto">
        <button class="btn btn-sm" type="button" :disabled="busy" @click="bulk('refresh')"><i class="ti ti-refresh me-1"></i>{{ t('Update') }}</button>
        <button class="btn btn-sm" type="button" :disabled="busy" @click="bulk('seen')"><i class="ti ti-eye-check me-1"></i>{{ t('Looked at') }}</button>
        <button v-if="can('manageEvent') || can('manageAppeals')" class="btn btn-sm" type="button" :disabled="busy" @click="bulk('reopen', t('Clear their reviews and send them back to the reviewers?'))"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Review again') }}</button>
        <button v-if="can('manageEvent')" class="btn btn-sm btn-ghost-danger" type="button" :disabled="busy" @click="bulk('withdraw', t('Remove these entries from the event?'))"><i class="ti ti-circle-minus me-1"></i>{{ t('Remove') }}</button>
      </div>
    </div>
    <div v-if="!shown.length" class="card-body text-secondary"><i class="ti ti-circle-check text-green me-1"></i>{{ t('No entered article was deleted, redirected, moved or cut down.') }}</div>
    <div v-else class="list-group list-group-flush z-patrol">
            <div v-for="r in shown" :key="r.id" class="list-group-item">
              <div class="d-flex flex-wrap align-items-start gap-2">
                <input v-if="!over" class="form-check-input mt-1 flex-none" type="checkbox" :checked="picked.has(r.id)" :aria-label="r.title" @change="pick(r.id)">
                <div class="min-w-0 flex-fill">
                  <RouterLink class="fw-medium" :to="`${base}/review?entry=${r.id}`">{{ r.title }}</RouterLink>
                  <span :class="`badge bg-${statusOf(r.status).color}-lt ms-1`">{{ t(statusOf(r.status).label) }}</span>
                  <div class="small text-secondary"><span class="z-user-name">{{ r.participant.username }}</span> · {{ wikiLocal(r.wiki) }}<template v-if="r.wordCount != null"> · {{ t('{n} words', { n: formatNumber(r.wordCount) }) }}</template></div>
                  <div class="d-flex flex-wrap gap-1 mt-1">
                      <span v-for="k in r.flags" :key="k" :class="`badge bg-${(FLAGS[k] || [])[2]}-lt`"><i :class="`ti ti-${(FLAGS[k] || [])[1]} me-1`"></i>{{ t((FLAGS[k] || [k])[0]) }}<template v-if="k === 'moved' && r.watch.movedFrom">: {{ r.watch.movedFrom }} → {{ r.title }}</template><template v-if="k === 'shrunk' && r.watch.shrunk">: {{ formatNumber(r.watch.shrunk.from) }} → {{ formatNumber(r.watch.shrunk.to) }}</template><template v-if="k === 'grew' && r.watch.grew">: {{ formatNumber(r.watch.grew.from) }} → {{ formatNumber(r.watch.grew.to) }}</template></span>
                    <span v-if="r.votes && r.votes.length" class="z-votes" :title="t('Who decided what')"><span v-for="(v, i) in r.votes" :key="i" :class="v.decision === 'accept' ? 'is-yes' : 'is-no'"><i :class="`ti ti-${v.decision === 'accept' ? 'check' : 'x'}`"></i>{{ v.juror ? v.juror.username : '?' }}<template v-if="r.gap"> <b>{{ formatNumber(v.points) }}</b></template></span></span>
                  </div>
                  <div v-if="r.flags.includes('synced')" class="small text-secondary mt-1"><i class="ti ti-info-circle me-1"></i>{{ r.why === 'gone' ? t('Removed on the tool, so removed here too.') : t('The same article was entered twice; one entry stays.') }}<RouterLink v-if="r.keptId" class="ms-1" :to="`${base}/review?entry=${r.keptId}`">{{ t('Entry that stays') }}</RouterLink></div>
                  <div v-if="r.flags.includes('split')" class="small text-purple mt-1"><i class="ti ti-bulb me-1"></i>{{ r.gap ? t('Points far apart: worth a look.') : r.status === 'under_review' ? t('A third look would settle it.') : t('Decided, but the reviewers did not agree: worth a second look.') }}</div>
                </div>
                <div class="btn-list flex-nowrap">
                  <a class="btn btn-sm btn-icon" :href="entryUrl(r)" target="_blank" rel="noopener" :title="t('Open on the wiki')" :aria-label="t('Open on the wiki')"><i class="ti ti-world"></i></a>
                  <a v-if="r.flags.includes('shrunk') && r.revId" class="btn btn-sm btn-icon" :href="`${wikiBase(r)}/w/index.php?diff=cur&oldid=${r.revId}`" target="_blank" rel="noopener" :title="t('Changes since the reviewed revision')" :aria-label="t('Changes since the reviewed revision')"><i class="ti ti-file-diff"></i></a>
                  <a v-if="r.flags.includes('deleted')" class="btn btn-sm btn-icon" :href="`${wikiBase(r)}/w/index.php?title=Special:Log&type=delete&page=${encodeURIComponent(r.title)}`" target="_blank" rel="noopener" :title="t('Deletion log')" :aria-label="t('Deletion log')"><i class="ti ti-list-search"></i></a>
                  <template v-if="!over">
                  <button v-if="!(r.flags.length === 1 && r.flags[0] === 'split' && r.status === 'under_review')" class="btn btn-sm" type="button" :title="t('Looked at')" @click="rowAct(r, 'seen', '', seenFlag(r))"><i class="ti ti-eye-check me-1"></i>{{ t('Looked at') }}</button>
                  <div v-if="r.status !== 'withdrawn'" class="dropdown">
                    <button class="btn btn-sm btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots-vertical"></i></button>
                    <div class="dropdown-menu dropdown-menu-end">
                      <button v-if="!r.flags.includes('deleted')" class="dropdown-item" type="button" @click="rowAct(r, 'refresh')"><i class="ti ti-refresh me-2"></i>{{ t('Update') }}</button>
                      <button v-if="(can('manageEvent') || can('manageAppeals')) && ['approved', 'rejected', 'disqualified'].includes(r.status)" class="dropdown-item" type="button" @click="rowAct(r, 'reopen', t('Clear its reviews and send it back to the reviewers?'))"><i class="ti ti-arrow-back-up me-2"></i>{{ t('Review again') }}</button>
                      <button v-if="can('manageEvent')" class="dropdown-item text-danger" type="button" @click="rowAct(r, 'withdraw', t('Remove this entry from the event?'))"><i class="ti ti-circle-minus me-2"></i>{{ t('Remove') }}</button>
                    </div>
                  </div>
                  </template>
                </div>
              </div>
            </div>
    </div>
  </section>
  <section v-if="staff" class="card z-sec">
    <div class="card-header flex-wrap gap-2"><h3 class="card-title"><i class="ti ti-copy me-2"></i>{{ t('Similar texts') }}</h3>
      <div class="card-actions"><button class="btn btn-sm" type="button" :disabled="sim.busy" @click="checkSimilar"><i :class="`ti ti-${sim.busy ? 'loader-2 z-spin' : 'search'} me-1`"></i>{{ sim.data ? t('Check again') : t('Check') }}</button></div>
    </div>
    <div v-if="!sim.data" class="card-body text-secondary small">{{ t('Compares the newest {n} entries with each other and lists pairs by different people that share much of their text. It is a hint to look closer, not proof.', { n: formatNumber(200) }) }}</div>
    <template v-else>
      <div class="card-body text-secondary small py-2 border-bottom">{{ t('{n} texts compared.', { n: formatNumber(sim.data.checked) }) }}</div>
      <div v-if="!sim.data.pairs.length" class="card-body text-secondary">{{ t('No pairs share much of their text.') }}</div>
      <div v-else class="list-group list-group-flush">
        <div v-for="(p, i) in sim.data.pairs" :key="i" class="list-group-item z-sim-row">
          <span class="badge bg-orange-lt z-sim-pct">{{ formatNumber(p.share) }}%</span>
          <span class="z-sim-two">
            <span><a :href="p.a.url" target="_blank" rel="noopener">{{ p.a.title }}</a><span v-if="p.a.by" class="text-secondary"> · {{ p.a.by }}</span></span>
            <span><a :href="p.b.url" target="_blank" rel="noopener">{{ p.b.title }}</a><span v-if="p.b.by" class="text-secondary"> · {{ p.b.by }}</span></span>
          </span>
        </div>
      </div>
    </template>
  </section>
</div>
</template>
</div></div>
</template>
