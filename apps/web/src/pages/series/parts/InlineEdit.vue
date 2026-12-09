<!-- A value shown with a pencil that turns into a field; lib/ui.ts opens
     and cancels it; the page sends the form in place. -->
<script setup lang="ts">
import { t } from '../srcKit';

defineProps<{ action: string; name: string; value: string | null | undefined; label: string; multiline?: boolean; maxlength: number; hidden?: Record<string, unknown>; viewTag?: string; viewClass?: string; emptyText?: string }>();
</script>

<template>
<form method="post" :action="action" class="z-inline" data-inline>
  <input v-for="(v, k) in hidden || {}" :key="k" type="hidden" :name="String(k)" :value="v == null ? '' : v">
  <div class="z-inline-view">
    <component :is="viewTag || 'div'" v-if="value" :class="viewClass || ''" :style="multiline ? 'white-space: pre-line' : undefined">{{ value }}<button class="btn btn-sm btn-icon btn-ghost-secondary ms-1 align-baseline" type="button" data-inline-open :title="t('Edit')" :aria-label="`${t('Edit')}: ${label}`"><i class="ti ti-pencil"></i></button></component>
    <button v-else class="btn btn-link px-0" type="button" data-inline-open><i class="ti ti-plus me-1"></i>{{ emptyText || t('Add') }}</button>
  </div>
  <div class="z-inline-edit">
    <textarea v-if="multiline" class="form-control mb-2" :name="name" rows="3" :maxlength="maxlength" :aria-label="label" :value="value || ''"></textarea>
    <input v-else class="form-control form-control-lg mb-2" :name="name" :value="value || ''" :maxlength="maxlength" required :aria-label="label">
    <div class="d-flex gap-2"><button class="btn btn-sm btn-primary" type="submit">{{ t('Save') }}</button><button class="btn btn-sm" type="button" data-inline-cancel>{{ t('Cancel') }}</button></div>
  </div>
</form>
</template>
