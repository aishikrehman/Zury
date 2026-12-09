<!-- Administration › Features: site-wide features on or off, and the
     numbers some of them use; saved in place. -->
<script setup lang="ts">
import { ref } from 'vue';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, submitter } from './kit';

const { data: d, error, load, onClick } = useAdmin(() => '/api/admin/features');
setTitle('Features');
const saved = ref(false);
const onSubmit = submitter(async (r) => { if (r.ok !== false) saved.value = true; await load(); });
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="features" />
<div class="page-body"><div class="container-xl" style="max-width: 56rem">
  <form method="post" action="/admin/features" class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-toggle-right me-2"></i>{{ t('Features') }}</h3><span v-if="saved" class="ms-auto text-green small"><i class="ti ti-circle-check me-1"></i>{{ t('Saved.') }}</span></div>
    <div class="list-group list-group-flush">
      <div v-for="(def, k) in d.switches" :key="k" class="list-group-item z-set-row">
        <div><div class="fw-semibold">{{ t(def[0]) }}<template v-if="def[2]"> <span class="badge bg-purple-lt ms-1">{{ t('Beta') }}</span></template></div><div class="text-secondary small">{{ t(def[1]) }}</div></div>
        <select class="form-select" :name="String(k)"><option value="on" :selected="!!d.features[k]">{{ t('Turned on') }}</option><option value="off" :selected="!d.features[k]">{{ t('Turned off') }}</option></select>
      </div>
      <div v-for="(def, k) in d.numbers" :key="k" class="list-group-item z-set-row">
        <div><div class="fw-semibold">{{ t(def[0]) }}</div><div v-if="def[1]" class="text-secondary small">{{ t(def[1]) }}</div></div>
        <input class="form-control" type="number" :name="String(k)" :value="d.features[k]" :min="def[3]" :max="def[4]">
      </div>
    </div>
    <div class="card-footer text-end"><button class="btn btn-primary" type="submit">{{ t('Save') }}</button></div>
  </form>
</div></div>
</div>
</template>
