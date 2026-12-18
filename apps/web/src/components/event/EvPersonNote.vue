<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, watch } from 'vue';
import { evApi, evText } from './evKit';

const props = defineProps<{ event: Record<string, any>; p: any; editing: boolean }>();
const emit = defineEmits<{ (e: 'edit'): void; (e: 'cancel'): void }>();
const { t, fmt, fdt } = evText(props.event);
const action = evApi(props.event, 'people/notes').replace(/^\/api/, '');
const text = ref('');
watch(() => props.editing, (on) => { if (on) text.value = props.p.note ? props.p.note.text : ''; }, { immediate: true });
</script>

<template>
  <form v-if="editing" method="post" :action="action" class="z-note-form mt-1">
    <input type="hidden" name="user" :value="p.user.id">
    <textarea v-model="text" class="form-control form-control-sm" name="note" rows="2" maxlength="1000" :aria-label="t('Note for organizers')" :placeholder="t('Only the organizers see this.')"></textarea>
    <div class="d-flex align-items-center gap-1 mt-1"><span class="small text-secondary me-auto">{{ fmt(text.length) }}/{{ fmt(1000) }}</span><button type="button" class="btn btn-sm btn-ghost-secondary" @click="emit('cancel')">{{ t('Cancel') }}</button><button class="btn btn-sm btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
  </form>
  <div v-else-if="p.note" class="small mt-1 d-flex align-items-start gap-1"><i class="ti ti-note text-yellow mt-1"></i><span class="min-w-0"><span style="white-space: pre-wrap">{{ p.note.text }}</span> <span class="text-secondary">— {{ p.note.by }}, {{ fdt(p.note.at) }}</span></span><button type="button" class="btn btn-sm btn-ghost-secondary btn-icon ms-auto" :title="t('Edit note')" :aria-label="t('Edit note')" @click="emit('edit')"><i class="ti ti-pencil"></i></button></div>
</template>
