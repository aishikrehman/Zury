<!-- Who reviews which entry: assignment on or off, sharing entries out, each reviewer's load, the waiting
     entries with their reviewers, and conflicts of interest. Every form answers in place and the page reads itself again. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, nextTick, onMounted } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { entryUrl } from '@/lib/entries';
import SpotArt from '@/components/SpotArt.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { submitter, apiFor, post, sayReply } from '@/components/event/orgPost';
import { initPickers } from '@/components/event/orgFormScripts';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const coiWhen = (d: unknown) => text.value.formatDateTime(d);
const d = ref<any | null>(null);
const gen = ref(0);
const failed = ref('');
const box = ref<HTMLElement | null>(null);
const base = props.event.base as string;

const needs = (e: any) => d.value.overview.required - e.assignees.length;
const pct = (j: any) => (j.assigned ? Math.round((j.reviewed / j.assigned) * 100) : 0);
const inactive = (j: any) => j.remaining && (!j.lastAt || Date.now() - new Date(j.lastAt).getTime() > 7 * 864e5);
// Reviewers who could still take this entry: not on it yet, and reviewing its wiki.
const free = (e: any) => { const on = e.assignees.map((a: any) => a.jurorId); return d.value.overview.jurors.filter((j: any) => !on.includes(j.id) && (j.wikis.includes('') || j.wikis.includes(e.wiki))); };

async function load() {
  try {
    d.value = await api(apiFor(props.event as any, '/org/assignments'));
    gen.value += 1;
    await nextTick();
    if (box.value) initPickers(box.value);
  } catch (e) { failed.value = e instanceof ApiError ? e.message : 'Could not load.'; }
}
// Sharing out, rebalancing and reassigning first answer with a preview (nothing saved yet); Confirm sends the
// preview's token back and the same plan is saved. If things changed meanwhile, the new preview comes instead.
const pv = ref<any | null>(null);
const pvBox = ref<HTMLElement | null>(null);
const pvBusy = ref(false);
const REASONS: Record<string, string> = {
  noReviewers: 'No reviewer for this wiki',
  notInRound: "No reviewer of this wiki is on this round's jury",
  own: 'Own entry',
  conflict: 'Conflict of interest',
  taken: 'The others already have it or reviewed it',
  excluded: 'The others are inactive or late',
  busy: 'The others are busy now',
  full: 'Everyone has reached their limit',
  tooFew: 'Not enough reviewers for the reviews needed',
};
const PV_TITLE: Record<string, string> = { distribute: 'Preview: share out', rebalance: 'Preview: rebalance', reassign: 'Preview: from the inactive', overdue: 'Preview: overdue entries' };
// An entry's overdue assignment (one not reviewed past its due time), which can go to another reviewer.
const late = (e: any) => e.assignees.find((a: any) => a.overdue);
const overdueAll = () => d.value.overview.jurors.reduce((n: number, j: any) => n + (j.overdue || 0), 0);
const busyTitle = (b: any) => (b && b.until ? t('Busy until {when}', { when: text.value.formatDate(b.until) }) : t('Busy now'));
async function showPreview(p: any) {
  pv.value = p;
  // A menu the preview came from closes.
  box.value?.querySelectorAll<HTMLElement>('.dropdown-menu.show').forEach((m) => m.parentElement?.querySelector<HTMLElement>('[data-bs-toggle="dropdown"]')?.click());
  await nextTick();
  pvBox.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
async function confirmPreview() {
  if (!pv.value || pvBusy.value) return;
  pvBusy.value = true;
  const r = await post(props.event as any, pv.value.action, new URLSearchParams({ ...pv.value.fields, token: pv.value.token }));
  pvBusy.value = false;
  sayReply(r);
  if (r.preview) { await showPreview(r.preview); return; }
  if (r.ok === false) return;
  pv.value = null;
  await load();
}
const onSubmit = submitter(() => props.event as any, (r) => (r.preview ? showPreview(r.preview) : load()));
onMounted(() => { setTitle(`Assignments — ${props.event.contest.title}`); void load(); });
</script>

<template>
  <div class="page-body"><div class="container-xl" ref="box" @submit="onSubmit">
  <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>
  <template v-if="d">
  <ul v-if="d.peopleTabs" class="nav nav-pills mb-3">
    <li class="nav-item"><a class="nav-link" :href="`${base}/participants`"><i class="ti ti-users me-1"></i>{{ t('People') }}</a></li>
    <li class="nav-item"><a class="nav-link active" :href="`${base}/assignments`"><i class="ti ti-arrows-split me-1"></i>{{ t('Assignments') }}</a></li>
  </ul>

  <div v-if="!d.assignedMode && d.openAssignments" class="alert alert-warning d-flex flex-wrap align-items-center gap-2">
    <i class="ti ti-alert-triangle"></i>
    <span class="me-auto">{{ t('{n} entries are handed out, but any reviewer can still review them.', { n: d.openAssignments }) }}</span>
    <form v-if="!d.wikiScope" method="post" :action="`${base}/assignments/mode`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn btn-sm btn-primary" type="submit" name="mode" value="assigned"><i class="ti ti-lock me-1"></i>{{ t('Turn assignment on') }}</button></form>
  </div>
  <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
    <div>
      <div class="h3 m-0">{{ t('Assignments') }}</div>
      <div class="text-secondary small">{{ tn('{n} review needed per entry', '{n} reviews needed per entry', d.overview.required) }}</div>
    </div>
    <!-- Who reviews which entry: anyone (assignment off), or only those given it (by hand, or shared out
         equally as entries come). The same setting as in Configuration. -->
    <form v-if="!d.wikiScope" method="post" :action="`${base}/assignments/mode`" class="z-seg z-assign-mode" role="group" :aria-label="t('Who reviews which entry')">
      <input type="hidden" name="_csrf" :value="shell.csrfToken">
      <button type="submit" name="mode" value="open" :class="d.assignMode === 'open' ? 'is-on' : ''" :title="t('Any reviewer of the wiki')" :data-confirm="d.assignMode !== 'open' && d.openAssignments ? t('Turn assignment off? {n} assignments not yet reviewed will be cancelled.', { n: d.openAssignments }) : undefined"><i class="ti ti-users"></i>{{ t('Anyone') }}</button>
      <button type="submit" name="mode" value="assigned" :class="d.assignMode === 'assigned' ? 'is-on' : ''" :title="t('Only assigned reviewers')"><i class="ti ti-hand-finger"></i>{{ t('By hand') }}</button>
      <button type="submit" name="mode" value="equal" :class="['equal', 'fixed'].includes(d.assignMode) ? 'is-on' : ''" :title="t('Shared out equally, automatically')"><i class="ti ti-arrows-split"></i>{{ t('Automatic') }}</button>
    </form>
    <!-- Rebalance: proportional, equal, or only the entries of reviewers who have not reviewed for some days. -->
    <div class="dropdown ms-auto">
      <button class="btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" aria-expanded="false" :disabled="d.overview.jurors.length <= 1" :title="t('Rebalance')"><i class="ti ti-scale me-1"></i>{{ t('Rebalance') }}<i class="ti ti-chevron-down ms-1"></i></button>
      <div class="dropdown-menu dropdown-menu-end">
        <form method="post" :action="`${base}/assignments/rebalance`">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <button class="dropdown-item z-rebal" type="submit" name="mode" value="share"><i class="ti ti-chart-pie"></i><span><b>{{ t('Proportional') }}</b><small>{{ t('Whoever has reviewed more gets fewer') }}</small></span></button>
          <button class="dropdown-item z-rebal" type="submit" name="mode" value="equal"><i class="ti ti-equal"></i><span><b>{{ t('Equally') }}</b><small>{{ t('The waiting entries split evenly') }}</small></span></button>
        </form>
        <div class="dropdown-divider"></div>
        <form method="post" :action="`${base}/assignments/reassign`" class="z-rebal z-rebal-idle">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <i class="ti ti-user-share"></i>
          <span><b>{{ t('From the inactive') }}</b><small><label for="inactive-days">{{ t('No review for') }}</label> <input class="form-control form-control-sm" type="number" min="1" max="90" id="inactive-days" name="days" value="7"> {{ t('days') }}</small></span>
          <button class="btn btn-sm btn-primary" type="submit" :title="t('Reassign')" :aria-label="t('Reassign')"><i class="ti ti-arrow-right"></i></button>
        </form>
        <template v-if="d.overview.dueDays">
          <div class="dropdown-divider"></div>
          <form method="post" :action="`${base}/assignments/overdue`">
            <input type="hidden" name="_csrf" :value="shell.csrfToken">
            <button class="dropdown-item z-rebal" type="submit" :disabled="!overdueAll()"><i class="ti ti-alarm"></i><span><b>{{ t('Overdue entries to others') }}</b><small>{{ t('{n} overdue now', { n: overdueAll() }) }}</small></span></button>
          </form>
        </template>
      </div>
    </div>
    <form method="post" :action="`${base}/assignments/distribute`">
      <input type="hidden" name="_csrf" :value="shell.csrfToken">
      <button class="btn btn-primary" type="submit" :disabled="!(d.overview.unassigned && d.overview.jurors.length)"><i class="ti ti-arrows-split me-1"></i>{{ t('Share out {n} entries', { n: d.overview.unassigned }) }}</button>
    </form>
  </div>

  <!-- The preview: who would get how many, which entries would still lack reviewers and why, and the
       conflicts of interest that kept entries from someone. Nothing is saved until Confirm. -->
  <div v-if="pv" ref="pvBox" class="card mb-3" id="assign-preview">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-eye me-2"></i>{{ t(PV_TITLE[pv.kind]) }}</h3>
    </div>
    <div class="card-body">
      <div class="mb-2">
        <template v-if="pv.kind === 'distribute'">{{ t('{n} assignments would be made.', { n: pv.given }) }}</template>
        <template v-else-if="pv.kind === 'rebalance'">{{ t('{b} unreviewed assignments taken back and {n} made; {m} entries change hands.', { b: pv.taken, n: pv.given, m: pv.moved }) }}</template>
        <template v-else-if="pv.kind === 'overdue'">{{ t('{b} overdue entries taken from {names}; {n} given to the others.', { b: pv.taken, names: pv.inactive.join(', '), n: pv.given }) }}</template>
        <template v-else>{{ t('{b} entries taken from {names}; {n} given to the others.', { b: pv.taken, names: pv.inactive.join(', '), n: pv.given }) }}</template>
      </div>
      <div v-if="pv.turnOn" class="text-secondary small mb-2"><i class="ti ti-lock me-1"></i>{{ t('Assignment will be turned on: each reviewer will see only their own entries.') }}</div>
      <div v-if="pv.banned" class="text-secondary small mb-2"><i class="ti ti-ban me-1"></i>{{ t('{n} entries of people banned from the event are left out.', { n: pv.banned }) }}</div>
    </div>
    <div class="table-responsive">
      <table class="table table-vcenter card-table">
        <thead><tr><th>{{ t('Reviewer') }}</th><th class="text-end">{{ t('Gets') }}</th><th v-if="pv.taken" class="text-end">{{ t('Taken back') }}</th><th v-if="pv.many">{{ t('By wiki') }}</th></tr></thead>
        <tbody>
          <tr v-if="!pv.jurors.length"><td :colspan="2 + (pv.taken ? 1 : 0) + (pv.many ? 1 : 0)" class="text-secondary">{{ t('No reviewers yet') }}</td></tr>
          <tr v-for="j in pv.jurors" :key="j.id">
            <td>{{ j.username }} <span v-if="j.busy" class="badge bg-orange-lt">{{ t('Busy now') }}</span></td>
            <td class="text-end fw-bold">{{ j.given }}</td>
            <td v-if="pv.taken" class="text-end text-secondary">{{ j.back }}</td>
            <td v-if="pv.many"><div class="d-flex flex-wrap gap-1"><span v-for="w in j.wikis" :key="w.wiki" class="badge bg-blue-lt">{{ w.wikiText }} · {{ w.n }}</span></div></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="pv.unfilled" class="card-body border-top">
      <div class="fw-bold mb-2"><i class="ti ti-alert-triangle text-warning me-1"></i>{{ t('{n} entries would still lack reviewers', { n: pv.unfilled }) }}</div>
      <div class="d-flex flex-wrap gap-1 mb-2"><span v-for="r in pv.reasons" :key="r.key" class="badge bg-yellow-lt">{{ t(REASONS[r.key] || r.key) }} · {{ r.n }}</span></div>
      <div class="table-responsive">
        <table class="table table-sm table-vcenter mb-0">
          <thead><tr><th>{{ t('Entry') }}</th><th>{{ t('Participant') }}</th><th class="text-end">{{ t('Missing') }}</th><th>{{ t('Why') }}</th></tr></thead>
          <tbody>
            <tr v-for="e in pv.short" :key="e.id">
              <td><a :href="entryUrl(e)" target="_blank" rel="noopener">{{ e.title }}</a><div v-if="pv.many" class="text-secondary small">{{ e.wikiText }}</div></td>
              <td class="text-secondary">{{ e.participant }}</td>
              <td class="text-end">{{ e.missing }}</td>
              <td class="text-secondary small">{{ t(REASONS[e.reason] || e.reason) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="pv.unfilled > pv.short.length" class="text-secondary small mt-1">{{ t('Showing the first {n}.', { n: pv.short.length }) }}</div>
    </div>
    <div v-if="pv.conflicts.length" class="card-body border-top">
      <div class="fw-bold mb-2"><i class="ti ti-user-x me-1"></i>{{ t('Conflicts of interest that kept entries away') }}</div>
      <div class="list-group list-group-flush">
        <div v-for="c in pv.conflicts" :key="`${c.juror}>${c.participant}`" class="list-group-item d-flex flex-wrap align-items-center gap-2 px-0">
          <span class="z-user-name">{{ c.juror }}</span><i class="ti ti-arrow-narrow-right text-secondary"></i><span class="z-user-name">{{ c.participant }}</span>
          <span class="ms-auto text-secondary small">{{ tn('{n} entry', '{n} entries', c.entries) }}</span>
        </div>
      </div>
    </div>
    <div class="card-footer d-flex flex-wrap justify-content-end gap-2">
      <button class="btn" type="button" @click="pv = null"><i class="ti ti-x me-1"></i>{{ t('Cancel') }}</button>
      <button class="btn btn-primary" type="button" :disabled="pvBusy || !(pv.given || pv.taken)" @click="confirmPreview"><i class="ti ti-check me-1"></i>{{ t('Confirm') }}</button>
    </div>
  </div>

  <div class="row row-cards mb-3">
    <div v-if="!d.overview.jurors.length" class="col-12"><div class="card"><div class="empty">
      <div class="empty-img"><SpotArt kind="people" /></div>
      <p class="empty-title">{{ t('No reviewers yet') }}</p>
      <p class="empty-subtitle text-secondary">{{ t('Add reviewers on the People page first.') }}</p>
    </div></div></div>
    <div v-for="j in d.overview.jurors" :key="`${gen}-${j.id}`" class="col-sm-6 col-lg-4 col-xl-3">
      <div class="card card-sm h-100">
        <div class="card-body">
          <div class="d-flex align-items-center mb-2">
            <UserAvatar class="z-avatar me-2" :name="j.username" :url="j.avatarUrl" />
            <div class="min-w-0">
              <div class="fw-bold text-truncate">{{ j.username }}<template v-if="inactive(j)"> <span class="badge bg-yellow-lt" :title="j.lastAt ? t('Last review {when}', { when: text.formatDate(j.lastAt) }) : t('No review yet')">{{ t('Inactive') }}</span></template><template v-if="j.busy"> <span class="badge bg-orange-lt" :title="busyTitle(j.busy)">{{ t('Busy now') }}</span></template></div>
              <div v-if="d.many" class="text-secondary small text-truncate">{{ j.wikiText === null ? t('Whole event') : j.wikiText }}</div>
            </div>
          </div>
          <div class="d-flex justify-content-between small mb-1">
            <span>{{ t('{a} of {b}', { a: j.reviewed, b: j.assigned }) }}</span>
            <span class="text-secondary"><span v-if="j.overdue" class="text-red fw-bold me-2"><i class="ti ti-alarm"></i> {{ t('{n} overdue', { n: j.overdue }) }}</span>{{ t('{n} left', { n: j.remaining }) }}</span>
          </div>
          <div class="progress"><div class="progress-bar" :style="`width: ${pct(j)}%`"></div></div>
        </div>
        <div v-if="j.remaining" class="card-footer py-2">
          <form method="post" :action="`${base}/assignments/release/${j.id}`">
            <input type="hidden" name="_csrf" :value="shell.csrfToken">
            <button class="btn btn-sm btn-ghost-danger w-100" type="submit"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Take back unreviewed entries') }}</button>
          </form>
        </div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-list-check me-2"></i>{{ t('Entries waiting for the reviewers') }}</h3>
      <div class="card-actions"><span :class="`badge bg-${d.overview.unassigned ? 'yellow' : 'green'}-lt`">{{ t('{n} need reviewers', { n: d.overview.unassigned }) }}</span></div>
    </div>
    <div class="table-responsive">
      <table class="table table-vcenter card-table">
        <thead><tr><th>{{ t('Entry') }}</th><th>{{ t('Participant') }}</th><th>{{ t('Reviewers') }}</th><th class="w-1"></th></tr></thead>
        <tbody>
          <tr v-if="!d.overview.entries.length"><td colspan="4" class="text-secondary">{{ t('Nothing is waiting for the reviewers.') }}</td></tr>
          <tr v-for="e in d.overview.entries" :key="`${gen}-${e.id}`">
            <td>
              <a :href="entryUrl(e)" target="_blank" rel="noopener">{{ e.title }}</a>
              <div v-if="d.many" class="text-secondary small">{{ e.wikiText }}</div>
            </td>
            <td class="text-secondary">{{ e.participant.username }}</td>
            <td>
              <div class="d-flex flex-wrap gap-1 align-items-center">
                <span v-for="a in e.assignees" :key="a.id" :class="`badge bg-${a.done ? 'green' : a.overdue ? 'red' : 'blue'}-lt`" :title="a.dueAt ? `${a.overdue ? t('Overdue') : t('Due')}: ${text.formatDate(a.dueAt)}` : undefined">
                  <i v-if="a.overdue" class="ti ti-alarm" :aria-label="t('Overdue')"></i>{{ a.username }}
                  <form v-if="!a.done" method="post" :action="`${base}/assignments/${a.id}/remove`" class="d-inline">
                    <input type="hidden" name="_csrf" :value="shell.csrfToken">
                    <button class="z-pill-x" type="submit" :aria-label="`${t('Remove')} ${a.username}`" :title="t('Remove')"><i class="ti ti-x"></i></button>
                  </form>
                </span>
                <span v-if="needs(e) > 0" class="badge bg-yellow-lt">{{ t('{n} more needed', { n: needs(e) }) }}</span>
              </div>
            </td>
            <td>
              <!-- With an overdue reviewer, the entry goes from them to the one chosen; else the one chosen is added. -->
              <form v-if="free(e).length && late(e)" method="post" :action="`${base}/assignments/${late(e).id}/move`" class="z-assign-pick">
                <input type="hidden" name="_csrf" :value="shell.csrfToken">
                <select name="jurorId" class="form-select form-select-sm" :aria-label="t('Give to another reviewer')">
                  <option v-for="j in free(e)" :key="j.id" :value="j.id">{{ j.username }}</option>
                </select>
                <button class="btn btn-sm btn-outline-danger" type="submit" :title="t('Take the entry from {name} and give it to another reviewer', { name: late(e).username })"><i class="ti ti-user-share"></i><span class="visually-hidden">{{ t('Give to another reviewer') }}</span></button>
              </form>
              <form v-else-if="free(e).length" method="post" :action="`${base}/assignments/add`" class="z-assign-pick">
                <input type="hidden" name="_csrf" :value="shell.csrfToken">
                <input type="hidden" name="submissionId" :value="e.id">
                <select name="jurorId" class="form-select form-select-sm" :aria-label="t('Reviewer')">
                  <option v-for="j in free(e)" :key="j.id" :value="j.id">{{ j.username }}</option>
                </select>
                <button class="btn btn-sm" type="submit"><i class="ti ti-plus"></i><span class="visually-hidden">{{ t('Assign') }}</span></button>
              </form>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- Conflicts of interest: a reviewer never gets, nor sees in the queue, this participant's entries. -->
  <div :key="`coi${gen}`" class="card mt-3" id="conflicts">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-user-x me-2"></i>{{ t('Conflicts of interest') }}</h3></div>
    <div class="card-body">
      <form method="post" :action="`${base}/assignments/conflicts`" class="row g-2 align-items-end mb-2">
        <input type="hidden" name="_csrf" :value="shell.csrfToken">
        <div class="col-sm-5"><label class="form-label" for="coi-j">{{ t('Reviewer') }}</label><select class="form-select" id="coi-j" name="juror" required><option value=""></option><option v-for="j in d.overview.jurors" :key="j.id" :value="j.username">{{ j.username }}</option></select></div>
        <div class="col-sm-5"><label class="form-label" for="coi-p">{{ t('Must not review') }}</label><select class="form-select" id="coi-p" name="participant" required data-picker="user" :placeholder="t('Search Wikimedia users…')"></select></div>
        <div class="col-sm-2"><button class="btn btn-primary w-100" type="submit">{{ t('Add') }}</button></div>
      </form>
      <div v-if="!d.conflicts.length" class="text-secondary small">{{ t('None yet.') }}</div>
      <div v-else class="list-group list-group-flush">
        <div v-for="c in d.conflicts" :key="c.id" class="list-group-item d-flex flex-wrap align-items-center gap-2 px-0"><span class="z-user-name">{{ c.juror }}</span><i class="ti ti-arrow-narrow-right text-secondary"></i><span class="z-user-name">{{ c.participant }}</span><span v-if="c.self" class="small text-secondary text-break"><i class="ti ti-user-x me-1"></i>{{ t('Declared by the reviewer') }}<template v-if="c.reason">: {{ c.reason }}</template><template v-if="c.at"> · {{ coiWhen(c.at) }}</template></span>
          <form method="post" :action="`${base}/assignments/conflicts/${c.id}/remove`" class="ms-auto"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn btn-sm btn-ghost-danger" type="submit" :aria-label="t('Remove')"><i class="ti ti-x"></i></button></form></div>
      </div>
      <div class="text-secondary small mt-2"><i class="ti ti-info-circle me-1"></i>{{ t('People banned from the event are left out too: their waiting entries leave the review queue; decisions already made stay.') }}</div>
    </div>
  </div>
  </template>
</div></div>
</template>
