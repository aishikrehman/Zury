<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import TeamTable from './TeamTable.vue';
import { t, tn, submitter, type Reply } from '../admin/kit';
import { KIND_NAME } from './kinds';

const props = defineProps<{ d: any }>();
const emit = defineEmits<{ (e: 'reload'): void }>();
const router = useRouter();
const H = computed(() => props.d.head);
const p = computed<any>(() => H.value.profile || {});
const base = computed(() => props.d.base);

const fileOf = (u: unknown) => { const m = String(u || '').match(/Special:FilePath\/([^?]+)/); return m ? 'File:' + decodeURIComponent(m[1]).replace(/_/g, ' ') : String(u || ''); };
const logoInput = ref('');
const logoShown = ref('');
let logoTimer = 0;
const logoSrc = (v: string) => {
  v = v.trim();
  const page = v.match(/^https:\/\/commons\.wikimedia\.org\/wiki\/(?:File|ফাইল):(.+)$/i);
  if (page) v = decodeURIComponent(page[1]); else if (/^https:\/\//.test(v)) return v;
  v = v.replace(/^(File|ফাইল|Image):/i, '').replace(/ /g, '_');
  return /\.(svg|png|jpe?g|gif|webp)$/i.test(v) ? 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(v) + '?width=160' : '';
};
function onLogo() { clearTimeout(logoTimer); logoTimer = window.setTimeout(() => { logoShown.value = logoSrc(logoInput.value); }, 400); }
watch(() => p.value.logoUrl, (u) => { logoShown.value = u || ''; logoInput.value = fileOf(u); }, { immediate: true });
const setTabs = computed(() => [['details', 'info-circle', 'Basic info'], ['links', 'link', 'Logo and links'], ...(props.d.teamEditable ? [['people', 'users', 'People']] : [])]);
const teamRows = computed(() => [
  ...(props.d.members || []).map((m: any) => ({ u: m.user, since: m.createdAt, roles: [{ key: m.role, remove: `${base.value}/team/${m.id}/remove` }] })),
  ...(props.d.others || []).map((u: any) => ({ u, sub: tn('{n} event', '{n} events', u.events), roles: [{ key: 'organizer', remove: '' }] })),
]);
const teamRoles = computed(() => ([['admin', 'Administrator', 'purple', 'shield-check'], ['member', 'Member', 'blue', 'user'], ['organizer', 'Organizer', 'teal', 'crown', true]] as [string, string, string, string, boolean?][]).filter((r) => r[0] !== 'organizer' || (props.d.others || []).length));
const team = ref<InstanceType<typeof TeamTable> | null>(null);
const onSubmit = submitter(async (r: Reply, form: HTMLFormElement) => {
  if (r.ok === false) return;
  if (r.base && r.base !== base.value) { await router.replace(r.base + '/settings#details'); return; }
  if (form.querySelector('[name="username"]:not([type="hidden"])')) team.value?.clear();
  emit('reload');
});
</script>

<template>
<div class="page-body" @submit="onSubmit"><div class="container-xl">
  <div class="card z-config z-side-tabs z-lvl-card">
    <div class="card-header">
      <ul class="nav nav-tabs card-header-tabs z-config-tabs" role="tablist">
        <li v-for="[key, icon, label] in setTabs" :key="key" class="nav-item step-item" role="presentation"><a :href="`#${key}`" class="nav-link" :data-pane-link="key"><span class="z-step-num"><i :class="`ti ti-${icon}`"></i></span><span class="z-step-label">{{ t(label) }}</span></a></li>
      </ul>
    </div>
    <div class="card-body">
      <form :key="`f-${d.base}-${p.updatedAt || ''}`" method="post" :action="base" class="z-lvl-form">
        <section data-pane="details"><div class="z-set-list">
            <div class="z-set-row"><label class="z-set-label" for="og-name">{{ t('Name in English') }}</label><div class="z-set-control is-stack"><input id="og-name" class="form-control" name="name" :value="p.name || H.name" maxlength="200" required lang="en" dir="ltr"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-local">{{ t('Local name') }}</label><div class="z-set-control is-stack"><input id="og-local" class="form-control" name="localName" :value="p.localName || ''" maxlength="200"></div></div>
            <div class="z-set-row"><span class="z-set-label">{{ t('Address') }}</span><div class="z-set-control"><div class="form-control-plaintext" dir="ltr">/organizers/{{ p.slug || '…' }}</div></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-kind">{{ t('Kind') }}</label><div class="z-set-control"><select id="og-kind" class="form-select" name="kind"><option value="">—</option><option v-for="k in d.kinds" :key="k" :value="k" :selected="p.kind === k">{{ t(KIND_NAME[k]) }}</option></select></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="og-about">{{ t('About') }}</label><div class="z-set-control is-stack"><textarea id="og-about" class="form-control" name="description" rows="3" maxlength="5000" :value="p.description || ''"></textarea></div></div>
        </div></section>
        <section data-pane="links"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="og-logo">{{ t('Logo') }}</label><div class="z-set-control is-stack"><div class="d-flex align-items-center gap-2"><span class="z-org-logo z-org-ico flex-none" data-logo-preview><img v-if="logoShown" :src="logoShown" alt=""><i v-else class="ti ti-photo"></i></span><input id="og-logo" v-model="logoInput" class="form-control" name="logoUrl" @input="onLogo" placeholder="File:Logo.svg" dir="ltr"></div></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-web">{{ t('Website') }}</label><div class="z-set-control is-stack"><input id="og-web" class="form-control" name="website" type="url" :value="p.website || ''" placeholder="https://" dir="ltr"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-wiki">{{ t('Wiki page') }}</label><div class="z-set-control is-stack"><input id="og-wiki" class="form-control" name="wikiPage" type="url" :value="p.wikiPage || ''" placeholder="https://meta.wikimedia.org/wiki/…" dir="ltr"></div></div>
        </div></section>
        <div class="z-lvl-save"><button class="btn btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
      </form>
      <section v-if="d.teamEditable" data-pane="people">
        <TeamTable ref="team" :action="`${base}/team`" single :rows="teamRows" :roles="teamRoles" />
      </section>
    </div>
  </div>
</div></div>
</template>
