<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { evApi, evText } from './evKit';

const props = defineProps<{ event: Record<string, any>; p: any; d: any; hide?: string }>();
const { t } = evText(props.event);
const act = (x: string) => evApi(props.event, `people/${x}`).replace(/^\/api/, '');
</script>

<template>
  <span v-for="m in p.roles.filter((r: any) => r.canRemove || r.role !== hide)" :key="m.id" :class="`badge bg-${m.color}-lt`">{{ t(m.label) }}{{ m.wiki ? ` · ${m.wiki}` : '' }}
    <form v-if="m.canRemove" method="post" :action="act(`members/${m.id}/remove`)" class="d-inline" :data-confirm="t('Remove {user} as {role}?', { user: p.user.username, role: t(m.label) })"><button class="z-pill-x" type="submit" :aria-label="t('Remove')" :title="t('Remove')"><i class="ti ti-x"></i></button></form>
  </span>
  <span v-if="hide === undefined && !p.roles.length && !d.roleOpts.length" class="text-secondary">—</span>
  <span v-for="o in p.overrides" :key="'o' + o.id" :class="`badge bg-${o.allowed ? 'green' : 'red'}-lt z-ovr-pill`" :title="o.allowed ? t('Allow') : t('Deny')"><i :class="`ti ti-${o.allowed ? 'key' : 'key-off'} me-1`"></i>{{ t(o.label) }}
    <form v-if="d.manage" method="post" :action="act(`overrides/${o.id}/remove`)" class="d-inline"><button class="z-pill-x" type="submit" :aria-label="t('Remove override')" :title="t('Remove override')"><i class="ti ti-x"></i></button></form>
  </span>
  <div v-if="p.canAdd.length" class="dropdown d-inline-flex">
    <button class="badge z-role-add" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t('Add a role')" :aria-label="t('Add a role')"><i class="ti ti-plus"></i></button>
    <div class="dropdown-menu">
      <template v-for="r in p.canAdd" :key="r.key">
        <h6 v-if="d.memberWikis.length" class="dropdown-header">{{ t(r.label) }}</h6>
        <form v-for="[wk, lab] in [['', d.memberWikis.length ? t('Whole event') : t(r.label)], ...d.memberWikis.map((w: any) => [w.wiki, w.name])]" :key="r.key + wk" method="post" :action="act('members')"><input type="hidden" name="username" :value="p.user.username"><input type="hidden" name="role" :value="r.key"><input v-if="wk" type="hidden" name="wiki" :value="wk"><button class="dropdown-item" type="submit">{{ lab }}</button></form>
      </template>
    </div>
  </div>
</template>
