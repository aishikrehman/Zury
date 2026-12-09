<!-- Administration › Permissions: every role's permissions as a
     matrix; those who maintain the site toggle a cell in place (superusers keep everything). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, submitter } from './kit';

const { data: d, error, load, onClick } = useAdmin(() => '/api/admin/permissions');
setTitle('Permissions — Administration');
const changed = computed(() => new Set<string>((d.value && d.value.changed) || []));
const has = (r: any, key: string) => r.permissions.includes(key) || r.viaGlobal.includes(key);
const implied = (r: any, key: string) => !has(r, key) && r.effective.includes(key);
const onSubmit = submitter(async () => { await load(); });
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="permissions" />
<div class="page-body">
  <div class="container-xl">
    <div class="card">
      <div class="card-header flex-wrap gap-2">
        <div class="small text-secondary d-flex flex-wrap gap-3">
          <span><i class="ti ti-circle-check text-green"></i> {{ t("granted") }}</span>
          <span><i class="ti ti-circle-dot text-azure"></i> {{ t("comes with another permission") }}</span>
          <span><span class="z-perm-changed-key"></span> {{ t("changed here") }}</span>
        </div>
        <form v-if="d.canEdit && changed.size" method="post" action="/admin/permissions/reset" class="ms-auto" :data-confirm="t('Undo every change and use the built-in roles again?')">
          <button class="btn btn-sm btn-ghost-danger" type="submit"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Undo {n} changes', { n: changed.size }) }}</button>
        </form>
      </div>
      <div v-if="d.canEdit" class="card-body py-2 small text-secondary border-bottom">{{ t('Click a cell to toggle. Superusers have all permissions.') }}</div>
      <div class="table-responsive z-perm-wrap">
        <table class="table table-vcenter card-table text-center z-perm">
          <thead>
            <tr>
              <th class="text-start">{{ t("Permission") }}</th>
              <th v-for="r in d.roles" :key="`${r.kind}:${r.key}`" :title="t(r.description)"><div>{{ t(r.label) }}</div><div class="text-secondary fw-normal small">{{ t(r.kindLabel) }}</div></th>
            </tr>
          </thead>
          <tbody v-for="g in d.groups" :key="g.label">
            <tr class="z-perm-group"><th class="text-start" :colspan="d.roles.length + 1">{{ t(g.label) }}</th></tr>
            <tr v-for="key in g.keys" :id="`perm-${key}`" :key="key">
              <td class="text-start"><div :title="key">{{ t(d.permissions[key]) }}</div></td>
              <td v-for="r in d.roles" :key="`${r.kind}:${r.key}`" :class="changed.has(`${r.kind}:${r.key}:${key}`) ? 'z-perm-changed' : ''">
                <form v-if="d.canEdit && !r.locked && !r.viaGlobal.includes(key)" method="post" action="/admin/permissions">
                  <input type="hidden" name="kind" :value="r.kind"><input type="hidden" name="role" :value="r.key"><input type="hidden" name="permission" :value="key">
                  <input type="hidden" name="allowed" :value="has(r, key) ? '0' : '1'">
                  <button class="z-perm-cell" type="submit" :aria-label="`${t(r.label)}: ${t(d.permissions[key])}`" :title="has(r, key) ? t('Take away') : t('Give')">
                    <i v-if="has(r, key)" class="ti ti-circle-check text-green"></i><i v-else-if="implied(r, key)" class="ti ti-circle-dot text-azure"></i><span v-else class="z-perm-empty"></span>
                  </button>
                </form>
                <template v-else><i v-if="has(r, key)" class="ti ti-circle-check text-green"></i><i v-else-if="implied(r, key)" class="ti ti-circle-dot text-azure"></i></template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</div>
</div>
</template>
