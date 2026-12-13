<!-- Settings: a section menu on the left (a strip on phones), each
     section a card of rows: what it is on the left, the control on the right. Each part saves in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { api, ApiError } from '@/lib/api';
import { shell, text } from '@/lib/shell';
import { display } from '@zury/shared';
import { setTitle } from '@/lib/title';
import { sayReply } from '@/components/event/orgPost';
import EvAvatar from '@/components/event/EvAvatar.vue';
import AccountHeader from './AccountHeader.vue';
import BusyToggle from '@/components/BusyToggle.vue';
import { toLogin } from './signIn';
import { pwa, install, pushable as canPush, pushOn, setPush } from './pwa';

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const S = shallowRef<Record<string, any> | null>(null);
const saved = ref(false);
interface Lang { value: string; text: string; local: string }
const langs = ref<Lang[]>([]);
setTitle('Settings — Zury');

async function load() {
  try {
    S.value = await api('/api/user/settings');
    langCode.value = S.value!.me.preferredLanguage || '';
    langQuery.value = langCode.value ? S.value!.languageName || langCode.value : '';
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) toLogin(); else throw e;
  }
}
load();

const sections = [['account', 'user-circle', 'Account'], ['messages', 'mail', 'Messages'], ['notifications', 'bell', 'Notifications'], ['reviewing', 'coffee', 'Reviewing'], ['access', 'accessible', 'Accessibility'], ['device', 'device-mobile', 'App'], ['calendar', 'calendar-plus', 'Calendar'], ['my-data', 'shield-lock', 'My data']];
const tabIds = sections.map((x) => x[0]);
const fromHash = () => { const h = location.hash.slice(1); return tabIds.includes(h) ? h : tabIds[0]; };
const tab = ref(fromHash());
function pick(id: string) {
  tab.value = id;
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${id}`);
}
const onHash = () => { tab.value = fromHash(); };
onMounted(() => window.addEventListener('hashchange', onHash));
onBeforeUnmount(() => window.removeEventListener('hashchange', onHash));

const eraseDlg = ref<HTMLDialogElement | null>(null);
const eraseTyped = ref('');
const eraseBusy = ref(false);
const eraseMatch = computed(() => !!S.value && eraseTyped.value.trim().replace(/_/g, ' ') === S.value.me.username);
const eraseSure = ref(false);
const eraseWait = ref(0);
let eraseTimer: ReturnType<typeof setInterval> | undefined;
watch([eraseMatch, eraseSure], ([m, s]) => {
  clearInterval(eraseTimer);
  if (!m || !s) { eraseWait.value = 0; return; }
  eraseWait.value = 5;
  eraseTimer = setInterval(() => { eraseWait.value -= 1; if (eraseWait.value <= 0) clearInterval(eraseTimer); }, 1000);
});
const eraseReady = computed(() => eraseMatch.value && eraseSure.value && eraseWait.value <= 0);
function eraseOpen() { eraseTyped.value = ''; eraseSure.value = false; eraseDlg.value?.showModal(); }
async function eraseNow() {
  if (!eraseReady.value || eraseBusy.value) return;
  eraseBusy.value = true;
  try {
    const r = await api('/api/user/settings/erase', { method: 'POST', body: { username: eraseTyped.value } });
    if (!r.erased) { sayReply(r); return; }
    try { localStorage.clear(); sessionStorage.clear(); } catch {}
    location.assign('/');
  } catch (e) {
    sayReply({ ok: false, danger: e instanceof ApiError && e.status === 429 ? t('Too many tries. Try again later.') : t('Could not delete your data. Try again later.') } as any);
  } finally { eraseBusy.value = false; }
}

const pushable = canPush();
const pushChecked = ref(false);
const pushBusy = ref(false);
const pushNote = ref('');
const pushHint = computed(() => pushNote.value || (!pushable ? t('This browser cannot do it.') : typeof Notification !== 'undefined' && Notification.permission === 'denied' ? t('Blocked in this browser’s settings.') : t('Even when Zury is closed.')));
onMounted(async () => { pushChecked.value = await pushOn().catch(() => false); });
async function togglePush(e: Event) {
  const on = (e.target as HTMLInputElement).checked;
  pushBusy.value = true;
  pushNote.value = '';
  try {
    await setPush(on);
    pushChecked.value = on;
  } catch {
    pushChecked.value = false;
    (e.target as HTMLInputElement).checked = false;
    if (typeof Notification === 'undefined' || Notification.permission !== 'denied') pushNote.value = t('Could not turn it on. Try again later.');
  }
  pushBusy.value = false;
}

const langCode = ref('');
const langQuery = ref('');
const langOpen = ref(false);
const langAt = ref(-1);
const langChoices = computed<Lang[]>(() => [{ value: '', text: t('Default'), local: '' }, ...langs.value]);
const langLabel = (l: Lang) => (l.value ? l.local || l.text : l.text);
function pickLang(l: Lang) {
  langCode.value = l.value;
  langQuery.value = l.value ? langLabel(l) : '';
  langOpen.value = false;
  langAt.value = -1;
  saved.value = false;
}
function typedLang(q: string) {
  langQuery.value = q;
  langOpen.value = true;
  langAt.value = -1;
  saved.value = false;
  findLangs(q);
}
function langKey(e: KeyboardEvent) {
  const n = langChoices.value.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    langOpen.value = true;
    const at = langAt.value;
    langAt.value = e.key === 'ArrowDown' ? (at + 1) % n : at <= 0 ? n - 1 : at - 1;
  } else if (e.key === 'Enter' && langOpen.value && langAt.value >= 0) {
    e.preventDefault();
    pickLang(langChoices.value[langAt.value]);
  } else if (e.key === 'Escape' && langOpen.value) {
    e.stopPropagation();
    langOpen.value = false;
  }
}
function langValue(): string {
  const q = langQuery.value.trim();
  if (!q) return '';
  const low = q.toLowerCase();
  const chosen = langs.value.find((l) => l.value === langCode.value);
  if (langCode.value && (q === langLabel(chosen || { value: langCode.value, text: '', local: S.value?.languageName || '' }) || low === langCode.value)) return langCode.value;
  const hit = langs.value.find((l) => [l.value, l.text, l.local, ...l.text.split(' · ')].some((x) => x && x.toLowerCase() === low));
  return hit ? hit.value : q;
}

const formBody = (e: SubmitEvent) => {
  const body: Record<string, unknown> = Object.fromEntries(new FormData(e.target as HTMLFormElement).entries());
  const by = e.submitter as HTMLButtonElement | null;
  if (by && by.name) body[by.name] = by.value;
  return body;
};

const avatarFile = computed(() => {
  const u = String((S.value && S.value.me && S.value.me.avatarUrl) || '');
  if (!u) return '';
  const m = /\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)/.exec(u) || /Special:FilePath\/([^/?#]+)/.exec(u);
  return m ? 'File:' + decodeURIComponent(m[1]).replace(/_/g, ' ') : '';
});
async function saveAvatar(e: SubmitEvent) {
  const r = await api('/api/user/settings/avatar', { method: 'POST', body: formBody(e) });
  sayReply(r);
  if (r.ok) {
    S.value = { ...S.value!, me: { ...S.value!.me, avatarUrl: r.avatarUrl } };
    if (shell.user) shell.user.avatarUrl = r.avatarUrl;
    (e.target as HTMLFormElement).reset();
  }
}

async function savePrefs(e: SubmitEvent) {
  const body = formBody(e);
  body.preferredLanguage = langValue();
  const before = S.value!.me.preferredLanguage;
  saved.value = false;
  langOpen.value = false;
  const r = await api('/api/user/settings', { method: 'POST', body });
  if (!r.ok) { sayReply(r); return; }
  if (String(body.preferredLanguage || '') !== before || (r.lang && shell.lang && r.lang !== shell.lang.code)) { location.reload(); return; }
  S.value = { ...S.value!, me: { ...S.value!.me, timezone: String(body.timezone || ''), ownHomeWiki: String(body.homeWiki || '').trim().toLowerCase() } };
  saved.value = true;
}

async function saveMass(e: SubmitEvent) {
  const body = formBody(e);
  sayReply(await api('/api/account/mass-messages', { method: 'POST', body }));
  S.value = { ...S.value!, noMass: body.noMass === 'on' };
}

const MUTE: [string, string, [string, string][]][] = [
  ['My entries', 'file-check', [['entry.accepted', 'My entry was accepted'], ['entry.rejected', 'My entry was not accepted'], ['appeal.resolved', 'An answer to my appeal'], ['certificate.ready', 'My certificate is ready'], ['event.disqualified', 'I was removed from an event']]],
  ['Reviewing', 'grid-scan', [['review.assigned', 'New entries given to me'], ['review.late', 'My entries waiting too long'], ['review.handover', 'An entry handed over to me'], ['review.split', 'Reviewers disagree'], ['review.stale', 'Entries waiting too long in my events'], ['appeal.created', 'An entry I reviewed was appealed'], ['entry.flagged', 'A juror reported a problem'], ['conflict.declared', 'A conflict of interest was declared']]],
  ['Events and roles', 'calendar-event', [['event.announcement', 'Announcements'], ['event.invite', 'Invitations to events'], ['edition.invite', 'Invitations to editions'], ['role.given', 'A role given to me'], ['settings.update', 'Changes to event settings'], ['event.approval', 'Events waiting for approval'], ['event.awaiting', 'My event is waiting for approval']]],
  ['Chat', 'message-circle', [['chat.message', 'Messages and mentions'], ['entry.discussion', 'Discussions about entries']]],
];
const GROUP_OF: Record<string, string> = { 'entry.accepted': 'entries', 'entry.rejected': 'entries', 'appeal.resolved': 'entries', 'certificate.ready': 'entries', 'event.disqualified': 'entries', 'chat.message': 'chat', 'entry.discussion': 'chat', 'event.announcement': 'events', 'event.invite': 'events', 'edition.invite': 'events', 'role.given': 'events', 'settings.update': 'events', 'event.approval': 'events', 'event.awaiting': 'events' };
const muted = (k: string) => { const m = (S.value?.mute as string[]) || []; return m.includes(k) || m.includes(GROUP_OF[k] || 'review'); };
async function muteSet(g: string, on: boolean) {
  const r = await api<{ ok: boolean; mute?: string[] }>('/api/account/notify-mute', { method: 'POST', body: { group: g, off: !on } });
  if (r.ok && r.mute) S.value = { ...S.value!, mute: r.mute };
}

function uiSet(key: string, cls: string, on: boolean) {
  document.documentElement.classList.toggle(cls, on);
  if (shell.ui) (shell.ui as Record<string, unknown>)[key] = on;
  fetch(`/api/preferences/display?${key}=${on ? 1 : 0}`, { headers: { 'X-Requested-With': 'zury' }, credentials: 'same-origin' }).catch(() => {});
}

function reviewModeSet(mode: string) {
  if (shell.ui) (shell.ui as Record<string, unknown>).reviewMode = mode;
  fetch(`/api/preferences/display?reviewMode=${encodeURIComponent(mode)}`, { headers: { 'X-Requested-With': 'zury' }, credentials: 'same-origin' }).catch(() => {});
}

let timer: number | undefined;
function findLangs(q: string) {
  clearTimeout(timer);
  timer = window.setTimeout(async () => { langs.value = (await api<Lang[]>(`/api/home/languages?q=${encodeURIComponent(q.trim())}`).catch(() => [])).slice(0, 50); }, 200);
}
</script>

<template>
<AccountHeader tab="settings">
<template v-if="S" #side>
        <div class="z-prof-id">
          <EvAvatar :u="S.me" size="xl" />
          <div class="z-prof-id-txt">
            <h2 class="z-prof-side-name">{{ S.me.username }}</h2>
            <span class="small text-secondary"><i class="ti ti-home me-1"></i>{{ S.me.homeWiki }}</span>
          </div>
        </div>
</template>
<template v-if="S" #nav>
        <nav class="z-prof-side-nav" :aria-label="t('Settings')">
          <a v-for="[id, icon, label] in sections" :key="id" :href="`#${id}`" :class="tab === id ? 'is-on' : ''" :aria-current="tab === id ? 'page' : undefined" @click.prevent="pick(id)"><i :class="`ti ti-${icon}`"></i>{{ t(label) }}</a>
        </nav>
</template>
<template v-if="S" #default>
     <div class="z-set-grid is-tabbed">
      <section v-show="tab === 'account'" class="z-set-card" id="account">
        <div class="z-set-head"><i class="ti ti-user-circle"></i>{{ t('Account') }}</div>
        <form action="/user/settings/avatar" method="post" class="z-set-row" @submit.prevent="saveAvatar($event as SubmitEvent)">
          <div class="z-set-what"><label for="avatar-file"><i class="ti ti-photo"></i>{{ t('Profile picture') }}</label><small>{{ t('A file from Wikimedia Commons') }}</small></div>
          <div class="z-set-ctl">
            <div class="input-group"><input :key="S.me.avatarUrl || 'none'" class="form-control" id="avatar-file" name="file" :value="avatarFile" :placeholder="t('File:Example.jpg')" maxlength="250"><button class="btn" type="submit" :title="t('Use this picture')"><i class="ti ti-check"></i></button><button v-if="S.me.avatarUrl" class="btn btn-ghost-danger" type="submit" name="remove" value="1" :title="t('Remove picture')" :aria-label="t('Remove picture')"><i class="ti ti-trash"></i></button></div>
          </div>
        </form>
        <form action="/user/settings" method="post" novalidate data-set-autosave @submit.prevent="savePrefs($event as SubmitEvent)">
          <div class="z-set-row">
            <div class="z-set-what"><label for="preferredLanguage"><i class="ti ti-language"></i>{{ t('Preferred language') }}</label><small>{{ t('Zury’s pages and messages') }}</small></div>
            <div class="z-set-ctl">
              <div class="dropdown">
                <input type="search" class="form-select" id="preferredLanguage" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="z-pick-lang" :aria-expanded="langOpen" :placeholder="t('Default')" :value="langQuery" @input="typedLang(($event.target as HTMLInputElement).value)" @focus="langOpen = true; !langs.length && findLangs('')" @blur="langOpen = false" @keydown="langKey">
                <div id="z-pick-lang" :class="['dropdown-menu w-100 overflow-auto', { show: langOpen }]" role="listbox" style="max-height: 16rem">
                  <button v-for="(l, i) in langChoices" :key="l.value || '-'" type="button" role="option" :aria-selected="l.value === langCode" :class="['dropdown-item d-flex gap-2', { active: i === langAt }]" @mousedown.prevent="pickLang(l)">
                    <span class="text-truncate" :lang="l.value || undefined">{{ langLabel(l) }}</span><small v-if="l.value" class="text-secondary ms-auto text-nowrap">{{ l.text.split(' · ')[0] !== langLabel(l) ? l.text.split(' · ')[0] + ' · ' : '' }}{{ l.value }}</small>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div class="z-set-row">
            <div class="z-set-what"><label for="timezone"><i class="ti ti-clock"></i>{{ t('Timezone') }}</label><small>{{ t('Dates and deadlines are shown in it') }}</small></div>
            <div class="z-set-ctl"><select id="timezone" name="timezone" class="form-select" @change="saved = false"><option value="">{{ t('Not set') }}</option><option v-for="o in S.timezones" :key="o.value" :value="o.value" :selected="S.me.timezone === o.value">{{ o.label }}</option></select></div>
          </div>
          <div class="z-set-row">
            <div class="z-set-what"><label for="homeWiki"><i class="ti ti-home"></i>{{ t('Home wiki') }}</label><small>{{ t('Empty: your Wikimedia home wiki ({wiki})', { wiki: S.me.homeWiki }) }}</small></div>
            <div class="z-set-ctl"><input id="homeWiki" name="homeWiki" class="form-control" maxlength="40" autocomplete="off" spellcheck="false" :value="S.me.ownHomeWiki" :placeholder="S.me.centralHomeWiki || 'enwiki'" @input="saved = false"></div>
          </div>
          <div class="z-set-foot">
            <span v-if="saved" class="text-green small"><i class="ti ti-circle-check me-1"></i>{{ t('Preferences saved.') }}</span>
            <button type="submit" class="btn btn-primary ms-auto"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
          </div>
        </form>
      </section>

      <section v-show="tab === 'messages'" class="z-set-card" id="messages">
        <div class="z-set-head"><i class="ti ti-mail"></i>{{ t('Messages') }}</div>
        <form action="/account/mass-messages" method="post" @submit.prevent="saveMass($event as SubmitEvent)">
          <div class="z-set-row">
            <div class="z-set-what"><label for="noMass"><i class="ti ti-speakerphone"></i>{{ t('Mass messages from organizers') }}</label><small>{{ t('Announcements sent to many people at once') }}</small></div>
            <div class="z-set-ctl d-flex gap-2"><select class="form-select" id="noMass" name="noMass"><option value="">{{ t('Yes') }}</option><option value="on" :selected="S.noMass">{{ t('No mass messages') }}</option></select><button class="btn" type="submit" :title="t('Save')" :aria-label="t('Save')"><i class="ti ti-check"></i></button></div>
          </div>
        </form>
      </section>

      <section v-show="tab === 'notifications'" class="z-set-card" id="notifications">
        <div class="z-set-head"><i class="ti ti-bell"></i>{{ t('Notifications') }}</div>
        <template v-for="[head, icon, keys] in MUTE" :key="head">
        <div class="z-set-sub"><i :class="`ti ti-${icon}`"></i>{{ t(head) }}</div>
        <div v-for="[g, label] in keys" :key="g" class="z-set-row">
          <div class="z-set-what"><label :for="`mute-${g}`">{{ t(label) }}</label></div>
          <div class="z-set-ctl"><div class="form-check form-switch m-0"><input :id="`mute-${g}`" class="form-check-input" type="checkbox" role="switch" :checked="!muted(g)" @change="muteSet(g, ($event.target as HTMLInputElement).checked)"></div></div>
        </div>
        </template>
      </section>

      <section v-show="tab === 'reviewing'" class="z-set-card" id="reviewing">
        <div class="z-set-head"><i class="ti ti-grid-scan"></i>{{ t('Reviewing') }}</div>
        <div class="z-set-row">
          <div class="z-set-what"><span><i class="ti ti-coffee"></i>{{ t('Busy now') }}</span><small>{{ t('No new entries come to you in any event; the ones you have stay') }}</small></div>
          <div class="z-set-ctl"><BusyToggle /></div>
        </div>
      </section>

      <section v-show="tab === 'access'" class="z-set-card" id="access">
        <div class="z-set-head"><i class="ti ti-accessible"></i>{{ t('Accessibility') }}</div>
        <div class="z-set-row">
          <div class="z-set-what"><label for="ui-reviewMode"><i class="ti ti-grid-scan"></i>{{ t('Review page') }}</label></div>
          <div class="z-set-ctl"><select id="ui-reviewMode" class="form-select" :value="shell.ui?.reviewMode || 'full'" @change="reviewModeSet(($event.target as HTMLSelectElement).value)">
            <option v-for="key in display.REVIEW_MODES" :key="key" :value="key">{{ t(display.REVIEW_MODE_LOOK[key].label) }}</option>
          </select></div>
        </div>
        <div v-for="o in S.switches" :key="o.key" class="z-set-row" :hidden="o.key === 'reviewFull' && (shell.ui?.reviewMode || 'full') !== 'both'">
          <div class="z-set-what"><label :for="`ui-${o.key}`"><i :class="`ti ti-${o.icon}`"></i>{{ t(o.label) }}</label></div>
          <div class="z-set-ctl"><label class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" :id="`ui-${o.key}`" :data-ui-set="o.key" :data-ui-class="o.cls" :checked="!!S.ui[o.key]" @change="uiSet(o.key, o.cls, ($event.target as HTMLInputElement).checked)"></label></div>
        </div>
      </section>

      <section v-show="tab === 'device'" class="z-set-card" id="device" data-pwa>
        <div class="z-set-head"><i class="ti ti-device-mobile"></i>{{ t('App') }}</div>
        <div class="z-set-row">
          <div class="z-set-what"><label><i class="ti ti-download"></i>{{ t('Install Zury') }}</label><small data-pwa-state>{{ pwa.installed ? t('Installed on this device') : pwa.canInstall ? t('Opens like an app, from the home screen.') : t('In the browser menu, choose Install app or Add to Home screen.') }}</small></div>
          <div class="z-set-ctl"><button class="btn" type="button" data-pwa-install :hidden="!pwa.canInstall" @click="install"><i class="ti ti-download me-1"></i>{{ t('Install') }}</button></div>
        </div>
        <div class="z-set-row">
          <div class="z-set-what"><label for="push-on"><i class="ti ti-bell-ringing"></i>{{ t('Notifications on this device') }}</label><small data-push-note>{{ pushHint }}</small></div>
          <div class="z-set-ctl"><label class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" id="push-on" data-push :checked="pushChecked" :disabled="!pushable || pushBusy" @change="togglePush"></label></div>
        </div>
      </section>

      <section v-show="tab === 'calendar'" class="z-set-card" id="calendar">
        <div class="z-set-head"><i class="ti ti-calendar-plus"></i>{{ t('Calendar') }}</div>
        <div class="z-set-row">
          <div class="z-set-what"><label for="cal-url"><i class="ti ti-calendar-event"></i>{{ t('My deadlines in my calendar') }}</label><small>{{ t('Keep this link to yourself: it shows your events.') }}</small></div>
          <div class="z-set-ctl">
            <div class="input-group"><input class="form-control font-monospace" id="cal-url" :value="S.calendarUrl" readonly><button class="btn" type="button" :data-copy="S.calendarUrl" :title="t('Copy the link')" :aria-label="t('Copy the link')"><i class="ti ti-copy"></i></button><a class="btn" :href="S.calendarUrl.replace(/^https?:/, 'webcal:')" :title="t('Subscribe in my calendar app')" :aria-label="t('Subscribe in my calendar app')"><i class="ti ti-calendar-plus"></i></a></div>
          </div>
        </div>
      </section>

      <section v-show="tab === 'my-data'" class="z-set-card" id="my-data">
        <div class="z-set-head"><i class="ti ti-shield-lock"></i>{{ t('My data') }}</div>
        <div class="z-set-row z-erase-row">
          <div class="z-set-what">
            <label><i class="ti ti-trash"></i>{{ t('Delete my data') }}</label>
            <small>{{ t('Erased at once, and you are signed out:') }}</small>
            <ul class="z-erase-list small">
              <li><i class="ti ti-address-book"></i>{{ t('Details given to events: email, phone, legal name, name in English') }}</li>
              <li><i class="ti ti-user"></i>{{ t('Profile picture, language and time zone') }}</li>
              <li><i class="ti ti-adjustments"></i>{{ t('Display preferences and devices for notifications') }}</li>
              <li><i class="ti ti-bell"></i>{{ t('Notifications') }}</li>
              <li><i class="ti ti-messages"></i>{{ t('Your chat and direct messages') }}</li>
              <li><i class="ti ti-heart"></i>{{ t('Your favourite photos lists') }}</li>
            </ul>
            <small><i class="ti ti-info-circle me-1"></i>{{ t('Your username stays on your entries, reviews and results: they are part of the events’ public records on the wikis.') }}</small>
          </div>
          <div class="z-set-ctl z-erase-ctl"><button class="btn btn-outline-danger" type="button" @click="eraseOpen"><i class="ti ti-trash me-1"></i>{{ t('Delete my data') }}</button></div>
        </div>
      </section>
     </div>
     <dialog ref="eraseDlg" class="z-erase-dlg" aria-labelledby="erase-title" @close="eraseTyped = ''; eraseSure = false">
       <form method="dialog" @submit.prevent="eraseNow">
         <h3 id="erase-title"><i class="ti ti-alert-triangle me-2"></i>{{ t('Delete my data?') }}</h3>
         <p class="small">{{ t('This cannot be undone.') }}</p>
         <label class="form-label small" for="erase-user">{{ t('Type your username to confirm: {name}', { name: S.me.username }) }}</label>
         <input id="erase-user" v-model="eraseTyped" class="form-control" autocomplete="off" autocapitalize="off" spellcheck="false" required @paste.prevent>
         <label class="form-check mt-3 mb-0 small"><input v-model="eraseSure" class="form-check-input" type="checkbox" required><span class="form-check-label">{{ t('I understand that everything listed is deleted for good and cannot be brought back.') }}</span></label>
         <div class="z-erase-foot">
           <button class="btn" type="button" autofocus @click="eraseDlg?.close()"><i class="ti ti-x me-1"></i>{{ t('Cancel') }}</button>
           <button class="btn btn-danger" type="submit" :disabled="!eraseReady || eraseBusy"><i class="ti ti-trash me-1"></i>{{ eraseWait > 0 ? t('Delete my data ({n})', { n: text.digits(eraseWait) }) : t('Delete my data') }}</button>
         </div>
       </form>
     </dialog>
</template>
</AccountHeader>
</template>

<style scoped>
.z-erase-list { list-style: none; padding: 0; margin: .4rem 0 .5rem; display: grid; gap: .2rem; color: var(--z-fg-muted); }
.z-erase-list li { display: flex; gap: .4rem; align-items: baseline; }
.z-set-card#my-data { grid-column: 1 / -1; }
.z-erase-row { grid-template-columns: minmax(0, 1fr) auto; }
.z-erase-row .z-set-ctl { align-self: center; }
@media (max-width: 575.98px) { .z-erase-row { grid-template-columns: minmax(0, 1fr); } .z-erase-row .z-set-ctl { justify-self: start; } }
.z-erase-dlg { width: min(28rem, calc(100vw - 2rem)); border: 1px solid var(--z-card-line, #e0e0e0); border-radius: .5rem; padding: 1.25rem; background: var(--z-surface, #fff); color: inherit; }
.z-erase-dlg::backdrop { background: rgba(0, 0, 0, .4); }
.z-erase-dlg h3 { font-size: 1.1rem; margin: 0 0 .5rem; display: flex; align-items: center; color: var(--z-red, #bb5454); }
.z-erase-foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .5rem; margin-top: 1rem; }
</style>
