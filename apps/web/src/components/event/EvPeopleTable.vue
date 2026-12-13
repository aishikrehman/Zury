<!-- An event's people as a table, with the team's tools on each row.
     only: '' (the People tab), 'participants' or 'staff' (organizers, reviewers… on the front page). The rows are
     worked out by /api/events/:id/participants; the forms are sent in place and the table is read again. The role
     filter, the name search and the pages change the address's query (the page reads it again, no reload).
     The team (manageParticipants / manageEvent) also sees how each person came in (a badge, and a filter), its private
     notes on each person (edited in place), and ticks people to act on many at once (one confirm, a count back). -->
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
const { t, tn, fmt, fd, fdt } = evText(props.event);
const route = useRoute();
const router = useRouter();
const base = computed(() => props.event.base as string);
const tid = 'pt' + Math.random().toString(36).slice(2, 7);

const d = shallowRef<any>(null);
async function load() {
  const own = props.only === 'staff' ? { only: 'staff' } : { ...(route.query as Record<string, unknown>), ...(props.only ? { only: props.only } : {}) };
  try { d.value = await api<any>(evApi(props.event, 'participants', own)); } catch (e) { if (e instanceof ApiError && [401, 403, 404].includes(e.status)) emit('missing'); }
}
watch(() => (props.only === 'staff' ? '' : route.fullPath), load, { immediate: true });

const q = ref(typeof route.query.q === 'string' ? route.query.q : '');
watch(() => route.query.q, (v) => { if (document.activeElement?.id !== `${tid}-q`) q.value = typeof v === 'string' ? v : ''; });
function go(next: { show?: string; via?: string; q?: string; page?: number; sort?: string }) {
  const show = next.show ?? (d.value ? d.value.filter.show : '');
  const sort = next.sort ?? (d.value ? d.value.filter.sort || '' : '');
  const via = next.via ?? (d.value ? d.value.filter.via || '' : '');
  const qq = (next.q ?? q.value).trim();
  const query: Record<string, string> = {};
  if (show) query.show = show;
  if (via) query.via = via;
  if (qq) query.q = qq;
  if (sort === 'points') query.sort = sort;
  if (next.page && next.page > 1) query.page = String(next.page);
  if (props.only === 'staff') return `${base.value}/participants${Object.keys(query).length ? '?' + new URLSearchParams(query) : ''}`;
  return { path: route.path, query };
}
let timer = 0;
function typed() { clearTimeout(timer); timer = window.setTimeout(() => { void router.replace(go({ q: q.value }) as any); }, 300); }
function searchNow() { clearTimeout(timer); void router.replace(go({ q: q.value }) as any); }
const pageHref = (n: number) => router.resolve(go({ page: n }) as any).fullPath;
const filtered = computed(() => !!(d.value && (d.value.filter.show || d.value.filter.via || d.value.filter.q)));

const EXTRA: Record<string, [string, string][]> = { words: [['words', 'Words']], proofread: [['proofread', 'Proofread'], ['validated', 'Validated'], ['reverted', 'Reverted']], photos: [['photos', 'Photos']], entries: [] };
const extras = computed<[string, string][]>(() => (d.value && d.value.board ? EXTRA[d.value.board.figure] || [] : []));
const cols = computed(() => {
  const x = d.value;
  if (!x) return 5;
  return (bulkOn.value ? 1 : 0) + 3 + (x.staffView || !x.board ? 2 : 0) + (x.board ? 5 + extras.value.length : 0);
});
const byPoints = computed(() => !!(d.value && d.value.board && d.value.board.sort === 'points'));
const medal = (p: any) => (byPoints.value && p.score && p.score.rank >= 1 && p.score.rank <= 3 ? `is-${p.score.rank}` : '');
const profile = (p: any) => `/users/${encodeURIComponent(p.user.username).replace(/%20/g, '_')}`;
function figs(p: any): { k: string; label: string; n: number; href?: string }[] {
  const s = d.value && d.value.board ? p.score || {} : p.progress;
  if (!s || (!p.roles.some((m: any) => m.role === 'participant') && !(p.score && (p.score.rank || p.score.entries)))) return [];
  const out: { k: string; label: string; n: number; href?: string }[] = [{ k: 'ent', label: 'Entries', n: s.entries || 0, href: `${base.value}/submissions?view=list&participant=${p.user.id}` }, { k: 'acc', label: 'Accepted', n: s.accepted || 0 }];
  if (d.value.board) {
    const x = extras.value.find(([k]) => k !== 'photos');
    if (x) out.push({ k: x[0], label: x[1], n: s[x[0]] || 0 });
    out.push({ k: 'pts', label: 'Points', n: s.points || 0 });
  }
  return out;
}
const resetTo = computed(() => ({ path: route.path, query: d.value && d.value.filter.sort === 'points' ? { sort: 'points' } : {} }));
const busyTitle = (b: any) => (b && b.until ? t('Busy until {when}', { when: fd(b.until) }) : t('Busy now'));
const srcOf = (k: string) => (d.value && k ? (d.value.sources || []).find((x: any) => x.key === k) : null);

const ticked = ref<number[]>([]);
const pageIds = computed<number[]>(() => (d.value ? d.value.rows.filter((p: any) => !p.section).map((p: any) => p.user.id) : []));
const bulkOn = computed(() => !!(d.value && d.value.team && !cards.value));
const allOnPage = computed(() => pageIds.value.length > 0 && pageIds.value.every((id) => ticked.value.includes(id)));
function tickPage(on: boolean) { ticked.value = on ? [...new Set([...ticked.value, ...pageIds.value])] : ticked.value.filter((id) => !pageIds.value.includes(id)); }
function tickAll() { ticked.value = [...(d.value?.ids || [])]; }
const bulkAction = ref('');
const bulkResult = ref<any>(null);
const bulkAsk = computed(() => tn('Do this for {n} person?', 'Do this for {n} people?', ticked.value.length, { n: fmt(ticked.value.length) }));
const bulkReady = computed(() => !!bulkAction.value && ticked.value.length > 0);

const noteFor = ref(0);
const noteText = ref('');
function openNote(p: any) { noteFor.value = p.user.id; noteText.value = p.note ? p.note.text : ''; }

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
const cards = ref(props.only === '' && loadPref('zury.people.view') === 'cards');
function setCards(v: boolean) { cards.value = v; store('zury.people.view', v ? 'cards' : 'table'); }
const groups = computed(() => {
  const out: { key: string; head: any; items: any[] }[] = [];
  for (const p of (d.value ? d.value.rows : [])) {
    if (p.section) out.push({ key: p.section, head: p, items: [] });
    else { if (!out.length) out.push({ key: 'all', head: null, items: [] }); out[out.length - 1].items.push(p); }
  }
  return out.filter((g) => g.items.length);
});
const onSubmit = submitter(async (r: Reply, form: HTMLFormElement) => {
  if (form.classList.contains('z-note-form')) {
    if (r.ok !== false && d.value) {
      const id = Number((form.elements.namedItem('user') as HTMLInputElement).value);
      d.value = { ...d.value, rows: d.value.rows.map((p: any) => (p.user && p.user.id === id ? { ...p, note: r.note || null } : p)) };
      noteFor.value = 0;
    }
    return;
  }
  if (r.ok !== false && form.classList.contains('z-add-form')) who.value = '';
  if (form.classList.contains('z-bulk-form')) {
    bulkResult.value = r;
    const failed = new Set(((r.failed || []) as any[]).map((x) => x.username));
    const name = new Map<number, string>(d.value ? d.value.rows.filter((p: any) => !p.section).map((p: any) => [p.user.id, p.user.username]) : []);
    ticked.value = r.ok === false && !r.done ? ticked.value : ticked.value.filter((id) => failed.has(name.get(id) || ''));
  }
  await load();
});
</script>

<template>
  <div v-if="d" class="card" @submit="onSubmit">
    <div :class="['card-header z-ppl-head', d.only === 'staff' && 'is-staff']">
      <h3 v-if="d.only === 'staff'" class="card-title"><i class="ti ti-users-group me-2"></i>{{ t('Organizers and reviewers') }}</h3>
      <div v-else class="z-ppl-find">
        <form class="input-icon z-ppl-q" role="search" @submit.prevent="searchNow">
          <span class="input-icon-addon"><i class="ti ti-search"></i></span>
          <input :id="`${tid}-q`" v-model="q" class="form-control" type="search" name="q" enterkeyhint="search" autocomplete="off" :placeholder="t('Find a person')" :aria-label="t('Find a person')" @input="typed">
        </form>
        <form class="z-people-filter" @submit.prevent>
          <select class="form-select" name="show" :aria-label="t('Role')" :value="d.filter.show" @change="router.push(go({ show: ($event.target as HTMLSelectElement).value }) as any)">
            <option value="">{{ t('All') }} ({{ fmt(d.filter.total) }})</option>
            <option v-for="r in d.filter.roles" :key="r.key" :value="r.key">{{ t(r.label) }} ({{ fmt(r.n) }})</option>
            <option v-if="d.filter.blocked" value="blocked">{{ t('Blocked') }} ({{ fmt(d.filter.blocked) }})</option>
          </select>
          <select v-if="d.sources && d.sources.length" class="form-select" name="via" :aria-label="t('How they came')" :value="d.filter.via" @change="router.push(go({ via: ($event.target as HTMLSelectElement).value }) as any)">
            <option value="">{{ t('How they came') }}</option>
            <option v-for="x in d.sources" :key="x.key" :value="x.key">{{ t(x.label) }} ({{ fmt(x.n) }})</option>
          </select>
        </form>
        <RouterLink v-if="filtered" class="btn btn-icon btn-ghost-danger z-f-reset" :to="resetTo" :title="t('Reset filters')" :aria-label="t('Reset filters')" @click="q = ''"><i class="ti ti-filter-off"></i></RouterLink>
      </div>
      <div v-if="d.only === ''" class="z-ppl-view">
        <div v-if="d.board" class="btn-group z-seg z-sort-seg" role="group" :aria-label="t('Sort')"><button type="button" :class="['btn', d.board.sort === 'points' && 'active']" :aria-pressed="d.board.sort === 'points'" @click="router.replace(go({ sort: 'points', page: 1 }) as any)"><i class="ti ti-sort-descending-numbers"></i><span>{{ t('By points') }}</span></button><button type="button" :class="['btn', d.board.sort !== 'points' && 'active']" :aria-pressed="d.board.sort !== 'points'" @click="router.replace(go({ sort: 'name', page: 1 }) as any)"><i class="ti ti-sort-ascending-letters"></i><span>{{ t('By name') }}</span></button></div>
        <div class="btn-group z-seg z-view-seg" role="group" :aria-label="t('View')"><button type="button" :class="['btn btn-icon', !cards && 'active']" :title="t('Table')" :aria-label="t('Table')" :aria-pressed="!cards" @click="setCards(false)"><i class="ti ti-table"></i></button><button type="button" :class="['btn btn-icon', cards && 'active']" :title="t('Cards')" :aria-label="t('Cards')" :aria-pressed="cards" @click="setCards(true)"><i class="ti ti-layout-grid"></i></button></div>
      </div>
      <div v-if="d.canImport || d.canMessage || d.roleOpts.length" class="z-ppl-acts">
        <form v-if="d.canImport" method="post" :action="act('import')"><button class="btn btn-outline-primary" type="submit" :title="t('Import from the wiki page')"><i class="ti ti-download"></i><span>{{ t('Import from the wiki page') }}</span></button></form>
        <a v-if="d.canMessage" :href="`${base}/message`" class="btn btn-outline-primary" :title="t('Message')"><i class="ti ti-mail"></i><span>{{ t('Message') }}</span></a>
        <button v-if="d.roleOpts.length" class="btn btn-primary" type="button" data-bs-toggle="collapse" :data-bs-target="`#${tid}-add`" aria-expanded="false" :aria-controls="`${tid}-add`"><i class="ti ti-user-plus"></i><span>{{ t('Add person') }}</span></button>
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

    <div v-if="bulkOn && (ticked.length || bulkResult)" class="card-body border-bottom">
      <div v-if="bulkResult && bulkResult.failed && bulkResult.failed.length" class="alert alert-warning mb-2" role="status">
        <div class="d-flex align-items-start gap-2"><i class="ti ti-alert-triangle"></i><div class="flex-fill">{{ t('{done} done, {failed} failed.', { done: fmt(bulkResult.done || 0), failed: fmt(bulkResult.failed.length) }) }}
          <ul class="mb-0 small"><li v-for="x in bulkResult.failed.slice(0, 20)" :key="x.username">{{ x.username }} — {{ t(x.error) }}</li></ul></div>
          <button type="button" class="btn-close" :aria-label="t('Close')" @click="bulkResult = null"></button></div>
      </div>
      <form v-if="ticked.length" method="post" :action="act('bulk')" class="row g-2 align-items-end z-bulk-form" :data-confirm="bulkAsk">
        <input type="hidden" name="ids" :value="ticked.join(',')">
        <div class="col-12 d-flex align-items-center gap-2 flex-wrap">
          <span class="badge bg-blue-lt"><i class="ti ti-checkbox me-1"></i>{{ tn('{n} chosen', '{n} chosen', ticked.length, { n: fmt(ticked.length) }) }}</span>
          <button v-if="d.ids && d.ids.length > ticked.length" type="button" class="btn btn-sm btn-ghost-primary" @click="tickAll"><i class="ti ti-checks me-1"></i>{{ t('All {n} that match', { n: fmt(d.ids.length) }) }}</button>
          <button type="button" class="btn btn-sm btn-ghost-secondary" @click="ticked = []"><i class="ti ti-x me-1"></i>{{ t('Clear') }}</button>
        </div>
        <div class="col-12 col-sm-6 col-md-3">
          <label class="form-label" :for="`${tid}-ba`">{{ t('Action') }}</label>
          <select :id="`${tid}-ba`" v-model="bulkAction" class="form-select" name="action" required>
            <option value="" disabled>{{ t('Choose…') }}</option>
            <option value="remove">{{ t('Remove from the event') }}</option>
            <option v-if="d.canBlock" value="block">{{ t('Block from this event') }}</option>
            <option v-if="d.roleOpts.length" value="role">{{ t('Give a role') }}</option>
            <option v-if="d.canMessage" value="message">{{ t('Message') }}</option>
          </select>
        </div>
        <template v-if="bulkAction === 'role'">
          <div class="col-6 col-md-3">
            <label class="form-label" :for="`${tid}-br`">{{ t('Role') }}</label>
            <select :id="`${tid}-br`" class="form-select" name="role"><option v-for="r in d.roleOpts" :key="r.key" :value="r.key">{{ t(r.label) }}</option></select>
          </div>
          <div v-if="d.memberWikis.length" class="col-6 col-md-3">
            <label class="form-label" :for="`${tid}-bw`">{{ t('For') }}</label>
            <select :id="`${tid}-bw`" class="form-select" name="wiki"><option value="">{{ t('Whole event') }}</option><option v-for="w in d.memberWikis" :key="w.wiki" :value="w.wiki">{{ w.name }}</option></select>
          </div>
        </template>
        <div v-else-if="bulkAction === 'block'" class="col-12 col-md">
          <label class="form-label" :for="`${tid}-bb`">{{ t('Reason') }}</label>
          <input :id="`${tid}-bb`" class="form-control" name="reason" maxlength="500" :placeholder="t('Optional')">
        </div>
        <template v-else-if="bulkAction === 'message'">
          <div class="col-12 col-sm-6 col-md-3">
            <label class="form-label" :for="`${tid}-bm`">{{ t('Send as') }}</label>
            <select :id="`${tid}-bm`" class="form-select" name="method"><option value="bell">{{ t('Zury notification') }}</option><option value="talk">{{ t('Talk page') }}</option><option value="email">{{ t('Email') }}</option></select>
          </div>
          <div class="col-12 col-md">
            <label class="form-label" :for="`${tid}-bs`">{{ t('Subject') }}</label>
            <input :id="`${tid}-bs`" class="form-control" name="subject" required minlength="3" maxlength="200">
          </div>
          <div class="col-12">
            <label class="form-label" :for="`${tid}-bt`">{{ t('Message') }}</label>
            <textarea :id="`${tid}-bt`" class="form-control" name="body" rows="3" required minlength="3" maxlength="10000"></textarea>
          </div>
        </template>
        <div class="col-12 col-md-auto"><button class="btn btn-primary w-100" type="submit" :disabled="!bulkReady"><i class="ti ti-player-play me-1"></i>{{ t('Apply') }}</button></div>
      </form>
    </div>

    <div v-if="cards" class="card-body z-team z-ppl-cards">
      <div v-if="!groups.length" class="z-ppl-empty"><i class="ti ti-users"></i><span>{{ filtered ? t('Nothing matches these filters') : t('No members yet.') }}</span><RouterLink v-if="filtered" class="btn btn-sm" :to="resetTo" @click="q = ''"><i class="ti ti-filter-off"></i>{{ t('Reset filters') }}</RouterLink></div>
      <section v-for="g in groups" :key="g.key" :class="`z-team-sec z-sec-${g.key}`">
        <h4 v-if="g.head" class="z-team-h"><i :class="`ti ti-${g.head.icon}`"></i>{{ t(g.head.label) }}<span class="z-team-n">{{ fmt(g.head.n) }}</span></h4>
        <div class="z-team-grid">
          <div v-for="p in g.items" :key="p.user.id" :class="['z-tm z-pc', medal(p)]">
            <div class="z-pc-top">
              <span class="z-pc-av"><EvAvatar :u="p.user" size="lg" /><span v-if="p.score && p.score.rank" :class="['z-medal z-pc-rank', medal(p)]" :title="t('Rank')">{{ fmt(p.score.rank) }}</span></span>
              <span class="z-tm-body">
                <a class="z-tm-name" :href="profile(p)" :title="p.user.username">{{ p.user.username }}</a>
                <span class="z-tm-rights"><span v-for="m in p.roles.filter((r: any) => r.role !== g.key)" :key="m.id" :class="`badge bg-${m.color}-lt`">{{ t(m.label) }}{{ m.wiki ? ` · ${m.wiki}` : '' }}</span><span v-if="p.team" class="badge bg-azure-lt"><i class="ti ti-users-group me-1"></i>{{ p.team }}</span><span v-if="p.block" class="badge bg-red-lt"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span><span v-if="p.busy" class="badge bg-orange-lt" :title="busyTitle(p.busy)"><i class="ti ti-coffee me-1"></i>{{ t('Busy now') }}</span></span>
              </span>
              <a v-if="p.chat" class="btn btn-sm btn-icon btn-ghost-secondary z-pc-chat" :href="p.chat" target="_blank" :title="t('Chat')" :aria-label="t('Chat')"><i class="ti ti-messages"></i></a>
            </div>
            <div v-if="figs(p).length" class="z-pc-figs">
              <component :is="f.href ? 'a' : 'span'" v-for="f in figs(p)" :key="f.k" :href="f.href" :class="[`z-pc-fig is-${f.k}`, !f.n && 'is-nil']"><b>{{ f.n ? fmt(f.n) : '—' }}</b><small>{{ t(f.label) }}</small></component>
            </div>
          </div>
        </div>
      </section>
    </div>
    <div v-else class="table-responsive">
      <table id="people-table" :class="['table table-vcenter card-table z-no-stack', byPoints && 'is-by-points']">
        <thead><tr><th v-if="bulkOn" class="w-1"><input class="form-check-input m-0 align-middle" type="checkbox" :checked="allOnPage" :aria-label="t('Choose everyone on this page')" :title="t('Choose everyone on this page')" @change="tickPage(($event.target as HTMLInputElement).checked)"></th><th v-if="d.board" class="w-1 text-end">{{ t('Rank') }}</th><th>{{ t('User') }}</th><th>{{ t('Roles') }}</th><template v-if="d.staffView"><th>{{ t('Status') }}</th><th>{{ t('Since') }}</th></template><template v-else-if="!d.board"><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th></template><template v-if="d.board"><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Pending') }}</th><th v-for="[k, label] in extras" :key="k" class="text-end">{{ t(label) }}</th><th class="text-end">{{ t('Points') }}</th></template><th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th></tr></thead>
        <tbody>
          <tr v-if="!d.rows.length" class="z-ppl-none"><td :colspan="cols"><div class="z-ppl-empty"><i class="ti ti-users"></i><span>{{ filtered ? t('Nothing matches these filters') : t('No members yet.') }}</span><RouterLink v-if="filtered" class="btn btn-sm" :to="resetTo" @click="q = ''"><i class="ti ti-filter-off"></i>{{ t('Reset filters') }}</RouterLink></div></td></tr>
          <template v-for="(p, i) in d.rows" :key="p.section ? 's-' + p.section + i : 'u-' + p.user.id">
            <tr v-if="p.section" :class="`z-role-sec z-sec-${p.section}`"><td :colspan="cols"><i :class="`ti ti-${p.icon} me-2`"></i>{{ t(p.label) }}<span class="badge ms-2">{{ fmt(p.n) }}</span></td></tr>
            <template v-else>
              <tr :class="['z-person-row', medal(p), { 'has-score': d.board }]">
                <td v-if="bulkOn" class="w-1 z-p-pick"><input v-model="ticked" class="form-check-input m-0 align-middle" type="checkbox" :value="p.user.id" :aria-label="t('Choose {user}', { user: p.user.username })"></td>
                <td v-if="d.board" class="text-end z-p-rank"><span v-if="p.score && p.score.rank" :class="['z-medal', medal(p)]">{{ fmt(p.score.rank) }}</span><span v-else class="z-nil">—</span></td>
                <td class="z-p-user">
                  <div class="d-flex align-items-center">
                    <span class="me-2"><EvAvatar :u="p.user" size="sm" /></span>
                    <div class="min-w-0">
                      <a class="z-p-name" :href="profile(p)">{{ p.user.username }}</a>
                      <span v-if="p.team" class="badge bg-azure-lt ms-1"><i class="ti ti-users-group me-1"></i>{{ p.team }}</span>
                      <span v-if="p.busy" class="badge bg-orange-lt ms-1" :title="busyTitle(p.busy)"><i class="ti ti-coffee me-1"></i>{{ t('Busy now') }}</span><span v-if="p.via && p.via !== 'unknown' && srcOf(p.via)" :class="`badge bg-${srcOf(p.via).color}-lt ms-1 z-via`" :title="t(srcOf(p.via).label)" role="img" :aria-label="t(srcOf(p.via).label)"><i :class="`ti ti-${srcOf(p.via).icon}`"></i></span>
                      <div v-if="p.details" class="small text-secondary">{{ p.details }}</div>
                      <form v-if="d.team && noteFor === p.user.id" method="post" :action="act('notes')" class="z-note-form mt-1">
                        <input type="hidden" name="user" :value="p.user.id">
                        <textarea v-model="noteText" class="form-control form-control-sm" name="note" rows="2" maxlength="1000" :aria-label="t('Note for organizers')" :placeholder="t('Only the organizers see this.')"></textarea>
                        <div class="d-flex align-items-center gap-1 mt-1"><span class="small text-secondary me-auto">{{ fmt(noteText.length) }}/{{ fmt(1000) }}</span><button type="button" class="btn btn-sm btn-ghost-secondary" @click="noteFor = 0">{{ t('Cancel') }}</button><button class="btn btn-sm btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
                      </form>
                      <div v-else-if="d.team && p.note" class="small mt-1 d-flex align-items-start gap-1"><i class="ti ti-note text-yellow mt-1"></i><span class="min-w-0"><span style="white-space: pre-wrap">{{ p.note.text }}</span> <span class="text-secondary">— {{ p.note.by }}, {{ fdt(p.note.at) }}</span></span><button type="button" class="btn btn-sm btn-ghost-secondary btn-icon ms-auto" :title="t('Edit note')" :aria-label="t('Edit note')" @click="openNote(p)"><i class="ti ti-pencil"></i></button></div>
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
                      <span v-if="p.block && p.block.auto" class="badge bg-red-lt" :title="p.block.auto === 'wiki' ? t('Blocked on the wiki') : t('Too many rejected entries in a row')"><i class="ti ti-user-x me-1"></i>{{ t('Disqualified') }}</span>
                      <span v-else-if="p.block" class="badge bg-red-lt" :title="p.block.reason || t('No reason given')"><i class="ti ti-ban me-1"></i>{{ t('Blocked') }}</span>
                      <span v-else class="text-secondary">{{ t('Active') }}</span>
                    </div>
                  </td>
                  <td class="text-secondary text-nowrap z-p-since">{{ p.since ? fd(p.since) : p.block ? fd(p.block.createdAt) : '—' }}</td>
                </template>
                <template v-else-if="!d.board">
                  <td :class="['text-end z-p-ent z-p-num', !p.progress.entries && 'is-nil']" :title="t('Entries')"><i class="ti ti-file-text z-p-ic"></i>{{ p.progress.entries ? fmt(p.progress.entries) : '—' }}</td>
                  <td :class="['text-end text-green z-p-acc z-p-num', !p.progress.accepted && 'is-nil']" :title="t('Accepted')"><i class="ti ti-circle-check z-p-ic"></i>{{ p.progress.accepted ? fmt(p.progress.accepted) : '—' }}</td>
                </template>
                <template v-if="d.board">
                  <td :class="['text-end z-p-num', !(p.score && p.score.entries) && 'is-nil']" :data-label="t('Entries')">{{ p.score && p.score.entries ? fmt(p.score.entries) : '—' }}</td>
                  <td :class="['text-end text-green z-p-num', !(p.score && p.score.accepted) && 'is-nil']" :data-label="t('Accepted')">{{ p.score && p.score.accepted ? fmt(p.score.accepted) : '—' }}</td>
                  <td :class="['text-end text-orange z-p-num', !(p.score && p.score.pending) && 'is-nil']" :data-label="t('Pending')">{{ p.score && p.score.pending ? fmt(p.score.pending) : '—' }}</td>
                  <td v-for="[k, label] in extras" :key="k" :class="['text-end z-p-num', !(p.score && p.score[k]) && 'is-nil']" :data-label="t(label)">{{ p.score && p.score[k] ? fmt(p.score[k]) : '—' }}</td>
                  <td :class="['text-end fw-bold z-p-num z-p-pts', !(p.score && p.score.points) && 'is-nil']" :data-label="t('Points')">{{ p.score && p.score.points ? fmt(p.score.points) : '—' }}</td>
                </template>
                <td class="z-p-act">
                  <div class="dropdown">
                    <button class="btn btn-sm btn-ghost-secondary btn-icon" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :aria-label="t('Actions')"><i class="ti ti-dots-vertical"></i></button>
                    <div class="dropdown-menu dropdown-menu-end">
                      <a class="dropdown-item" :href="profile(p)"><i class="ti ti-user me-2"></i>{{ t('Profile') }}</a>
                      <a class="dropdown-item" :href="`${base}/submissions?view=list&participant=${p.user.id}`"><i class="ti ti-files me-2"></i>{{ t('Entries') }}</a>
                      <button v-if="d.team" class="dropdown-item" type="button" @click="openNote(p)"><i class="ti ti-note me-2"></i>{{ p.note ? t('Edit note') : t('Add a note') }}</button>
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
                <td :colspan="cols">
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
