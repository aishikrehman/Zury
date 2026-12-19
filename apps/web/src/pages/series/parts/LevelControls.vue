<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '@/lib/api';
import { shell } from '@/lib/shell';
import { submitter } from '@/pages/admin/kit';
import { t, tn } from '../srcKit';

const props = defineProps<{ kind: 'series' | 'edition'; apiBase: string; pageBase: string }>();
const box = ref<HTMLElement | null>(null);
const d = ref<any>(null);
const failed = ref(false);

const STATES: [string, string, string][] = [
  ['running', 'player-play', 'Running'], ['upcoming', 'calendar-time', 'Upcoming'], ['closing', 'hourglass', 'Reviewing'],
  ['finished', 'flag-check', 'Finished'], ['archived', 'archive', 'Archived'], ['cancelled', 'ban', 'Cancelled'], ['draft', 'pencil', 'Draft'],
];

async function load() {
  failed.value = false;
  try { d.value = await api(`/api${props.apiBase}/controls`); } catch { failed.value = true; }
}
const onSubmit = submitter(async (r) => { if (r && r.ok !== false) await load(); });
const onShow = () => { void load(); };
onMounted(() => { box.value?.addEventListener('show.bs.modal', onShow); });
onBeforeUnmount(() => { box.value?.removeEventListener('show.bs.modal', onShow); });
</script>

<template>
  <div ref="box" class="modal fade" id="level-controls" tabindex="-1" aria-labelledby="level-controls-title" aria-hidden="true">
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content">
        <div class="modal-header"><h3 class="modal-title" id="level-controls-title"><i class="ti ti-adjustments me-2"></i>{{ kind === 'series' ? t('Manage the series') : t('Manage the edition') }}</h3><button type="button" class="btn-close" data-bs-dismiss="modal" :aria-label="t('Close')"></button></div>
        <div class="modal-body" @submit="onSubmit">
          <p v-if="failed" class="text-danger mb-0">{{ t('Could not load. Try again.') }}</p>
          <div v-else-if="!d" class="z-lc-wait"><span class="spinner-border spinner-border-sm"></span></div>
          <template v-else>
            <section class="z-mg-sec">
              <h4 class="z-mg-title"><i class="ti ti-timeline"></i>{{ t('Status') }}</h4>
              <p class="text-secondary small mb-2">{{ tn('{n} event', '{n} events', d.events) }}<template v-if="d.archived"> · {{ t('Archived') }}</template></p>
              <ul class="z-lc-states">
                <template v-for="[k, ic, lb] in STATES" :key="k"><li v-if="d.status[k]" :class="`is-${k}`"><i :class="`ti ti-${ic}`"></i><b>{{ text(d.status[k]) }}</b><span>{{ t(lb) }}</span></li></template>
              </ul>
            </section>
            <section v-if="d.sync.total" class="z-mg-sec">
              <h4 class="z-mg-title"><i class="ti ti-link"></i>{{ t('Feather and Fountain') }}</h4>
              <p class="text-secondary small mb-2">{{ tn('{n} linked wiki', '{n} linked wikis', d.sync.total) }} · {{ d.sync.on === d.sync.total ? t('Syncing every hour') : d.sync.on ? t('{n} sync every hour', { n: text(d.sync.on) }) : t('Updated only when you ask') }}</p>
              <div class="z-life-actions">
                <form method="post" :action="`${apiBase}/controls/sync`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-refresh me-1"></i>{{ t('Update now') }}</button></form>
                <form v-if="d.sync.on < d.sync.total" method="post" :action="`${apiBase}/controls/auto-on`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-clock-hour-4 me-1"></i>{{ t('Update every hour') }}</button></form>
                <form v-if="d.sync.on" method="post" :action="`${apiBase}/controls/auto-off`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-hand-click me-1"></i>{{ t('Update only when asked') }}</button></form>
              </div>
            </section>
            <section v-if="d.results.publish || d.results.hide || d.results.lock || d.results.reopen" class="z-mg-sec">
              <h4 class="z-mg-title"><i class="ti ti-trophy"></i>{{ t('Reviews and results') }}</h4>
              <p class="text-secondary small mb-2">{{ t('Results are out in {n} of {all} events.', { n: text(d.results.out), all: text(d.events) }) }}</p>
              <div class="z-life-actions">
                <form v-if="d.results.publish" method="post" :action="`${apiBase}/controls/publish`" :data-confirm="t('Publish the results of {n} finished events?', { n: text(d.results.publish) })"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn btn-success" type="submit"><i class="ti ti-trophy me-1"></i>{{ t('Publish results') }} <span class="z-lc-n">{{ text(d.results.publish) }}</span></button></form>
                <form v-if="d.results.lock" method="post" :action="`${apiBase}/controls/lock`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-lock me-1"></i>{{ t('Lock reviews') }} <span class="z-lc-n">{{ text(d.results.lock) }}</span></button></form>
                <form v-if="d.results.reopen" method="post" :action="`${apiBase}/controls/reopen`" :data-confirm="t('Reopen reviews? Reviewers can change and add reviews again.')"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-lock-open me-1"></i>{{ t('Reopen reviews') }} <span class="z-lc-n">{{ text(d.results.reopen) }}</span></button></form>
                <form v-if="d.results.hide" method="post" :action="`${apiBase}/controls/hide`" :data-confirm="t('Hide the results of {n} events again?', { n: text(d.results.hide) })"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-eye-off me-1"></i>{{ t('Hide results') }} <span class="z-lc-n">{{ text(d.results.hide) }}</span></button></form>
              </div>
            </section>
            <details class="z-life-danger"><summary><i class="ti ti-alert-triangle me-1"></i>{{ t('Copy, archive or delete') }}</summary>
              <a class="btn btn-sm mt-2" :href="`${pageBase}/settings#end`"><i class="ti ti-database me-1"></i>{{ t('Open Database') }}</a>
            </details>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { text as shellText } from '@/lib/shell';
const text = (n: unknown) => shellText.value.formatNumber(n);
</script>

<style scoped>
.z-lc-wait { display: flex; justify-content: center; padding: 1.5rem 0; }
.z-lc-states { display: flex; flex-wrap: wrap; gap: .4rem; margin: 0; padding: 0; list-style: none; }
.z-lc-states li { --c: var(--z-fg-muted, #6b7280); display: inline-flex; align-items: center; gap: .3rem; padding: .3rem .6rem; border: 1px solid color-mix(in srgb, var(--c) 35%, transparent); border-radius: 6px; background: color-mix(in srgb, var(--c) 7%, transparent); font-size: .8rem; }
.z-lc-states li > .ti { color: var(--c); }
.z-lc-states li > span { color: var(--z-fg-muted, #6b7280); }
.z-lc-states li.is-running { --c: var(--z-wg); }
.z-lc-states li.is-upcoming { --c: var(--z-wb); }
.z-lc-states li.is-closing { --c: #d97706; }
.z-lc-states li.is-finished { --c: var(--z-fg, #1f1f1f); }
.z-lc-states li.is-cancelled { --c: var(--z-wr); }
.z-lc-n { display: inline-block; min-width: 1.3rem; margin-inline-start: .25rem; padding: 0 .35rem; border-radius: 4px; background: color-mix(in srgb, currentColor 14%, transparent); font-size: .75rem; }
</style>
