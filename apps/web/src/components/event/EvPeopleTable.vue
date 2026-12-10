<!-- An event's people as a table, with the team's tools on each row.
     only: '' (the People tab), 'participants' or 'staff' (organizers, reviewers… on the front page). The rows are
     worked out by /api/events/:id/participants; the forms are sent in place and the table is read again. The role
     filter, the name search and the pages change the address's query (the page reads it again, no reload). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { submitter, type Reply } from '@/pages/admin/kit';
import EvAvatar from './EvAvatar.vue';
import { load as loadPref, store } from '@/lib/uiBase';
import { evApi, evText } from './evKit';

const props = withDefaults(defineProps<{ event: Record<string, any>; only?: '' | 'participants' | 'staff' }>(), { only: '' });
const emit = defineEmits<{ (e: 'missing'): void }>();
const { t, fmt, fd } = evText(props.event);
const route = useRoute();
const router = useRouter();
const base = computed(() => props.event.base as string);
const tid = 'pt' + Math.random().toString(36).slice(2, 7);

// The table's data: on the People tab with the address's filter, search and page; elsewhere the first page.
const d = shallowRef<any>(null);
async function load() {
  const own = props.only === 'staff' ? { only: 'staff' } : { ...(route.query as Record<string, unknown>), ...(props.only ? { only: props.only } : {}) };
  try { d.value = await api<any>(evApi(props.event, 'participants', own)); } catch (e) { if (e instanceof ApiError && [401, 403, 404].includes(e.status)) emit('missing'); }
}
watch(() => (props.only === 'staff' ? '' : route.fullPath), load, { immediate: true });

// Filter and search: the address's query (?show=&q=&page=).
const q = ref(typeof route.query.q === 'string' ? route.query.q : '');
watch(() => route.query.q, (v) => { if (document.activeElement?.id !== `${tid}-q`) q.value = typeof v === 'string' ? v : ''; });
function go(next: { show?: string; q?: string; page?: number }) {
  const show = next.show ?? (d.value ? d.value.filter.show : '');
  const qq = (next.q ?? q.value).trim();
  const query: Record<string, string> = {};
  if (show) query.show = show;
  if (qq) query.q = qq;
  if (next.page && next.page > 1) query.page = String(next.page);
  if (props.only === 'staff') return `${base.value}/participants${Object.keys(query).length ? '?' + new URLSearchParams(query) : ''}`;
  return { path: route.path, query };
}
let timer = 0;
function typed() { clearTimeout(timer); timer = window.setTimeout(() => { void router.replace(go({ q: q.value }) as any); }, 300); }
function searchNow() { clearTimeout(timer); void router.replace(go({ q: q.value }) as any); }
const pageHref = (n: number) => router.resolve(go({ page: n }) as any).fullPath;
const filtered = computed(() => !!(d.value && (d.value.filter.show || d.value.filter.q)));

// Forms: sent to the API in place; a dropdown closes, the note shows, the table is read again.
const act = (p: string) => evApi(props.event, `people/${p}`).replace(/^\/api/, '');
const who = ref('');
const found = ref<string[]>([]);
let sTimer = 0;
function suggest() {
  clearTimeout(sTimer);
  const s = who.value.trim();
  sTimer = window.setTimeout(() => {
    fetch('/api/users?q=' + encodeURIComponent(s), { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).catch(() => [])
      .then((items: { value: string }[]) => { found.value = (Array.isArray(items) ? items : []).slice(0, 50).map((x) => String(x.value)); });
  }, 200);
}
// The People tab: as a table (with the team's tools) or as cards; remembered on this device.
const cards = ref(props.only === '' && loadPref('zury.people.view') === 'cards');
function setCards(v: boolean) { cards.value = v; store('zury.people.view', v ? 'cards' : 'table'); }
// The rows in their role sections, for the cards.
const groups = computed(() => {
  const out: { key: string; head: any; items: any[] }[] = [];
  for (const p of (d.value ? d.value.rows : [])) {
    if (p.section) out.push({ key: p.section, head: p, items: [] });
    else { if (!out.length) out.push({ key: 'all', head: null, items: [] }); out[out.length - 1].items.push(p); }
  }
  return out.filter((g) => g.items.length);
});
const onSubmit = submitter(async (r: Reply, form: HTMLFormElement) => {
  if (r.ok !== false && form.classList.contains('z-add-form')) who.value = '';
  await load();
});
</script>

<template>
  <div v-if="d" class="card" @submit="onSubmit">
    <div class="card-header z-list-head">
      <h3 v-if="d.only === 'staff'" class="card-title"><i class="ti ti-users-group me-2"></i>{{ t('Organizers and reviewers') }}</h3>
      <form v-else class="z-people-filter" @submit.prevent>
        <select class="form-select" name="show" :aria-label="t('Role')" :value="d.filter.show" @change="router.push(go({ show: ($event.target as HTMLSelectElement).value }) as any)">
          <option value="">{{ t('All') }} ({{ fmt(d.filter.total) }})</option>
          <option v-for="r in d.filter.roles" :key="r.key" :value="r.key">{{ t(r.label) }} ({{ fmt(r.n) }})</option>
          <option v-if="d.filter.blocked" value="blocked">{{ t('Blocked') }} ({{ fmt(d.filter.blocked) }})</option>
        </select>
      </form>
      <div class="z-list-filters">
        <div v-if="d.only === ''" class="btn-group z-seg" role="group" :aria-label="t('View')"><button type="button" :class="['btn btn-icon', !cards && 'active']" :title="t('Table')" :aria-label="t('Table')" :aria-pressed="!cards" @click="setCards(false)"><i class="ti ti-table"></i></button><button type="button" :class="['btn btn-icon', cards && 'active']" :title="t('Cards')" :aria-label="t('Cards')" :aria-pressed="cards" @click="setCards(true)"><i class="ti ti-layout-grid"></i></button></div>
        <form v-if="d.only !== 'staff'" class="input-icon" role="search" @submit.prevent="searchNow">
          <span class="input-icon-addon"><i class="ti ti-search"></i></span>
          <input :id="`${tid}-q`" v-model="q" class="form-control" type="search" name="q" enterkeyhint="search" autocomplete="off" :placeholder="t('Find a person')" :aria-label="t('Find a person')" @input="typed">
        </form>
        <RouterLink v-if="filtered" class="btn btn-sm btn-icon btn-ghost-danger z-f-reset" :to="{ path: route.path }" :title="t('Reset filters')" :aria-label="t('Reset filters')" @click="q = ''"><i class="ti ti-filter-off"></i></RouterLink>
        <form v-if="d.canImport" method="post" :action="act('import')"><button class="btn btn-outline-primary" type="submit"><i class="ti ti-download me-1"></i>{{ t('Import from the wiki page') }}</button></form>
        <a v-if="d.canMessage" :href="`${base}/message`" class="btn btn-outline-primary"><i class="ti ti-mail me-1"></i>{{ t('Message') }}</a>
        <button v-if="d.roleOpts.length" class="btn btn-primary" type="button" data-bs-toggle="collapse" :data-bs-target="`#${tid}-add`" aria-expanded="false" :aria-controls="`${tid}-add`"><i class="ti ti-user-plus me-1"></i>{{ t('Add person') }}</button>
      </div>
    </div>

    <div v-if="d.roleOpts.length" :id="`${tid}-add`" class="collapse">
      <div class="card-body border-bottom bg-body-tertiary">
        <form method="post" :action="act('members')" class="row g-2 align-items-end z-add-form">
          <div :class="d.memberWikis.length ? 'col-sm-4' : 'col-sm-6'">
            <label class="form-label" :for="`${tid}-u`">{{ t('Wikimedia username') }}</label>
            <input :id="`${tid}-u`" v-model="who" class="form-control" name="username" required autocomplete="off" :placeholder="t('Search Wikimedia users…')" :list="`${tid}-ul`" @input="suggest">
            <datalist :id="`${tid}-ul`"><option v-for="n in found" :key="n" :value="n"></option></datalist>
          </div>
          <div :class="d.memberWikis.length ? 'col-sm-3' : 'col-sm-4'">
            <label class="form-label" :for="`${tid}-r`">{{ t('Role') }}</label>
            <select :id="`${tid}-r`" class="form-select" name="role">
              <option v-for="r in d.roleOpts" :key="r.key" :value="r.key">{{ t(r.label) }}</option>
            </select>
          </div>
          <div v-if="d.memberWikis.length" class="col-sm-3">
            <label class="form-label" :for="`${tid}-w`">{{ t('For') }}</label>
            <select :id="`${tid}-w`" class="form-select" name="wiki">
              <option value="">{{ t('Whole event') }}</option>
              <option v-for="w in d.memberWikis" :key="w.wiki" :value="w.wiki">{{ w.name }}</option>
            </select>
          </div>
          <div class="col-sm-2"><button class="btn btn-primary w-100" type="submit">{{ t('Add') }}</button></div>
        </form>
      </div>
    </div>

    <div v-if="cards" class="card-body z-team">
      <div v-if="!groups.length" class="text-secondary">{{ t('No members yet.') }}</div>
      <section v-for="g in groups" :key="g.key" :class="`z-team-sec z-sec-${g.key}`">
        <h4 v-if="g.head" class="z-team-h"><i :class="`ti ti-${g.head.icon}`"></i>{{ t(g.head.label) }}<span class="z-team-n">{{ fmt(g.head.n) }}</span></h4>
        <div class="z-team-grid">
          <div v-for="p in g.items" :key="p.user.id" class="z-tm z-pc">
            <EvAvatar :u="p.user" size="lg" />
            <span class="z-tm-body">
              <a class="z-tm-name" :href="`/users/${encodeURIComponent(p.user.username)}`">{{ p.user.username }}</a>
              <span class="z-tm-rights"><span v-for="m in p.roles" :key="m.id" :class="`badge bg-${m.color}-lt`">{{ t(m.label) }}{{ m.wiki ? ` · ${m.wiki}` : '' }}</span><span v-if="p.team" class="badge bg-azure-lt"><i class="ti ti-users-group me-1"></i>{{ p.team }}</span><span v-if="p.block" class="badge bg-red-lt"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span></span>
              <span v-if="!d.staffView && (p.progress.entries || p.progress.accepted)" class="z-pc-nums"><a :href="`${base}/submissions?view=list&participant=${p.user.id}`" :title="t('Entries')"><i class="ti ti-files"></i>{{ fmt(p.progress.entries) }}</a><span class="text-green" :title="t('Accepted')"><i class="ti ti-circle-check"></i>{{ fmt(p.progress.accepted) }}</span></span>
            </span>
            <a v-if="p.chat" class="btn btn-sm btn-icon btn-ghost-secondary z-pc-chat" :href="p.chat" target="_blank" :title="t('Chat')" :aria-label="t('Chat')"><i class="ti ti-messages"></i></a>
          </div>
        </div>
      </section>
    </div>
    <div v-else class="table-responsive">
      <table id="people-table" class="table table-vcenter card-table">
        <thead><tr><th>{{ t('User') }}</th><th>{{ t('Roles') }}</th><template v-if="d.staffView"><th>{{ t('Status') }}</th><th>{{ t('Since') }}</th></template><template v-else><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th></template><th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th></tr></thead>
        <tbody>
          <tr v-if="!d.rows.length"><td colspan="5" class="text-secondary">{{ t('No members yet.') }}</td></tr>
          <template v-for="(p, i) in d.rows" :key="p.section ? 's-' + p.section + i : 'u-' + p.user.id">
            <tr v-if="p.section" :class="`z-role-sec z-sec-${p.section}`"><td colspan="5"><i :class="`ti ti-${p.icon} me-2`"></i>{{ t(p.label) }}<span class="badge ms-2">{{ fmt(p.n) }}</span></td></tr>
            <template v-else>
              <tr class="z-person-row">
                <td class="z-p-user">
                  <div class="d-flex align-items-center">
                    <span class="me-2"><EvAvatar :u="p.user" size="sm" /></span>
                    <div class="min-w-0">
                      <a :href="`/users/${encodeURIComponent(p.user.username)}`" class="fw-medium">{{ p.user.username }}</a>
                      <span v-if="p.team" class="badge bg-azure-lt ms-1"><i class="ti ti-users-group me-1"></i>{{ p.team }}</span>
                      <div v-if="p.details" class="small text-secondary">{{ p.details }}</div>
                      <div v-if="p.fromWikis" class="text-secondary small">{{ p.fromWikis }}</div>
                    </div>
                  </div>
                </td>
                <td class="z-p-roles">
                  <div class="d-flex flex-wrap gap-1">
                    <span v-for="m in p.roles" :key="m.id" :class="`badge bg-${m.color}-lt`">{{ t(m.label) }}{{ m.wiki ? ` · ${m.wiki}` : '' }}
                      <form v-if="m.canRemove" method="post" :action="act(`members/${m.id}/remove`)" class="d-inline" :data-confirm="t('Remove {user} as {role}?', { user: p.user.username, role: t(m.label) })"><button class="z-pill-x" type="submit" :aria-label="t('Remove')" :title="t('Remove')"><i class="ti ti-x"></i></button></form>
                    </span>
                    <span v-if="!p.roles.length && !d.roleOpts.length" class="text-secondary">—</span>
                    <span v-for="o in p.overrides" :key="'o' + o.id" :class="`badge bg-${o.allowed ? 'green' : 'red'}-lt z-ovr-pill`" :title="o.allowed ? t('Allow') : t('Deny')"><i :class="`ti ti-${o.allowed ? 'key' : 'key-off'} me-1`"></i>{{ t(o.label) }}
                      <form v-if="d.manage" method="post" :action="act(`overrides/${o.id}/remove`)" class="d-inline"><button class="z-pill-x" type="submit" :aria-label="t('Remove override')" :title="t('Remove override')"><i class="ti ti-x"></i></button></form>
                    </span>
                    <div v-if="p.canAdd.length" class="dropdown d-inline-block">
                      <button class="badge z-role-add" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t('Add a role')" :aria-label="t('Add a role')"><i class="ti ti-plus"></i></button>
                      <div class="dropdown-menu">
                        <template v-for="r in p.canAdd" :key="r.key">
                          <h6 v-if="d.memberWikis.length" class="dropdown-header">{{ t(r.label) }}</h6>
                          <form v-for="[wk, lab] in [['', d.memberWikis.length ? t('Whole event') : t(r.label)], ...d.memberWikis.map((w: any) => [w.wiki, w.name])]" :key="r.key + wk" method="post" :action="act('members')"><input type="hidden" name="username" :value="p.user.username"><input type="hidden" name="role" :value="r.key"><input v-if="wk" type="hidden" name="wiki" :value="wk"><button class="dropdown-item" type="submit">{{ lab }}</button></form>
                        </template>
                      </div>
                    </div>
                  </div>
                </td>
                <template v-if="d.staffView">
                  <td class="z-p-status">
                    <div class="d-flex flex-wrap gap-1">
                      <span v-if="p.block" class="badge bg-red-lt" :title="p.block.reason || t('No reason given')"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span>
                      <span v-else class="text-secondary">{{ t('Active') }}</span>
                    </div>
                  </td>
                  <td class="text-secondary text-nowrap z-p-since">{{ p.since ? fd(p.since) : p.block ? fd(p.block.createdAt) : '—' }}</td>
                </template>
                <template v-else>
                  <td class="text-end">{{ p.progress.entries ? fmt(p.progress.entries) : '—' }}</td>
                  <td class="text-end text-green">{{ p.progress.accepted ? fmt(p.progress.accepted) : '—' }}</td>
                </template>
                <td class="z-p-act">
                  <div class="dropdown">
                    <button class="btn btn-sm btn-ghost-secondary btn-icon" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :aria-label="t('Actions')"><i class="ti ti-dots-vertical"></i></button>
                    <div class="dropdown-menu dropdown-menu-end">
                      <a class="dropdown-item" :href="`${base}/submissions?view=list&participant=${p.user.id}`"><i class="ti ti-files me-2"></i>{{ t('Entries') }}</a>
                      <a class="dropdown-item" :href="p.talk" target="_blank" rel="noopener"><i class="ti ti-message-circle me-2"></i>{{ t('Talk page on the wiki') }}</a>
                      <a class="dropdown-item" :href="p.contribs" target="_blank" rel="noopener"><i class="ti ti-history me-2"></i>{{ t('Contributions') }}</a>
                      <a v-if="p.chat" class="dropdown-item" :href="p.chat" target="_blank"><i class="ti ti-messages me-2"></i>{{ t('Chat') }}</a>
                      <button v-if="d.manage" class="dropdown-item" type="button" data-bs-toggle="collapse" :data-bs-target="`#${tid}-p${p.user.id}`" aria-expanded="false" :aria-controls="`${tid}-p${p.user.id}`"><i class="ti ti-key me-2"></i>{{ t('Permission overrides') }}</button>
                      <form v-if="d.canBlock && p.block" method="post" :action="act(`blocks/${p.block.id}/lift`)"><button class="dropdown-item" type="submit"><i class="ti ti-lock-open me-2"></i>{{ t('Unblock') }}</button></form>
                      <form v-else-if="d.canBlock" method="post" :action="act('blocks')" :data-confirm="t('Block {user} from this event?', { user: p.user.username })"><input type="hidden" name="username" :value="p.user.username"><button class="dropdown-item text-danger" type="submit"><i class="ti ti-ban me-2"></i>{{ t('Block from this event') }}</button></form>
                    </div>
                  </div>
                </td>
              </tr>
              <tr v-if="d.manage" :id="`${tid}-p${p.user.id}`" class="collapse z-person-panel">
                <td colspan="5">
                  <div class="row g-3">
                    <div class="col-lg-7">
                      <div class="subheader mb-2">{{ t('Permission overrides') }}</div>
                      <form method="post" :action="act('overrides')" class="d-flex gap-2">
                        <input type="hidden" name="username" :value="p.user.username">
                        <select class="form-select form-select-sm" name="permission" :aria-label="t('Permission')">
                          <option v-for="o in d.overridable" :key="o.key" :value="o.key">{{ t(o.label) }}</option>
                        </select>
                        <select class="form-select form-select-sm w-auto" name="allowed" :aria-label="t('Effect')">
                          <option value="true">{{ t('Allow') }}</option>
                          <option value="false">{{ t('Deny') }}</option>
                        </select>
                        <button class="btn btn-sm btn-outline-primary" type="submit">{{ t('Save') }}</button>
                      </form>
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </template>
        </tbody>
      </table>
    </div>
    <div v-if="d.page.pages > 1" class="card-footer d-flex align-items-center gap-2">
      <span class="text-secondary small me-auto">{{ t('{a}–{b} of {n}', { a: fmt((d.page.no - 1) * d.page.per + 1), b: fmt(Math.min(d.page.no * d.page.per, d.page.shown)), n: fmt(d.page.shown) }) }}</span>
      <RouterLink v-if="d.page.no > 1" class="btn btn-sm" :to="pageHref(d.page.no - 1)"><i class="ti ti-chevron-left"></i>{{ t('Previous') }}</RouterLink>
      <RouterLink v-if="d.page.no < d.page.pages" class="btn btn-sm" :to="pageHref(d.page.no + 1)">{{ t('Next') }}<i class="ti ti-chevron-right"></i></RouterLink>
    </div>
  </div>
</template>
