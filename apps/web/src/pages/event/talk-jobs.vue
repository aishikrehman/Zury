<!-- The talk-page template queue:
     the event's texts, the counts, Dry run (what would be posted where), Queue, Run (a few posts at a time
     until nothing waits, the counts updating in place), Retry failed, and the failures. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter, apiFor, post } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const route = useRoute();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const num = (n: number) => text.value.formatNumber(n);
const base = props.event.base as string;
const d = ref<any | null>(null);
const failed = ref('');
const running = ref(false);
const dry = computed(() => !!route.query.dry);

async function load() {
  try { d.value = await api(apiFor(props.event as any, `/org/talk-jobs${dry.value ? '?dry=1' : ''}`)); } catch (e) { failed.value = e instanceof ApiError ? e.message : 'Could not load.'; }
}
// Run: a few posts at a time until nothing waits; the counts change as they go.
async function run() {
  running.value = true;
  for (let i = 0; i < 2000; i++) {
    const r: any = await post(props.event as any, '/talk-jobs/run');
    if (!r || r.ok === false) break;
    for (const k of ['waiting', 'done', 'failed']) d.value.counts[k] = r[k];
    if (!r.waiting) break;
  }
  running.value = false;
  await load();
}
const onSubmit = submitter(() => props.event as any, () => load());
onMounted(() => { setTitle(`Talk-page templates — ${props.event.contest.title}`); void load(); });
</script>

<template>
  <div class="page-body"><div class="container-xl" @submit="onSubmit">
  <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
    <div>
      <div class="h3 m-0"><i class="ti ti-message-plus me-1"></i>{{ t('Talk-page templates') }}</div>
      <div class="text-secondary small">{{ t('Posts the event’s template on entries that don’t have it yet, with your login.') }}</div>
    </div>
  </div>
  <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>
  <template v-if="d">
  <div v-if="!d.texts.talkText && !d.texts.articleText" class="card"><div class="card-body text-secondary">{{ t('Set the template for entries in the event settings first.') }} <a :href="`${base}/config#rules`">{{ t('Settings') }} →</a></div></div>
  <template v-else>
    <div class="row row-cards mb-3">
      <div class="col-md-8"><div class="card h-100"><div class="card-body">
        <div v-if="d.texts.talkText" class="mb-2"><span class="text-secondary small">{{ t('On the talk page') }}</span><pre class="z-tj-text">{{ d.texts.talkText }}</pre></div>
        <div v-if="d.texts.articleText"><span class="text-secondary small">{{ t('In the article') }}</span><pre class="z-tj-text">{{ d.texts.articleText }}</pre></div>
      </div></div></div>
      <div class="col-md-4"><div class="card h-100"><div class="card-body">
        <div class="z-tj-counts">
          <div><b>{{ num(d.counts.waiting) }}</b><span>{{ t('Waiting') }}</span></div>
          <div><b class="text-green">{{ num(d.counts.done) }}</b><span>{{ t('Done') }}</span></div>
          <div><b class="text-red">{{ num(d.counts.failed) }}</b><span>{{ t('Failed') }}</span></div>
        </div>
        <div class="d-flex flex-wrap gap-2 mt-3">
          <a class="btn" :href="`${base}/talk-jobs?dry=1`"><i class="ti ti-eye-check me-1"></i>{{ t('Dry run') }}</a>
          <button class="btn btn-primary" type="button" :disabled="running || !d.counts.waiting" @click="run"><i class="ti ti-player-play me-1"></i>{{ t('Run') }}</button>
          <form v-if="d.counts.failed" method="post" :action="`${base}/talk-jobs/retry`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn" type="submit"><i class="ti ti-refresh me-1"></i>{{ t('Retry failed') }}</button></form>
        </div>
      </div></div></div>
    </div>

    <div v-if="d.dry" class="card mb-3">
      <div class="card-header"><h3 class="card-title">{{ t('Dry run') }}: {{ t('{n} pages would be edited', { n: num(d.dry.todo) }) }}</h3>
        <form v-if="d.dry.todo" method="post" :action="`${base}/talk-jobs/queue`" class="ms-auto"><input type="hidden" name="_csrf" :value="shell.csrfToken"><button class="btn btn-primary btn-sm" type="submit"><i class="ti ti-list-check me-1"></i>{{ t('Queue these {n}', { n: num(d.dry.todo) }) }}</button></form>
      </div>
      <div class="table-responsive"><table class="table table-sm table-vcenter card-table">
        <thead><tr><th>{{ t('Page') }}</th><th>{{ t('Wiki') }}</th><th class="text-end">{{ t('What happens') }}</th></tr></thead>
        <tbody><tr v-for="r in d.dry.rows" :key="r.id">
          <td><a :href="`https://${r.host}/wiki/${encodeURIComponent(r.page.replace(/ /g, '_'))}`" target="_blank" rel="noopener">{{ r.page }}</a></td>
          <td class="text-secondary small">{{ r.wikiText }}</td>
          <td class="text-end small">
            <span v-if="r.job && r.job.status === 'done'" class="text-green">{{ t('Done') }}</span>
            <span v-else-if="r.has" class="text-secondary">{{ t('Already there') }}</span>
            <span v-else-if="r.has === false" class="text-primary">{{ t('Would be added') }}</span>
            <span v-else class="text-secondary">–</span>
          </td>
        </tr></tbody>
      </table></div>
    </div>

    <div v-if="d.failedJobs.length" class="card">
      <div class="card-header"><h3 class="card-title text-red"><i class="ti ti-alert-triangle me-2"></i>{{ t('Failed') }}</h3></div>
      <div class="list-group list-group-flush"><div v-for="j in d.failedJobs" :key="j.id" class="list-group-item"><div class="fw-medium">{{ j.page }}</div><div class="small text-red">{{ j.error }}</div></div></div>
    </div>
  </template>
  </template>
  </div></div>
</template>
