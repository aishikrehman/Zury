<!-- Every control of an event in one place: its life (publish, pause, results, archive, cancel), its links to
     Feather and Fountain, and moving or deleting it. Opened from the header's "Manage" button.
     (The model comes from /api/events/:id/head.) -->
<script setup lang="ts">
import { text, shell } from '@/lib/shell';
import { th, escapeHtml } from '@/lib/html';
import { installOrgForms } from '@/components/event/orgPost';

// This window's forms (and the header's) go to the API in place; see orgPost.ts.
installOrgForms();

export interface ControlsModel {
  base: string;
  status: string;
  steps: { label: string; icon: string; state: string }[];
  actions: { action: string; icon: string; label: string; cls: string; confirm: string | null }[];
  results: { out: boolean } | null;
  sources: { key: 'feather' | 'fountain'; name: string; linked: boolean; auto: boolean; track: boolean; url: string; code: string; wiki: string | null; synced: string | null; action: string }[];
  tz: string;
  page: string;
  canDelete: boolean;
  slug: string;
}
defineProps<{ controls: ControlsModel; checks?: { key: string; icon: string; label: string; ok: boolean; href: string }[] | null }>();

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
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
            </div>
          </section>
          <!-- Feather and Fountain, only when this event follows one. -->
          <section v-if="controls.sources.length" class="z-mg-sec">
            <h4 class="z-mg-title"><i class="ti ti-link"></i>{{ t('Feather and Fountain') }}</h4>
            <div v-for="w in controls.sources" :key="w.action" :class="`z-mg-src${w.linked ? '' : ' is-off'}`">
              <span :class="`z-evsrc z-evsrc-${w.key}${w.linked ? '' : ' z-evsrc-off'}`"><span class="z-evsrc-i"><i v-if="w.key === 'feather'" class="ti ti-feather"></i><svg v-else class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z" /><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z" /><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6" /><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4" /></svg></span>{{ w.name }}</span>
              <span class="z-mg-src-text">
                <a :href="w.url" target="_blank" rel="noopener">{{ w.code }}<template v-if="w.wiki"> · {{ w.wiki }}</template></a>
                <small>{{ w.track ? t('Tracking only') : w.auto ? t('Syncing every hour') : w.linked ? '' : t('Unlinked') }}{{ w.synced ? ' · ' + t('Updated {when}', { when: text.formatDateTime(w.synced, controls.tz) }) : '' }}</small>
              </span>
              <span class="z-mg-src-acts">
                <form v-if="!(w.key === 'feather' && w.track)" method="post" :action="`${w.action}/sync`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><button class="z-mg-ico" type="submit" :title="t('Update now')" :aria-label="t('Update now')"><i class="ti ti-refresh"></i></button></form>
                <form v-if="w.track" method="post" :action="`${w.action}/import`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><button class="z-mg-ico" type="submit" :title="t('Import')" :aria-label="t('Import')"><i class="ti ti-download"></i></button></form>
                <form v-else method="post" :action="`${w.action}/auto`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><input type="hidden" name="auto" :value="w.auto ? 'off' : 'on'"><button :class="`z-mg-ico${w.auto ? ' is-on' : ''}`" type="submit" :title="w.auto ? t('Update only when asked') : t('Update every hour')" :aria-label="w.auto ? t('Update only when asked') : t('Update every hour')"><i :class="`ti ${w.auto ? 'ti-clock-pause' : 'ti-clock-play'}`"></i></button></form>
                <form v-if="w.linked" method="post" :action="`${w.action}/unlink`" :data-confirm="t('Stop following {name}? Entries already here stay.', { name: w.name })"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" value="manage"><input type="hidden" name="page" :value="controls.page"><button class="z-mg-ico is-danger" type="submit" :title="t('Unlink')" :aria-label="t('Unlink')"><i class="ti ti-unlink"></i></button></form>
              </span>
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
