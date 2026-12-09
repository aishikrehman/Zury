<!-- Moving this event into another one: what moves, then the address typed to confirm
     (the answer to the settings page's "Move into another event"). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { th, escapeHtml } from '@/lib/html';
import EventHeader from '@/components/EventHeader.vue';
import { submitter, flashNext, type Reply } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const n = (v: number) => text.value.formatNumber(v);
const d = ref<any | null>(null);
const base = computed(() => props.event.base as string);
const wikiLabel = (w: { name: string; localName: string }, db: string) => `<span title="${escapeHtml(db)}">${escapeHtml(w.name)}</span>${w.localName ? ` <span class="text-secondary">${escapeHtml(w.localName)}</span>` : ''}`;
const wikiLocal = computed(() => (d.value ? (text.value.lang.code === 'en' || !d.value.wikiName.localName ? d.value.wikiName.name : d.value.wikiName.localName) : ''));

// A problem (another event, not allowed): back to the settings' Move part with the note.
function back(r: Reply) { flashNext(r); router.replace(`${base.value}/config#move`); }

onMounted(async () => {
  setTitle(`Move — ${props.event.contest.title}`);
  try {
    const r = await api<any>(`/api/events/${props.event.contest.id}/org/move?target=${encodeURIComponent(String(route.query.target || ''))}`);
    if (r.ok === false) { back(r); return; }
    d.value = r;
  } catch (e) {
    back({ ok: false, danger: e instanceof ApiError ? e.message : 'Not Found' });
  }
});
const becomes = computed(() => (d.value ? th(t, 'This event becomes {wiki} of {event}', { wiki: '<strong>' + wikiLabel(d.value.wikiName, d.value.plan.wiki) + '</strong>', event: `<a href="${escapeHtml(d.value.targetPath)}">${escapeHtml(d.value.target.title)}</a>` }) : ''));
const onSubmit = submitter(() => props.event as any);
</script>

<template>
  <EventHeader :key="`head-${event.contest.id}`" :event="event" active="configuration" />
  <div class="page-body"><div class="container-xl">
  <div v-if="d" class="card">
    <div class="card-status-top bg-warning"></div>
    <div class="card-header"><h3 class="card-title"><i class="ti ti-arrow-merge me-2"></i>{{ t('Move into “{event}”', { event: d.target.title }) }}</h3></div>
    <div class="card-body">
      <p>
        <span v-html="becomes"></span>
        <template v-if="d.plan.existing">{{ t('(that wiki is already in it, so they will be joined)') }}</template>
      </p>
      <div class="datagrid mb-4">
        <div class="datagrid-item"><div class="datagrid-title">{{ t("Entries") }}</div><div class="datagrid-content">{{ n(d.plan.counts.submissions) }}</div></div>
        <div class="datagrid-item"><div class="datagrid-title">{{ t("People with a role") }}</div><div class="datagrid-content">{{ n(d.plan.counts.members) }}</div></div>
        <div class="datagrid-item"><div class="datagrid-title">{{ t("Sessions") }}</div><div class="datagrid-content">{{ n(d.plan.counts.sessions) }}</div></div>
        <div class="datagrid-item"><div class="datagrid-title">{{ t("Tracked edits") }}</div><div class="datagrid-content">{{ n(d.plan.counts.contributions) }}</div></div>
      </div>
      <ul class="text-secondary">
        <li>{{ t('Participants take part in “{event}” from {wiki}; organizers and reviewers run that wiki.', { event: d.target.title, wiki: wikiLocal }) }}</li>
        <li>{{ t("This event's own dates, rules and type settings are kept as that wiki's settings.") }}</li>
        <li v-html="th(t, 'This event closes, and {address} will lead to its new place.', { address: '<code>' + escapeHtml(base) + '</code>' })"></li>
        <li>{{ t('People blocked in “{event}” are not moved.', { event: d.target.title }) }}</li>
      </ul>
      <form method="post" :action="`${base}/move`" class="row g-2 align-items-end mt-3" @submit="onSubmit">
        <input type="hidden" name="_csrf" :value="shell.csrfToken">
        <input type="hidden" name="target" :value="d.target.id">
        <div class="col-md-6">
          <label class="form-label" for="confirmation" v-html="th(t, 'Type {address} to confirm', { address: '<code>' + escapeHtml(d.slug) + '</code>' })"></label>
          <input class="form-control" id="confirmation" name="confirmation" autocomplete="off" required>
        </div>
        <div class="col-auto"><button type="submit" class="btn btn-warning">{{ t("Move") }}</button></div>
        <div class="col-auto"><a class="btn" :href="`${base}/config`">{{ t("Cancel") }}</a></div>
      </form>
    </div>
  </div>
</div>
</div>
</template>
