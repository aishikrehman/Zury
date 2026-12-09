<!-- Administration › Permissions: every role's permissions as a
     matrix; those who maintain the site toggle a cell in place (superusers keep everything). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref } from 'vue';
import PillSelect from '@/components/PillSelect.vue';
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
// Narrowing: a word in the permission, one kind of role (Wikimedia, Zury, event); groups fold away.
const q = ref('');
const kind = ref('');
const closed = ref(new Set<string>());
const kinds = computed<[string, string][]>(() => {
  const m = new Map<string, string>();
  for (const r of (d.value?.roles || []) as any[]) if (!m.has(r.kindLabel)) m.set(r.kindLabel, t(r.kindLabel));
  return [['', t('All roles')], ...m];
});
const roles = computed<any[]>(() => ((d.value?.roles || []) as any[]).filter((r) => !kind.value || r.kindLabel === kind.value));
const groups = computed<any[]>(() => {
  const w = q.value.trim().toLowerCase();
  return ((d.value?.groups || []) as any[])
    .map((g) => ({ ...g, keys: g.keys.filter((k: string) => !w || k.toLowerCase().includes(w) || t(d.value.permissions[k]).toLowerCase().includes(w)) }))
    .filter((g) => g.keys.length);
});
function fold(label: string) { const n = new Set(closed.value); if (n.has(label)) n.delete(label); else n.add(label); closed.value = n; }
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="permissions">
    <div class="card">
      <div class="card-header flex-wrap gap-2 z-perm-tools">
        <div class="input-icon flex-fill" style="min-width: 12rem"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="q" class="form-control" type="search" :placeholder="t('Permission')" :aria-label="t('Permission')" autocomplete="off"></div>
        <PillSelect icon="users-group" :title="t('Roles')" :value="kind" :options="kinds" :on="!!kind" @change="(v) => { kind = v; }" />
        <div class="small text-secondary d-flex flex-wrap gap-3 z-perm-key">
          <span><i class="ti ti-circle-check text-green"></i> {{ t("granted") }}</span>
          <span><i class="ti ti-circle-dot text-azure"></i> {{ t("comes with another permission") }}</span>
          <span><span class="z-perm-changed-key"></span> {{ t("changed here") }}</span>
        </div>
        <form v-if="d.canEdit && changed.size" method="post" action="/admin/permissions/reset" class="ms-auto" :data-confirm="t('Undo every change and use the built-in roles again?')">
          <button class="btn btn-sm btn-ghost-danger" type="submit"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Undo {n} changes', { n: changed.size }) }}</button>
        </form>
      </div>
      <div class="table-responsive z-perm-wrap">
        <table class="table table-vcenter card-table text-center z-perm">
          <thead>
            <tr>
              <th class="text-start"><span v-if="d.canEdit" class="small text-secondary fw-normal">{{ t('Click a cell to toggle. Superusers have all permissions.') }}</span></th>
              <th v-for="r in roles" :key="`${r.kind}:${r.key}`" :title="t(r.description)" :class="`z-perm-k${kinds.findIndex(([k]) => k === r.kindLabel)}`"><div>{{ t(r.label) }}</div><div class="text-secondary fw-normal small">{{ t(r.kindLabel) }}</div></th>
            </tr>
          </thead>
          <tbody v-for="g in groups" :key="g.label">
            <tr class="z-perm-group" role="button" :aria-expanded="!closed.has(g.label)" @click="fold(g.label)"><th class="text-start" :colspan="roles.length + 1"><i :class="`ti ti-chevron-${closed.has(g.label) ? 'right' : 'down'} me-1`"></i>{{ t(g.label) }} <span class="badge bg-secondary-lt ms-1">{{ g.keys.length }}</span></th></tr>
            <tr v-for="key in (closed.has(g.label) ? [] : g.keys)" :id="`perm-${key}`" :key="key">
              <td class="text-start"><div :title="key">{{ t(d.permissions[key]) }}</div></td>
              <td v-for="r in roles" :key="`${r.kind}:${r.key}`" :class="changed.has(`${r.kind}:${r.key}:${key}`) ? 'z-perm-changed' : ''">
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
        <div v-if="!groups.length" class="text-secondary text-center py-4">{{ t('Nothing matches these filters') }}</div>
      </div>
    </div>
</AdminHeader>
</div>
</template>
