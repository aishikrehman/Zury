<!-- Every control of an event in one place: its life (publish, pause, results, archive, cancel), its links to
     Feather and Fountain, and moving or deleting it. Opened from the header's "Manage" button.
     (The model comes from /api/events/:id/head.) -->
<script setup lang="ts">
import { text, shell } from '@/lib/shell';
import { th, escapeHtml } from '@/lib/html';
import { installOrgForms } from '@/components/event/orgPost';

// This window's forms (and the header's) go to the API in place; see orgPost.ts.
installOrgForms();

// One run of a Fountain/Feather sync (newest first); by: who started it, null for the hourly run.
export interface SyncRun { at: string; kind: string; by: string | null; ok: boolean; added?: number; updated?: number; decided?: number; total?: number; error?: string; secs: number }

export interface ControlsModel {
  base: string;
  status: string;
  steps: { label: string; icon: string; state: string }[];
  actions: { action: string; icon: string; label: string; cls: string; confirm: string | null }[];
  results: { out: boolean; reviewsLocked?: boolean } | null;
  sources: { key: 'feather' | 'fountain'; name: string; linked: boolean; auto: boolean; track: boolean; url: string; code: string; wiki: string | null; synced: string | null; runs?: SyncRun[]; action: string }[];
  tz: string;
  page: string;
  canDelete: boolean;
  slug: string;
}
defineProps<{ controls: ControlsModel; checks?: { key: string; icon: string; label: string; ok: boolean; href: string }[] | null }>();

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
// What a run brought, in a few words.
const brought = (r: SyncRun) => [r.added ? t('{n} new', { n: r.added }) : '', r.updated ? t('{n} updated', { n: r.updated }) : '', r.decided ? t('{n} decided', { n: r.decided }) : ''].filter(Boolean).join(' · ') || t('No changes');
</script>

<template>
  <div class="modal fade" id="event-controls" tabindex="-1" aria-labelledby="event-controls-title" aria-hidden="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content">
        <div class="modal-header"><h3 class="modal-title" id="event-controls-title"><i class="ti ti-adjustments me-2"></i>{{ t('Manage the event') }}</h3><button type="button" class="btn-close" data-bs-dismiss="modal" :aria-label="t('Close')"></button></div>
        <div class="modal-body">
          <section v-if="checks && checks.length" class="z-mg-sec">
            <h4 class="z-mg-title"><i class="ti ti-list-check"></i>{{ t('Before the start') }}</h4>
            <ul class="z-checks">
              <li v-for="c in checks" :key="c.key" :class="c.ok ? 'is-ok' : 'is-missing'"><a :href="c.href"><i :class="`ti ti-${c.ok ? 'circle-check' : 'circle-dashed'}`"></i><i :class="`ti ti-${c.icon}`"></i><span>{{ t(c.label) }}</span></a></li>
            </ul>
          </section>
          <section class="z-mg-sec">
            <h4 class="z-mg-title"><i class="ti ti-timeline"></i>{{ t('Status') }}</h4>
            <ol class="z-life">
              <li v-for="(st, i) in controls.steps" :key="i" :class="st.state"><span><i :class="`ti ti-${st.icon}`"></i></span><b>{{ t(st.label) }}</b></li>
            </ol>
            <div v-if="controls.status === 'paused' || controls.status === 'cancelled'" :class="`alert alert-${controls.status === 'paused' ? 'warning' : 'danger'} py-2`">{{ controls.status === 'paused' ? t('The event is paused.') : t('The event is cancelled.') }}</div>
            <p v-if="controls.status === 'archived'" class="text-secondary">{{ t('Archived. Results are final.') }}</p>
            <div class="z-life-actions">
              <form v-for="a in controls.actions" :key="a.action" method="post" :action="`${controls.base}/status`" data-once :data-confirm="a.confirm ? t(a.confirm) : undefined"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="action" :value="a.action"><button type="submit" :class="`btn${a.cls ? ' btn-' + a.cls : ''}`"><i :class="`ti ti-${a.icon} me-1`"></i>{{ t(a.label) }}</button></form>
              <form v-if="controls.results" method="post" :action="`${controls.base}/results/publish`" data-once><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="published" :value="controls.results.out ? 0 : 1"><button type="submit" :class="`btn${controls.results.out ? '' : ' btn-success'}`"><i :class="`ti ti-${controls.results.out ? 'eye-off' : 'speakerphone'} me-1`"></i>{{ controls.results.out ? t('Hide results') : t('Publish results') }}</button></form>
              <form v-if="controls.results && controls.results.out" method="post" :action="`${controls.base}/reviews/lock`" data-once :data-confirm="controls.results.reviewsLocked ? t('Reopen reviews? Reviewers can change and add reviews again.') : undefined"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="open" :value="controls.results.reviewsLocked ? 1 : 0"><button type="submit" class="btn"><i :class="`ti ti-${controls.results.reviewsLocked ? 'lock-open' : 'lock'} me-1`"></i>{{ controls.results.reviewsLocked ? t('Reopen reviews') : t('Lock reviews') }}</button></form>
            </div>
          </section>
          <!-- Feather and Fountain, only when this event follows one. -->
          <section v-if="controls.sources.length" class="z-mg-sec">
            <h4 class="z-mg-title"><i class="ti ti-link"></i>{{ t('Feather and Fountain') }}</h4>
            <div v-for="w in controls.sources" :key="w.action" :class="`z-mg-src${w.linked ? '' : ' is-off'}${w.runs?.length && !w.runs[0].ok ? ' z-syncrun-failing' : ''}`">
              <span :class="`z-evsrc z-evsrc-${w.key}${w.linked ? '' : ' z-evsrc-off'}`"><span class="z-evsrc-i"><i v-if="w.key === 'feather'" class="ti ti-feather"></i><svg v-else class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z" /><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z" /><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6" /><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4" /></svg></span>{{ w.name }}</span>
              <span class="z-mg-src-text">
                <a :href="w.url" target="_blank" rel="noopener">{{ w.code }}<template v-if="w.wiki"> · {{ w.wiki }}</template></a>
                <small>{{ w.track ? t('Tracking only') : w.auto ? t('Syncing every hour') : w.linked ? '' : t('Unlinked') }}{{ w.synced && !w.runs?.length ? ' · ' + t('Updated {when}', { when: text.formatDateTime(w.synced, controls.tz) }) : '' }}</small>
              </span>
              <span class="z-mg-src-acts">
                <form v-if="!(w.key === 'feather' && w.track)" method="post" :action="`${w.action}/sync`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><button class="z-mg-ico" type="submit" :title="t('Update now')" :aria-label="t('Update now')"><i class="ti ti-refresh"></i></button></form>
                <form v-if="w.track" method="post" :action="`${w.action}/import`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><button class="z-mg-ico" type="submit" :title="t('Import')" :aria-label="t('Import')"><i class="ti ti-download"></i></button></form>
                <form v-else method="post" :action="`${w.action}/auto`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><input type="hidden" name="auto" :value="w.auto ? 'off' : 'on'"><button :class="`z-mg-ico${w.auto ? ' is-on' : ''}`" type="submit" :title="w.auto ? t('Update only when asked') : t('Update every hour')" :aria-label="w.auto ? t('Update only when asked') : t('Update every hour')"><i :class="`ti ${w.auto ? 'ti-clock-pause' : 'ti-clock-play'}`"></i></button></form>
                <form v-if="w.linked" method="post" :action="`${w.action}/unlink`" :data-confirm="t('Stop following {name}? Entries already here stay.', { name: w.name })"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><button class="z-mg-ico is-danger" type="submit" :title="t('Unlink')" :aria-label="t('Unlink')"><i class="ti ti-unlink"></i></button></form>
              </span>
              <!-- The last runs: the newest at a glance (a warning when it failed), the rest when opened. -->
              <details v-if="w.runs?.length" :class="`z-syncrun${w.runs[0].ok ? '' : ' is-bad'}`">
                <summary><i :class="`ti ti-${w.runs[0].ok ? 'circle-check' : 'alert-triangle'}`"></i><span>{{ w.runs[0].ok ? t('Last sync {when}', { when: text.formatDateTime(w.runs[0].at, controls.tz) }) : t('Last sync failed {when}', { when: text.formatDateTime(w.runs[0].at, controls.tz) }) }}</span><i class="ti ti-chevron-down z-syncrun-more"></i></summary>
                <ol>
                  <li v-for="(r, i) in w.runs" :key="i" :class="r.ok ? '' : 'is-bad'">
                    <i :class="`ti ti-${r.ok ? 'check' : 'x'}`"></i>
                    <span class="z-syncrun-when">{{ text.formatDateTime(r.at, controls.tz) }}</span>
                    <span class="z-syncrun-by" :title="r.by ? t('By hand') : t('Every hour')"><i :class="`ti ti-${r.by ? 'hand-click' : 'clock-hour-4'}`"></i>{{ r.by || t('Hourly') }}</span>
                    <span class="z-syncrun-what">{{ r.ok ? brought(r) : t(r.error || 'Failed') }}</span>
                  </li>
                </ol>
              </details>
            </div>
          </section>
          <details v-if="controls.canDelete" class="z-life-danger"><summary><i class="ti ti-alert-triangle me-1"></i>{{ t('Move or delete') }}</summary>
            <a class="btn btn-sm mt-2" :href="`${controls.base}/config#move`"><i class="ti ti-arrows-move me-1"></i>{{ t('Move into another event') }}</a>
            <form method="post" :action="`${controls.base}/delete`" class="d-flex flex-wrap align-items-end gap-2 mt-3">
              <input type="hidden" name="_csrf" :value="shell.csrfToken">
              <div class="flex-fill"><label class="form-label small" for="ec-confirm" v-html="th(t, 'Type {address} to confirm', { address: '<code>' + escapeHtml(controls.slug) + '</code>' })"></label><input class="form-control form-control-sm" id="ec-confirm" name="confirmation" autocomplete="off"></div>
              <button type="submit" class="btn btn-sm btn-danger"><i class="ti ti-trash me-1"></i>{{ t('Delete event') }}</button>
            </form>
          </details>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* A sync's last runs, under its row: one line at a glance, the list when opened. */
.z-mg-src:has(.z-syncrun) { flex-wrap: wrap; }
.z-syncrun-failing { border-color: var(--z-orange); }
.z-syncrun { flex-basis: 100%; min-width: 0; font-size: .75rem; color: var(--z-fg-muted); }
.z-syncrun summary { display: flex; align-items: center; gap: .3rem; cursor: pointer; list-style: none; }
.z-syncrun summary::-webkit-details-marker { display: none; }
.z-syncrun summary > i:first-child { color: var(--z-green); }
.z-syncrun.is-bad summary { color: var(--z-orange); font-weight: 600; }
.z-syncrun.is-bad summary > i:first-child { color: var(--z-orange); }
.z-syncrun-more { margin-inline-start: auto; transition: transform .15s; }
.z-syncrun[open] .z-syncrun-more { transform: rotate(180deg); }
.z-syncrun ol { margin: .4rem 0 0; padding: 0; list-style: none; max-height: 14rem; overflow-y: auto; }
.z-syncrun li { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .5rem; padding: .25rem 0; border-top: 1px solid var(--z-border); }
.z-syncrun li > .ti:first-child { color: var(--z-green); }
.z-syncrun li.is-bad > .ti:first-child, .z-syncrun li.is-bad .z-syncrun-what { color: var(--z-orange); }
.z-syncrun-when { color: var(--z-fg); white-space: nowrap; }
.z-syncrun-by { display: inline-flex; align-items: center; gap: .2rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.z-syncrun-what { flex-basis: 100%; padding-inline-start: 1.1rem; overflow-wrap: anywhere; }
</style>
