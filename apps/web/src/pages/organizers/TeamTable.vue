<!-- A team's people, like an event's people tab: find, filter by role, add
     any Wikimedia user, add or take off roles on each row, and a menu per person. The forms are sent in place by
     the page (its @submit). roles: [key, label, color, icon, shownOnly]; single: one role each. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, reactive, ref } from 'vue';
import { shell } from '@/lib/shell';
import { entryUrl } from '@/lib/entries';
import { directWith } from '@/lib/chat';
import EvAvatar from '@/components/event/EvAvatar.vue';
import ListFilter, { lfApply, type LfState } from './ListFilter.vue';
import { t, fmt, fd } from '../admin/kit';

const props = defineProps<{ action: string; rows: { u: any; sub?: string; since?: unknown; roles: { key: string; remove: string; note?: string }[] }[]; roles: [string, string, string, string, boolean?][]; single?: boolean }>();
const tid = 'tt-' + Math.random().toString(36).slice(2, 7);
const R = computed(() => Object.fromEntries(props.roles.map((r) => [r[0], r])));
const addable = computed(() => props.roles.filter((r) => !r[4]));
const lab = (k: string) => (R.value[k] ? t(R.value[k][1]) : k);
const present = computed(() => [...new Set(props.rows.flatMap((r) => r.roles.map((x) => x.key)))]);
const state = reactive<LfState>({ q: '', picks: { role: '' }, sort: '' });
const lf = (r: any) => ({ text: r.u.username.toLowerCase(), role: '|' + r.roles.map((x: any) => x.key).join('|') + '|' });
const shown = computed(() => lfApply(props.rows, lf, state));
const canAdd = (mine: any[]) => addable.value.filter(([k]) => !mine.some((x) => x.key === k));
const swap = (mine: any[]) => !!props.single && mine.some((x) => R.value[x.key] && !R.value[x.key][4]);
const me = computed(() => shell.user);

// The username field suggests Wikimedia users as one types.
const who = ref('');
const found = ref<string[]>([]);
let timer = 0;
function suggest() {
  clearTimeout(timer);
  const q = who.value.trim();
  timer = window.setTimeout(() => {
    fetch('/api/users?q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).catch(() => [])
      .then((items: { value: string }[]) => { found.value = (Array.isArray(items) ? items : []).slice(0, 50).map((x) => String(x.value)); });
  }, 200);
}
defineExpose({ clear: () => { who.value = ''; } });
</script>

<template>
<div id="people" class="card">
  <div class="card-header">
    <h3 class="card-title"><i class="ti ti-users me-2"></i>{{ t('People') }}<span class="z-ev-count">{{ fmt(rows.length) }}</span></h3>
    <button class="btn btn-primary btn-icon ms-auto" type="button" data-bs-toggle="collapse" :data-bs-target="`#${tid}-add`" aria-expanded="false" :aria-controls="`${tid}-add`" :title="t('Add person')" :aria-label="t('Add person')"><i class="ti ti-user-plus"></i></button>
  </div>
  <div :id="`${tid}-add`" :class="`collapse${rows.length ? '' : ' show'}`">
    <form method="post" :action="action" class="card-body border-bottom bg-body-tertiary row g-2 align-items-end m-0">
      <div class="col-sm-6"><label class="form-label" :for="`${tid}-u`">{{ t('Wikimedia username') }}</label><input :id="`${tid}-u`" v-model="who" type="text" class="form-control" name="username" required autocomplete="off" :placeholder="t('Search Wikimedia users…')" :list="`${tid}-ul`" @input="suggest"><datalist :id="`${tid}-ul`"><option v-for="n in found" :key="n" :value="n"></option></datalist></div>
      <div class="col-sm-4"><label class="form-label" :for="`${tid}-r`">{{ t('Role') }}</label><select :id="`${tid}-r`" class="form-select" name="role"><option v-for="[k, l] in addable" :key="k" :value="k">{{ t(l) }}</option></select></div>
      <div class="col-sm-2"><button class="btn btn-primary w-100" type="submit">{{ t('Add') }}</button></div>
    </form>
  </div>
  <template v-if="rows.length">
  <div v-if="rows.length > 3" class="card-body border-bottom py-2"><ListFilter :state="state" :fields="present.length > 1 ? [{ key: 'role', icon: 'id-badge', label: 'Role', all: 'All', opts: present.map((k) => [k, lab(k)] as [string, string]) }] : []" :shown="shown.length" /></div>
  <div class="table-responsive">
    <table :id="tid" class="table table-vcenter card-table">
      <thead><tr><th>{{ t('User') }}</th><th>{{ t('Roles') }}</th><th>{{ t('Since') }}</th><th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th></tr></thead>
      <tbody>
        <tr v-for="r in shown" :key="r.u.id" :data-lf-text="lf(r).text" :data-lf-role="lf(r).role">
          <td>
            <div class="d-flex align-items-center">
              <span class="me-2"><EvAvatar :u="r.u" size="sm" /></span>
              <div class="min-w-0">
                <a :href="`/users/${encodeURIComponent(r.u.username)}`" class="fw-medium">{{ r.u.username }}</a>
                <div v-if="r.sub" class="small text-secondary">{{ r.sub }}</div>
              </div>
            </div>
          </td>
          <td>
            <div class="d-flex flex-wrap gap-1 align-items-center">
              <span v-for="x in r.roles" :key="x.key" :class="`badge bg-${(R[x.key] || [x.key, x.key, 'secondary', 'user'])[2]}-lt`" :title="x.note || undefined"><i :class="`ti ti-${(R[x.key] || [x.key, x.key, 'secondary', 'user'])[3]} me-1`"></i>{{ lab(x.key) }}<i v-if="x.note" class="ti ti-arrow-down-right ms-1" aria-hidden="true"></i>
                <form v-if="x.remove" method="post" :action="x.remove" class="d-inline" :data-confirm="t('Remove {user} as {role}?', { user: r.u.username, role: lab(x.key) })"><button class="z-pill-x" type="submit" :aria-label="t('Remove')" :title="t('Remove')"><i class="ti ti-x"></i></button></form>
              </span>
              <div v-if="canAdd(r.roles).length" class="dropdown d-inline-block">
                <button class="badge z-role-add" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t(swap(r.roles) ? 'Change role' : 'Add a role')" :aria-label="t(swap(r.roles) ? 'Change role' : 'Add a role')"><i :class="`ti ti-${swap(r.roles) ? 'arrows-exchange' : 'plus'}`"></i></button>
                <div class="dropdown-menu">
                  <form v-for="[k, l, , icon] in canAdd(r.roles)" :key="k" method="post" :action="action"><input type="hidden" name="username" :value="r.u.username"><input type="hidden" name="role" :value="k"><button class="dropdown-item" type="submit"><i :class="`ti ti-${icon} me-2`"></i>{{ t(l) }}</button></form>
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
                <a v-if="me && shell.features && shell.features.directMessages && r.u.id !== me.id" class="dropdown-item" :href="`/chat/${directWith(me.id, r.u.id)}`" target="_blank"><i class="ti ti-messages me-2"></i>{{ t('Chat') }}</a>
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
