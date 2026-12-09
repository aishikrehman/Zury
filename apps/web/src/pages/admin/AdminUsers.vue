<!-- Administration › Users: one
     line per person, searched and filtered, sorted by a column; Zury roles and deleting in one ⋮ menu. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { can, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import EvAvatar from '@/components/event/EvAvatar.vue';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, tn, fd, submitter } from './kit';

const { data: d, error, load, go, onClick } = useAdmin((route) => `/api/admin/users?${new URLSearchParams(route.query as Record<string, string>).toString()}`);
setTitle('Users — Administration');

const defs = computed<Record<string, any>>(() => (d.value && d.value.roleDefs) || {});
const wikiLocal = (w: string) => (d.value && d.value.wikiNames[w]) || w;
const qs = (o: Record<string, unknown>) => '/admin/users?' + new URLSearchParams(Object.entries({ q: d.value.q, login: d.value.login, role: d.value.roleFilter, sort: d.value.sort, ...o }).filter(([, v]) => v) as [string, string][]).toString();
const heads = computed(() => {
  const sort = d.value ? d.value.sort : 'name';
  return Object.fromEntries((['name', 'wiki', 'firstLogin', 'lastLogin'] as const).map((key) => {
    const on = sort === key || sort === '-' + key;
    return [key, { on, href: qs({ sort: sort === key ? '-' + key : key, page: '' }), arrow: sort.startsWith('-') ? 'up' : 'down' }];
  }));
});
// The roles shown (partials/accessSummary, compact): Superuser already includes the administrator.
const summary = (row: any) => {
  const keys = row.roles.filter((k: string) => !(row.roles.includes('superuser') && k === 'platform-admin'));
  const wikis = (role: any) => { const w = role.scope === 'wiki' ? row.adminWikis.map(wikiLocal) : []; return w.length > 1 ? tn('{n} wiki', '{n} wikis', w.length) : w[0] || ''; };
  return keys.map((k: string) => { const r = defs.value[k] || { label: k }; const w = wikis(r); return t(r.label) + (w ? ' · ' + w : ''); }).join(', ');
};
const me = computed(() => shell.user);
let typing = 0;
function fromForm(form: HTMLFormElement) { const f = new FormData(form); return { q: String(f.get('q') || '').trim(), login: String(f.get('login') || ''), sort: String(f.get('sort') || '') === 'name' ? '' : String(f.get('sort') || ''), role: String(f.get('role') || '') }; }
function onInput(e: Event) { const el = e.target as HTMLElement; if (!el.matches('[data-live-search]')) return; clearTimeout(typing); typing = window.setTimeout(() => go(fromForm(el.closest('form')!)), 350); }
function onChange(e: Event) { const el = e.target as HTMLElement; if (el.matches('[data-autosubmit]')) void go(fromForm(el.closest('form')!)); }
function onFilterSubmit(e: Event) { e.preventDefault(); clearTimeout(typing); void go(fromForm(e.target as HTMLFormElement)); }
const onSubmit = submitter(async () => { await load(); });
const pagesList = computed(() => Array.from({ length: d.value ? d.value.pages : 0 }, (_, i) => i + 1));
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="users" />
<div class="page-body">
  <div class="container-xl">
    <div class="card">
      <div class="card-header flex-wrap gap-2">
        <form method="get" action="/admin/users" class="d-flex flex-wrap gap-2 w-100" @input="onInput" @change="onChange" @submit.stop="onFilterSubmit">
          <div class="input-icon flex-fill" style="max-width: 18rem">
            <span class="input-icon-addon"><i class="ti ti-search"></i></span>
            <input class="form-control form-control-sm" type="search" name="q" :value="d.q" data-live-search enterkeyhint="search" autocomplete="off" :placeholder="t('Search usernames')" :aria-label="t('Search usernames')">
          </div>
          <select class="form-select form-select-sm w-auto" name="login" :aria-label="t('Logged in')" data-autosubmit>
            <option value="">{{ t('Everyone') }}</option>
            <option value="yes" :selected="d.login === 'yes'">{{ t('Has logged in') }}</option>
            <option value="no" :selected="d.login === 'no'">{{ t('Has not logged in') }}</option>
          </select>
          <input type="hidden" name="sort" :value="d.sort">
          <select class="form-select form-select-sm w-auto" name="role" :aria-label="t('Roles')" data-autosubmit>
            <option value="">{{ t('Everyone') }}</option>
            <option v-for="(r, key) in defs" :key="key" :value="key" :selected="d.roleFilter === key">{{ t(r.label) }}</option>
          </select>
          <a v-if="d.q || d.login || d.roleFilter" class="btn btn-sm btn-icon btn-ghost-danger z-f-reset" href="/admin/users" :title="t('Reset filters')" :aria-label="t('Reset filters')"><i class="ti ti-filter-off"></i></a>
          <span class="ms-auto align-self-center text-secondary small">{{ tn('{n} user', '{n} users', d.total) }}</span>
        </form>
      </div>
      <div class="table-responsive">
        <table class="table table-sm table-vcenter card-table z-utable">
          <thead><tr>
            <th><a :class="`z-uh${heads.name.on ? ' is-on' : ''}`" :href="heads.name.href">{{ t('User') }}<template v-if="heads.name.on"> <i :class="`ti ti-arrow-${heads.name.arrow}`"></i></template></a></th>
            <th><a :class="`z-uh${heads.wiki.on ? ' is-on' : ''}`" :href="heads.wiki.href">{{ t('Wiki') }}<template v-if="heads.wiki.on"> <i :class="`ti ti-arrow-${heads.wiki.arrow}`"></i></template></a></th>
            <th>{{ t('Roles') }}</th>
            <th class="text-end"><a :class="`z-uh${heads.firstLogin.on ? ' is-on' : ''}`" :href="heads.firstLogin.href">{{ t('First login') }}<template v-if="heads.firstLogin.on"> <i :class="`ti ti-arrow-${heads.firstLogin.arrow}`"></i></template></a></th>
            <th class="text-end"><a :class="`z-uh${heads.lastLogin.on ? ' is-on' : ''}`" :href="heads.lastLogin.href">{{ t('Last login') }}<template v-if="heads.lastLogin.on"> <i :class="`ti ti-arrow-${heads.lastLogin.arrow}`"></i></template></a></th>
            <th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th>
          </tr></thead>
          <tbody>
            <tr v-if="!d.rows.length"><td colspan="6" class="text-secondary">{{ t("No users found.") }}</td></tr>
            <tr v-for="row in d.rows" :key="row.user.id">
              <td><div class="d-flex align-items-center gap-2"><EvAvatar :u="row.user" size="xs" /><a :href="`/users/${encodeURIComponent(row.user.username)}`" class="text-reset fw-medium">{{ row.user.username }}</a></div></td>
              <td class="text-secondary">{{ row.user.homeWiki ? wikiLocal(row.user.homeWiki) : '' }}</td>
              <td class="z-uroles"><span v-if="summary(row)">{{ summary(row) }}</span></td>
              <td class="text-end text-secondary text-nowrap">{{ row.user.firstLoginAt ? fd(row.user.firstLoginAt) : '—' }}</td>
              <td class="text-end text-secondary text-nowrap">{{ row.user.lastLoginAt ? fd(row.user.lastLoginAt) : '—' }}</td>
              <td>
                <div v-if="can('managePlatformRoles') || (can('deleteAnything') && me && row.user.id !== me.id)" class="dropdown">
                  <button class="z-ukebab" type="button" data-bs-toggle="dropdown" aria-expanded="false" :aria-label="`${t('Actions')}: ${row.user.username}`"><i class="ti ti-dots-vertical"></i></button>
                  <div class="dropdown-menu dropdown-menu-end">
                    <template v-if="can('managePlatformRoles')"><h6 class="dropdown-header">{{ t('Roles') }}</h6>
                      <form v-for="key in d.assignableRoles" :key="key" method="post" :action="`/admin/users/${row.user.id}/roles${row.user.globalRoles.includes(key) ? '/revoke' : ''}`" class="m-0"><input type="hidden" name="role" :value="key">
                        <button class="dropdown-item d-flex align-items-center gap-2" type="submit" :disabled="row.user.globalRoles.includes(key) && me && row.user.id === me.id" :title="row.user.globalRoles.includes(key) && me && row.user.id === me.id ? t(`You can't remove your own role`) : t(defs[key].description)"><i :class="`ti ti-${row.user.globalRoles.includes(key) ? 'square-check text-primary' : 'square'}`"></i>{{ t(defs[key].label) }}</button></form>
                    </template>
                    <template v-if="can('deleteAnything') && me && row.user.id !== me.id"><div class="dropdown-divider"></div>
                      <form method="post" :action="`/admin/users/${row.user.id}/delete`" class="m-0" :data-confirm="t('Delete {name} with all entries, reviews and roles? This cannot be undone.', { name: row.user.username })"><button class="dropdown-item text-danger" type="submit"><i class="ti ti-trash me-2"></i>{{ t('Delete account') }}</button></form>
                    </template>
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="card-footer d-flex flex-wrap align-items-center gap-2">
        <ul v-if="d.pages > 1" class="pagination flex-wrap justify-content-end m-0 ms-auto">
          <li v-for="i in pagesList" :key="i" :class="`page-item${i === d.page ? ' active' : ''}`"><a class="page-link" :href="qs({ page: i })">{{ i }}</a></li>
        </ul>
      </div>
    </div>
  </div>
</div>
</div>
</template>
