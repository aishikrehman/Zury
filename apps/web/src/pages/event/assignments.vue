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
import { submitter, apiFor } from '@/components/event/orgPost';
import { initPickers } from '@/components/event/orgFormScripts';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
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
const onSubmit = submitter(() => props.event as any, () => load());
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
        <form method="post" :action="`${base}/assignments/rebalance`" :data-confirm="t('Share out every waiting entry again? Reviews already given stay.')">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <button class="dropdown-item z-rebal" type="submit" name="mode" value="share"><i class="ti ti-chart-pie"></i><span><b>{{ t('Proportional') }}</b><small>{{ t('Whoever has reviewed more gets fewer') }}</small></span></button>
          <button class="dropdown-item z-rebal" type="submit" name="mode" value="equal"><i class="ti ti-equal"></i><span><b>{{ t('Equally') }}</b><small>{{ t('The waiting entries split evenly') }}</small></span></button>
        </form>
        <div class="dropdown-divider"></div>
        <form method="post" :action="`${base}/assignments/reassign`" class="z-rebal z-rebal-idle" :data-confirm="t('Reassign entries of reviewers inactive this many days?')">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <i class="ti ti-user-share"></i>
          <span><b>{{ t('From the inactive') }}</b><small><label for="inactive-days">{{ t('No review for') }}</label> <input class="form-control form-control-sm" type="number" min="1" max="90" id="inactive-days" name="days" value="7"> {{ t('days') }}</small></span>
          <button class="btn btn-sm btn-primary" type="submit" :title="t('Reassign')" :aria-label="t('Reassign')"><i class="ti ti-arrow-right"></i></button>
        </form>
      </div>
    </div>
    <form method="post" :action="`${base}/assignments/distribute`">
      <input type="hidden" name="_csrf" :value="shell.csrfToken">
      <button class="btn btn-primary" type="submit" :disabled="!(d.overview.unassigned && d.overview.jurors.length)"><i class="ti ti-arrows-split me-1"></i>{{ t('Share out {n} entries', { n: d.overview.unassigned }) }}</button>
    </form>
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
            <span class="z-avatar me-2">{{ j.username.charAt(0).toUpperCase() }}</span>
            <div class="min-w-0">
              <div class="fw-bold text-truncate">{{ j.username }}<template v-if="inactive(j)"> <span class="badge bg-yellow-lt" :title="j.lastAt ? t('Last review {when}', { when: text.formatDate(j.lastAt) }) : t('No review yet')">{{ t('Inactive') }}</span></template></div>
              <div v-if="d.many" class="text-secondary small text-truncate">{{ j.wikiText === null ? t('Whole event') : j.wikiText }}</div>
            </div>
          </div>
          <div class="d-flex justify-content-between small mb-1">
            <span>{{ t('{a} of {b}', { a: j.reviewed, b: j.assigned }) }}</span>
            <span class="text-secondary">{{ t('{n} left', { n: j.remaining }) }}</span>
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
                <span v-for="a in e.assignees" :key="a.id" :class="`badge bg-${a.done ? 'green' : 'blue'}-lt`">
                  {{ a.username }}
                  <form v-if="!a.done" method="post" :action="`${base}/assignments/${a.id}/remove`" class="d-inline">
                    <input type="hidden" name="_csrf" :value="shell.csrfToken">
                    <button class="z-pill-x" type="submit" :aria-label="`${t('Remove')} ${a.username}`" :title="t('Remove')"><i class="ti ti-x"></i></button>
                  </form>
                </span>
                <span v-if="needs(e) > 0" class="badge bg-yellow-lt">{{ t('{n} more needed', { n: needs(e) }) }}</span>
              </div>
            </td>
            <td>
              <form v-if="free(e).length" method="post" :action="`${base}/assignments/add`" class="z-assign-pick">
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
        <div v-for="c in d.conflicts" :key="c.id" class="list-group-item d-flex align-items-center gap-2 px-0"><span class="z-user-name">{{ c.juror }}</span><i class="ti ti-arrow-narrow-right text-secondary"></i><span class="z-user-name">{{ c.participant }}</span>
          <form method="post" :action="`${base}/assignments/conflicts/${c.id}/remove`" class="ms-auto"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn btn-sm btn-ghost-danger" type="submit" :aria-label="t('Remove')"><i class="ti ti-x"></i></button></form></div>
      </div>
      <div class="text-secondary small mt-2"><i class="ti ti-info-circle me-1"></i>{{ t('People banned from the event are left out too: their waiting entries leave the review queue; decisions already made stay.') }}</div>
    </div>
  </div>
  </template>
</div></div>
</template>
