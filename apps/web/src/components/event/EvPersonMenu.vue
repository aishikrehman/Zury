<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { evApi, evText } from './evKit';

const props = defineProps<{ event: Record<string, any>; p: any; d: any; panel?: string }>();
const emit = defineEmits<{ (e: 'note'): void }>();
const { t } = evText(props.event);
const act = (x: string) => evApi(props.event, `people/${x}`).replace(/^\/api/, '');
const profile = computed(() => `/users/${encodeURIComponent(props.p.user.username).replace(/%20/g, '_')}`);
</script>

<template>
  <div class="dropdown">
    <button class="btn btn-sm btn-ghost-secondary btn-icon" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :aria-label="t('Actions')"><i class="ti ti-dots-vertical"></i></button>
    <div class="dropdown-menu dropdown-menu-end">
      <a class="dropdown-item" :href="profile"><i class="ti ti-user me-2"></i>{{ t('Profile') }}</a>
      <a class="dropdown-item" :href="`${event.base}/submissions?view=list&participant=${p.user.id}`"><i class="ti ti-files me-2"></i>{{ t('Entries') }}</a>
      <button v-if="d.team" class="dropdown-item" type="button" @click="emit('note')"><i class="ti ti-note me-2"></i>{{ p.note ? t('Edit note') : t('Add a note') }}</button>
      <a class="dropdown-item" :href="p.talk" target="_blank" rel="noopener"><i class="ti ti-message-circle me-2"></i>{{ t('Talk page on the wiki') }}</a>
      <a class="dropdown-item" :href="p.contribs" target="_blank" rel="noopener"><i class="ti ti-history me-2"></i>{{ t('Contributions') }}</a>
      <a v-if="p.chat" class="dropdown-item" :href="p.chat" target="_blank"><i class="ti ti-messages me-2"></i>{{ t('Chat') }}</a>
      <button v-if="d.manage && panel" class="dropdown-item" type="button" data-bs-toggle="collapse" :data-bs-target="`#${panel}`" aria-expanded="false" :aria-controls="panel"><i class="ti ti-key me-2"></i>{{ t('Permission overrides') }}</button>
      <form v-if="d.canBlock && p.block" method="post" :action="act(`blocks/${p.block.id}/lift`)"><button class="dropdown-item" type="submit"><i class="ti ti-lock-open me-2"></i>{{ t('Unblock') }}</button></form>
      <form v-else-if="d.canBlock" method="post" :action="act('blocks')" :data-confirm="t('Block {user} from this event?', { user: p.user.username })"><input type="hidden" name="username" :value="p.user.username"><button class="dropdown-item text-danger" type="submit"><i class="ti ti-ban me-2"></i>{{ t('Block from this event') }}</button></form>
    </div>
  </div>
</template>
