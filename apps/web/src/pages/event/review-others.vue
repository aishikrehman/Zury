<!-- Other reviewers (/<event>/review/others): the other reviewers' decisions, newest first, read-only, for
     organizers and those who assign reviewers. ?reviewer=<id> shows one of them. Data: /api/events/:id/review/others. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { setTitle } from '@/lib/title';
import { evText, useEvData } from '@/components/event/evKit';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const route = useRoute();
const router = useRouter();
const { t, fmt, fdt } = evText(props.event);
const { data: d, missing } = useEvData<any>(props.event, 'review/others');
const base = computed(() => props.event.base as string);
watch(() => props.event.contest.title, (title) => setTitle(`${t('Other reviewers')} — ${title}`), { immediate: true });

const DECISION: Record<string, [string, string]> = { accept: ['green', 'Accepted'], reject: ['red', 'Not accepted'] };
function pick(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  const q = { ...route.query };
  if (v) q.reviewer = v; else delete q.reviewer;
  void router.replace({ path: route.path, query: q });
}
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="d" class="page-body"><div class="container-xl">
  <div class="d-flex align-items-center gap-2 mb-3">
    <a class="btn btn-icon btn-ghost-secondary" :href="`${base}/review`" :title="t('Back')" :aria-label="t('Back')"><i class="ti ti-arrow-left"></i></a>
    <div class="h3 m-0 text-truncate min-w-0"><i class="ti ti-users me-1"></i>{{ t('Other reviewers') }}</div>
    <select class="form-select form-select-sm ms-auto w-auto mw-100" :aria-label="t('Reviewer')" :value="d.jurorId ? String(d.jurorId) : ''" @change="pick">
      <option value="">{{ t('Everyone else') }}</option>
      <option v-for="p in d.reviewers" :key="p.id" :value="String(p.id)">{{ p.username }} ({{ fmt(p.n) }})</option>
    </select>
  </div>
  <div class="card"><div class="table-responsive"><table class="table table-vcenter card-table">
    <thead><tr><th>{{ t('Entry') }}</th><th>{{ t('Reviewer') }}</th><th>{{ t('Decision') }}</th><th>{{ t('Note') }}</th><th class="text-end">{{ t('When') }}</th></tr></thead>
    <tbody>
      <tr v-if="!d.reviews.length"><td colspan="5" class="text-secondary">{{ t('No reviews yet.') }}</td></tr>
      <tr v-for="r in d.reviews" :key="r.id">
        <td><a :href="`${base}/review?entry=${r.submission.id}`">{{ r.submission.title }}</a><div class="small text-secondary">{{ r.submission.participant ? r.submission.participant.username : '' }}</div></td>
        <td class="z-user-name">{{ r.juror.username }}</td>
        <td><span :class="`badge bg-${(DECISION[r.decision] || ['secondary'])[0]}-lt`">{{ DECISION[r.decision] ? t(DECISION[r.decision][1]) : r.decision }}</span></td>
        <td class="small text-secondary text-wrap text-break" style="max-width: 22rem">{{ r.comment }}</td>
        <td class="text-end small text-secondary text-nowrap">{{ fdt(r.updatedAt) }}</td>
      </tr>
    </tbody>
  </table></div></div>
</div></div>
</template>
