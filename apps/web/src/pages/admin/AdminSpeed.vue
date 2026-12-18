<script setup lang="ts">
import { setTitle } from '@/lib/title';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, fmt, fdt } from './kit';

const { data: d, error, load } = useAdmin(() => '/api/admin/speed');
setTitle('Slow pages');
const ms = (n: number) => `${fmt(n)} ${t('ms')}`;
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" class="z-admin-page">
  <div class="card">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-gauge me-2"></i>{{ t('Slow pages') }}</h3>
      <button type="button" class="btn btn-icon btn-ghost-secondary ms-auto" :title="t('Refresh')" :aria-label="t('Refresh')" @click="load"><i class="ti ti-refresh"></i></button>
    </div>
    <div class="card-body text-secondary small pb-2">{{ t('Requests that took longer than {ms} since the server started ({at}).', { ms: ms(d.limit), at: fdt(d.since) }) }}</div>
    <div v-if="!d.routes.length" class="card-body pt-0 text-secondary">{{ t('No slow requests yet.') }}</div>
    <div v-else class="table-responsive">
      <table class="table table-vcenter card-table z-speed-table">
        <thead><tr><th>{{ t('Address') }}</th><th class="text-end">{{ t('Times') }}</th><th class="text-end">{{ t('Average') }}</th><th class="text-end">{{ t('Slowest') }}</th><th>{{ t('Last') }}</th></tr></thead>
        <tbody>
          <tr v-for="r in d.routes" :key="r.route">
            <td><code class="z-speed-route">{{ r.route }}</code><div class="text-secondary small text-truncate">{{ r.path }}</div></td>
            <td class="text-end">{{ fmt(r.count) }}</td>
            <td class="text-end">{{ ms(r.avg) }}</td>
            <td class="text-end">{{ ms(r.max) }}</td>
            <td class="text-secondary small text-nowrap">{{ fdt(r.last) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <div v-if="d.recent.length" class="card mt-3">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-clock me-2"></i>{{ t('Latest') }}</h3></div>
    <div class="list-group list-group-flush">
      <div v-for="(r, i) in d.recent" :key="i" class="list-group-item d-flex gap-3 align-items-center">
        <span class="text-nowrap fw-semibold">{{ ms(r.ms) }}</span>
        <span class="text-truncate flex-fill"><code>{{ r.path }}</code></span>
        <span class="text-secondary small text-nowrap">{{ fdt(r.at) }}</span>
      </div>
    </div>
  </div>
</div>
</template>
