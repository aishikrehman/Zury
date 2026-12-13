<!-- Asked once after signing in (people who signed in before are asked at their next visit): their language, home
     wiki and, if they like, an email. Both boxes open a list: suggestions first, then the rest in order. The home wiki is
     chosen by them, never filled in: its suggestions follow the language (the wiki in it where they edit most first).
     Nothing is chosen for them. Language and home wiki must be given before going on; the email may stay empty. -->
<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { i18n } from '@zury/shared';
import { shell, text } from '@/lib/shell';
import { api as call, ApiError } from '@/lib/api';
import { say } from '@/lib/toast';
import { wikiLocal } from '@/lib/reviewText';
import PickBox, { type PickItem } from './PickBox.vue';

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const SUFFIX = /(wiki|wiktionary|wikisource|wikibooks|wikiquote|wikivoyage|wikinews|wikiversity)$/;
const locale = () => (shell.lang && shell.lang.locale) || 'en';
const langOf = (db: string) => (SUFFIX.test(db) ? db.replace(SUFFIX, '').replace(/_/g, '-') : '');

const lang = ref('');
const wiki = ref('');
const email = ref('');
const busy = ref(false);
const box = ref<HTMLElement | null>(null);
const central = computed(() => (shell.user && shell.user.homeWiki) || '');
const edits = ref<{ wiki: string; n: number }[]>([]);
const languages = ref<{ code: string; name: string; local: string }[]>([]);
const wikis = ref<{ db: string; name: string; local: string }[]>([]);

const langItems = computed<PickItem[]>(() => languages.value.map((l) => ({ value: l.code, label: l.local, sub: (l.name !== l.local ? l.name + ' · ' : '') + l.code, search: l.local + ' ' + l.name + ' ' + l.code })));
const langFirst = computed(() => [...new Set([langOf(central.value), shell.lang ? shell.lang.code : '', ...edits.value.slice(0, 6).map((e) => langOf(e.wiki)), ...Object.keys(i18n.LANGUAGES)].filter((c) => c && languages.value.some((l) => l.code === c)))]);
const wikiItems = computed<PickItem[]>(() => wikis.value.map((w) => { const label = wikiLocal(w.db, locale(), t); return { value: w.db, label, sub: w.db, search: label + ' ' + w.local + ' ' + w.name + ' ' + w.db }; }));

// The home wiki a language points to: the person's busiest wiki in it, else its Wikipedia.
const forLang = (code: string) => (edits.value.find((e) => langOf(e.wiki) === code) || { wiki: code.replace(/-/g, '_') + 'wiki' }).wiki;
// Suggested home wikis: the language's, its other projects they edit, CentralAuth's, where they edit most.
const wikiFirst = computed(() => {
  const code = lang.value;
  const same = code ? edits.value.filter((e) => langOf(e.wiki) === code).map((e) => e.wiki) : [];
  return [...new Set([code ? forLang(code) : '', ...same, code ? code.replace(/-/g, '_') + 'wiki' : '', central.value, ...edits.value.slice(0, 5).map((e) => e.wiki)].filter(Boolean))];
});
function pickWiki(v: string): void { wiki.value = v; }

onMounted(() => {
  void call('/api/home/languages/all').then((r) => { languages.value = r || []; }, () => null);
  void call('/api/home/wikis').then((r) => { wikis.value = r || []; }, () => null);
  void call('/api/user/setup/wikis').then((r) => { edits.value = (r && r.edits) || []; if (r && r.email && !email.value) email.value = r.email; }, () => null);
  void nextTick(() => box.value?.querySelector<HTMLElement>('input')?.focus());
});

async function send(): Promise<void> {
  if (busy.value) return;
  if (!lang.value) { say('error', t('Choose your language.')); document.getElementById('z-setup-lang')?.focus(); return; }
  if (!wiki.value.trim()) { say('error', t('Choose your home wiki.')); document.getElementById('z-setup-wiki')?.focus(); return; }
  busy.value = true;
  try {
    const r = await call('/api/user/setup', { method: 'POST', body: { lang: lang.value, homeWiki: wiki.value.trim(), email: email.value.trim() } });
    if (r.ok === false) { say('error', r.danger ? t(r.danger.text || r.danger) : t('Something Went Wrong')); return; }
    if (r.reload) { location.reload(); return; }
    shell.askSetup = false;
  } catch (e) {
    say('error', e instanceof ApiError ? t(e.message) : String(e));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
<div class="z-setup" role="dialog" aria-modal="true" aria-labelledby="z-setup-title">
  <form ref="box" class="z-setup-card" @submit.prevent="send">
    <h2 id="z-setup-title" class="z-setup-title"><i class="ti ti-hand-stop"></i>{{ t('Welcome, {name}', { name: shell.user ? shell.user.username : '' }) }}</h2>
    <div class="z-setup-note">{{ t('Can be changed later in Settings') }}</div>
    <label class="form-label" for="z-setup-lang"><i class="ti ti-language me-1"></i>{{ t('Your language') }} <span class="text-danger">*</span></label>
    <PickBox id="z-setup-lang" v-model="lang" :items="langItems" :first="langFirst" :placeholder="t('Type a language')" />
    <label class="form-label mt-3" for="z-setup-wiki"><i class="ti ti-home me-1"></i>{{ t('Home wiki') }} <span class="text-danger">*</span></label>
    <PickBox id="z-setup-wiki" :model-value="wiki" :items="wikiItems" :first="wikiFirst" free :disabled="!lang" :placeholder="lang ? 'bnwiki, enwiktionary, commonswiki …' : t('Choose your language first')" @update:model-value="pickWiki" />
    <div v-if="wiki" class="form-hint">{{ wiki }}</div>
    <label class="form-label mt-3" for="z-setup-mail"><i class="ti ti-mail me-1"></i>{{ t('Email') }} <span class="text-secondary fw-normal small">· {{ t('Optional') }}</span></label>
    <input id="z-setup-mail" v-model="email" type="email" class="form-control" maxlength="200" autocomplete="email" placeholder="name@example.org">
    <div class="z-setup-acts">
      <button type="submit" class="btn btn-primary" :class="{ 'btn-loading': busy }"><i class="ti ti-check me-1"></i>{{ t('Save') }}</button>
    </div>
  </form>
</div>
</template>
