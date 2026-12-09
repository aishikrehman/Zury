<!-- A series' or an edition's people: one row per person,
     their roles on this level, and (on an edition) the series' roles that reach it, shown but managed there.
     Two roles are given here: organizer and member; older reviewer and viewer roles are shown, not given. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { shell } from '@/lib/shell';
import { entryUrl } from '@/lib/entries';
import EvAvatar from '@/components/event/EvAvatar.vue';
import ListFilter from './ListFilter.vue';
import { t, fmt, fd, userPath } from '../srcKit';

const props = defineProps<{ seriesSlug: string; editionId: number | null; people: any[]; inherited?: any[] }>();
type Role = [string, string, string, string, boolean?];
const ROLE_ROWS: Role[] = [['organizer', 'Organizer', 'teal', 'crown'], ['member', 'Member', 'blue', 'user'], ['jury', 'Reviewer', 'orange', 'gavel', true], ['viewer', 'Viewer', 'secondary', 'eye', true]];
const R = Object.fromEntries(ROLE_ROWS.map((r) => [r[0], r])) as Record<string, Role>;
const addable = ROLE_ROWS.filter((r) => !r[4]);
const lab = (k: string) => (R[k] ? t(R[k][1]) : k);
const action = computed(() => `/series/${props.seriesSlug}/people`);
const children = computed(() => (props.editionId ? t('Also on its events') : t('Also on its editions and events')));
const tid = 'tt-' + Math.random().toString(36).slice(2, 7);
const csrf = computed(() => shell.csrfToken || '');

const rows = computed(() => {
  const byUser = new Map<number, { u: any; since: any; roles: { key: string; remove: string; note: string }[] }>();
  const row = (u: any) => { if (!byUser.has(u.id)) byUser.set(u.id, { u, since: null, roles: [] }); return byUser.get(u.id)!; };
  const below = props.editionId ? t('and its events') : t('and its editions and events');
  props.people.forEach((r) => { if (!r.user) return; const x = row(r.user); x.roles.push({ key: r.role, remove: `/series/${props.seriesSlug}/people/${r.id}/remove`, note: r.appliesToChildren ? below : '' }); if (!x.since || r.assignedAt < x.since) x.since = r.assignedAt; });
  (props.inherited || []).forEach((r) => { if (!r.user) return; row(r.user).roles.push({ key: r.role, remove: '', note: t('From the series') }); });
  return [...byUser.values()].map((x) => ({ ...x, canAdd: addable.filter(([k]) => !x.roles.some((y) => y.key === k)) }));
});
const present = computed(() => [...new Set(rows.value.flatMap((r) => r.roles.map((x) => x.key)))]);
const fields = computed(() => (present.value.length > 1 ? [{ key: 'role', icon: 'id-badge', label: 'Role', all: 'All', opts: present.value.map((k) => [k, lab(k)] as [string, string]) }] : []));
const roleOf = (k: string): Role => R[k] || [k, k, 'secondary', 'user'];
</script>

<template>
<div class="card" id="people">
  <div class="card-header">
    <h3 class="card-title"><i class="ti ti-users me-2"></i>{{ t('People') }}<span class="z-ev-count">{{ fmt(rows.length) }}</span></h3>
    <button class="btn btn-primary btn-icon ms-auto" type="button" data-bs-toggle="collapse" :data-bs-target="`#${tid}-add`" aria-expanded="false" :aria-controls="`${tid}-add`" :title="t('Add person')" :aria-label="t('Add person')"><i class="ti ti-user-plus"></i></button>
  </div>
  <div :class="`collapse${rows.length ? '' : ' show'}`" :id="`${tid}-add`">
    <form method="post" :action="action" class="card-body border-bottom bg-body-tertiary row g-2 align-items-end m-0"><input type="hidden" name="_csrf" :value="csrf"><input v-if="editionId" type="hidden" name="editionId" :value="editionId">
      <div class="col-sm-4"><label class="form-label" :for="`${tid}-u`">{{ t('Wikimedia username') }}</label><select class="form-select" :id="`${tid}-u`" name="username" required data-picker="user" :placeholder="t('Search Wikimedia users…')"></select></div>
      <div class="col-sm-3"><label class="form-label" :for="`${tid}-r`">{{ t('Role') }}</label><select class="form-select" :id="`${tid}-r`" name="role"><option v-for="[k, l] in addable" :key="k" :value="k">{{ t(l) }}</option></select></div>
      <div class="col-sm-3"><label class="form-check m-0 mb-2"><input class="form-check-input" type="checkbox" name="appliesToChildren"><span class="form-check-label">{{ children }}</span></label></div>
      <div class="col-sm-2"><button class="btn btn-primary w-100" type="submit">{{ t('Add') }}</button></div>
    </form>
  </div>
  <template v-if="rows.length">
    <div v-if="rows.length > 3" class="card-body border-bottom py-2"><ListFilter :target="`#${tid} tbody`" :fields="fields" :sorts="[]" /></div>
    <div class="table-responsive">
      <table class="table table-vcenter card-table" :id="tid">
        <thead><tr><th>{{ t('User') }}</th><th>{{ t('Roles') }}</th><th>{{ t('Since') }}</th><th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th></tr></thead>
        <tbody>
          <tr v-for="r in rows" :key="r.u.id" :data-lf-text="r.u.username.toLowerCase()" :data-lf-role="`|${r.roles.map((x) => x.key).join('|')}|`">
            <td>
              <div class="d-flex align-items-center">
                <span class="me-2"><EvAvatar :u="r.u" size="sm" /></span>
                <div class="min-w-0"><a :href="userPath(r.u.username)" class="fw-medium">{{ r.u.username }}</a></div>
              </div>
            </td>
            <td>
              <div class="d-flex flex-wrap gap-1 align-items-center">
                <span v-for="x in r.roles" :key="x.key + x.note" :class="`badge bg-${roleOf(x.key)[2]}-lt`" :title="x.note || undefined"><i :class="`ti ti-${roleOf(x.key)[3]} me-1`"></i>{{ lab(x.key) }}<i v-if="x.note" class="ti ti-arrow-down-right ms-1" aria-hidden="true"></i>
                  <form v-if="x.remove" method="post" :action="x.remove" class="d-inline" :data-confirm="t('Remove {user} as {role}?', { user: r.u.username, role: lab(x.key) })"><input type="hidden" name="_csrf" :value="csrf"><input v-if="editionId" type="hidden" name="editionId" :value="editionId"><button class="z-pill-x" type="submit" :aria-label="t('Remove')" :title="t('Remove')"><i class="ti ti-x"></i></button></form>
                </span>
                <div v-if="r.canAdd.length" class="dropdown d-inline-block">
                  <button class="badge z-role-add" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t('Add a role')" :aria-label="t('Add a role')"><i class="ti ti-plus"></i></button>
                  <div class="dropdown-menu">
                    <form v-for="[k, l, , ic] in r.canAdd" :key="k" method="post" :action="action"><input type="hidden" name="_csrf" :value="csrf"><input v-if="editionId" type="hidden" name="editionId" :value="editionId"><input type="hidden" name="username" :value="r.u.username"><input type="hidden" name="role" :value="k"><button class="dropdown-item" type="submit"><i :class="`ti ti-${ic} me-2`"></i>{{ t(l) }}</button></form>
                  </div>
                </div>
              </div>
            </td>
            <td class="text-secondary text-nowrap">{{ r.since ? fd(r.since) : '—' }}</td>
            <td>
              <div class="dropdown">
                <button class="btn btn-sm btn-ghost-secondary btn-icon" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :aria-label="t('Actions')"><i class="ti ti-dots-vertical"></i></button>
                <div class="dropdown-menu dropdown-menu-end">
                  <a class="dropdown-item" :href="entryUrl({ wiki: r.u.homeWiki || 'metawiki', url: '', title: 'User talk:' + r.u.username })" target="_blank" rel="noopener"><i class="ti ti-message-circle me-2"></i>{{ t('Talk page on the wiki') }}</a>
                  <a class="dropdown-item" :href="entryUrl({ wiki: r.u.homeWiki || 'metawiki', url: '', title: 'Special:Contributions/' + r.u.username })" target="_blank" rel="noopener"><i class="ti ti-history me-2"></i>{{ t('Contributions') }}</a>
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </template>
</div>
</template>
