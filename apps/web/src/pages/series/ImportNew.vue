<!-- Import an event from Fountain or Feather (/create/import): the source,
     its link or code, single or umbrella, the type, and where it goes (on its own, a series or an edition). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter } from '@/pages/admin/kit';
import { toLogin } from '@/pages/home/signIn';
import { t } from './srcKit';
import CreateTabs from './parts/CreateTabs.vue';
import SignArt from '@/components/SignArt.vue';

const router = useRouter();
const d = ref<any | null>(null);
const source = ref('fountain');
const error = ref('');
const csrf = computed(() => shell.csrfToken || '');
onMounted(async () => {
  if (!shell.user) { void toLogin(); return; }
  setTitle(`${t('Import')} — Zury`);
  d.value = await api('/api/create-import').catch(() => ({ types: { writing: 'Writing contest' }, series: [] }));
});
const onSubmit = submitter(async (r) => {
  error.value = (r && r.errors && r.errors.code) || '';
  if (r && r.ok !== false && typeof r.to === 'string') await router.push(r.to);
});
</script>

<template>
<div v-if="shell.user" @submit="onSubmit">
<CreateTabs kind="import" />
<div class="page-body">
  <div class="container-xl">
    <div class="row g-4 z-account-row">
      <div class="col-lg-8 col-xl-7">
    <form method="post" action="/events/import" class="card" data-import-form>
      <input type="hidden" name="_csrf" :value="csrf">
      <div class="card-body">
        <label class="form-label" for="source">{{ t('From') }}</label>
        <select v-model="source" class="form-select mb-3 z-src-pick" id="source" name="source"><option v-for="[k, label] in [['fountain', 'Fountain'], ['feather', 'Feather']]" :key="k" :value="k">{{ label }}</option></select>
        <label class="form-label" for="code">{{ t('Link or code') }}</label>
        <input :class="`form-control${error ? ' is-invalid' : ''}`" id="code" name="code" placeholder="fountain.toolforge.org/editathons/… · feather.toolforge.org/contests/…" autofocus>
        <div v-if="error" class="invalid-feedback">{{ t(error) }}</div>
        <div>
          <label class="form-label mt-3">{{ t('How') }}</label>
          <input type="hidden" name="mode" value="import">
          <div v-if="source === 'feather'">
            <label class="form-label mt-3" for="kind">{{ t('Feather contest') }}</label>
            <select class="form-select" id="kind" name="kind"><option value="single" selected>{{ t('Single event') }}</option><option value="umbrella">{{ t('Umbrella event') }}</option></select>
            <div class="form-hint">{{ t('Umbrella: every contest under it becomes an event of the edition chosen below, and new ones come in on each sync. The sync can be turned off on the edition page.') }}</div>
          </div>
          <label class="form-label mt-3" for="type">{{ t('Type') }}</label>
          <select class="form-select" id="type" name="type">
            <option v-for="(label, k) in (d ? d.types : {})" :key="k" :value="k">{{ t(label) }}</option>
          </select>
        </div>
        <label class="form-label mt-3" for="target">{{ t('Part of') }}</label>
        <select class="form-select" id="target" name="target">
          <option value="">{{ t('A new event on its own') }}</option>
          <optgroup v-for="s in (d ? d.series : [])" :key="s.slug" :label="s.title">
            <option :value="`s:${s.slug}`">{{ s.title }} — {{ t('the series') }}</option>
            <option v-for="e in s.editions" :key="e.slug" :value="`e:${s.slug}/${e.slug}`">↳ {{ t('Edition') }}: {{ e.title || e.slug }}</option>
          </optgroup>
        </select>
      </div>
      <div class="card-footer d-flex justify-content-end">
        <button class="btn btn-primary" type="submit">{{ t('Continue') }}</button>
      </div>
    </form>
      </div>
    </div>
  </div>
  <SignArt kind="create" />
</div>
</div>
</template>
