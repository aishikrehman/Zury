<!-- The share panel: the link, the share sheet, social links, the announcement wikitext and the wiki invite. -->
<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { text, shell } from '@/lib/shell';
const InviteBox = defineAsyncComponent(() => import('@/components/event/InviteBox.vue'));

const props = defineProps<{ open: boolean; title: string; path: string; eventId?: number; scope?: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const t = (s: string) => text.value.t(s);
const e = encodeURIComponent;
const url = computed(() => location.origin + props.path);
const tab = ref<'share' | 'invite'>('share');
const canInvite = computed(() => !!(props.eventId && shell.user));
const native = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
const links = computed(() => [
  ['ti-brand-whatsapp', 'WhatsApp', `https://wa.me/?text=${e(`${props.title} ${url.value}`)}`],
  ['ti-brand-telegram', 'Telegram', `https://t.me/share/url?url=${e(url.value)}&text=${e(props.title)}`],
  ['ti-brand-x', 'X', `https://x.com/intent/post?text=${e(props.title)}&url=${e(url.value)}`],
  ['ti-brand-facebook', 'Facebook', `https://www.facebook.com/sharer/sharer.php?u=${e(url.value)}`],
]);
const wiki = ref('');
const wikiState = ref<'' | 'wait' | 'fail'>('');
const done = ref('');
const flash = (k: string) => { done.value = k; setTimeout(() => { if (done.value === k) done.value = ''; }, 1500); };
async function copy(s: string, k: string) {
  try { await navigator.clipboard.writeText(s); flash(k); } catch { flash(`${k}-x`); }
}
async function shareNative() {
  try { await navigator.share({ title: props.title, url: url.value }); } catch {}
}
async function loadWiki() {
  if (!props.eventId || wiki.value) return;
  wikiState.value = 'wait';
  try {
    const r = await api<{ text: string }>(`/api/events/${props.eventId}/announce${props.scope ? `?scope=${e(props.scope)}` : ''}`);
    wiki.value = r.text || '';
    wikiState.value = '';
  } catch { wikiState.value = 'fail'; }
}
watch(() => props.open, (o) => { if (o) { tab.value = 'share'; void loadWiki(); } }, { immediate: true });
</script>

<template>
<Teleport to="body">
  <div v-if="open" class="z-share" role="dialog" aria-modal="true" :aria-label="t('Share')" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="card z-share-card">
      <div class="card-header">
        <h3 class="card-title"><i class="ti ti-share me-2"></i>{{ t('Share') }}</h3>
        <button type="button" class="btn-close ms-auto" :aria-label="t('Close')" @click="emit('close')"></button>
      </div>
      <div v-if="canInvite" class="z-share-tabs">
        <div class="z-seg" role="tablist">
          <button type="button" role="tab" :aria-selected="tab === 'share'" :class="tab === 'share' ? 'is-on' : ''" @click="tab = 'share'"><i class="ti ti-link me-1"></i>{{ t('Link') }}</button>
          <button type="button" role="tab" :aria-selected="tab === 'invite'" :class="tab === 'invite' ? 'is-on' : ''" @click="tab = 'invite'"><i class="ti ti-mail-share me-1"></i>{{ t('Invite on the wiki') }}</button>
        </div>
      </div>
      <div v-if="tab === 'share'" class="card-body">
        <label class="form-label" for="z-share-url">{{ t('Link') }}</label>
        <div class="z-share-row">
          <input id="z-share-url" class="form-control" readonly :value="url" @focus="($event.target as HTMLInputElement).select()">
          <button type="button" class="btn btn-primary" @click="copy(url, 'link')"><i :class="`ti ti-${done === 'link' ? 'check' : done === 'link-x' ? 'x' : 'copy'} me-1`"></i>{{ done === 'link' ? t('Copied') : t('Copy') }}</button>
        </div>
        <div class="z-share-nets">
          <button v-if="native" type="button" class="z-share-net" :title="t('More apps')" :aria-label="t('More apps')" @click="shareNative"><i class="ti ti-share"></i></button>
          <a v-for="[k, name, href] in links" :key="k" class="z-share-net" :href="href" target="_blank" rel="noopener noreferrer" :title="name" :aria-label="name"><i :class="`ti ${k}`"></i></a>
        </div>
        <template v-if="eventId">
          <label class="form-label mt-3" for="z-share-wiki">{{ t('Announcement (wikitext)') }}</label>
          <p class="text-secondary small mb-2">{{ t('Paste this on any wiki page, such as a village pump or a project page.') }}</p>
          <div v-if="wikiState === 'wait'" class="text-secondary small"><span class="spinner-border spinner-border-sm me-2"></span>{{ t('Loading…') }}</div>
          <div v-else-if="wikiState === 'fail'" class="text-secondary small">{{ t('Could not read it now. Try again later.') }}</div>
          <template v-else>
            <textarea id="z-share-wiki" class="form-control z-invite-code" rows="7" readonly :value="wiki"></textarea>
            <div class="d-flex mt-2"><button type="button" class="btn ms-auto" :disabled="!wiki" @click="copy(wiki, 'wiki')"><i :class="`ti ti-${done === 'wiki' ? 'check' : done === 'wiki-x' ? 'x' : 'brand-wikipedia'} me-1`"></i>{{ done === 'wiki' ? t('Copied') : t('Copy announcement (wikitext)') }}</button></div>
          </template>
        </template>
      </div>
      <div v-else-if="eventId" class="card-body"><InviteBox :event-id="eventId" /></div>
    </div>
  </div>
</Teleport>
</template>
