<!-- The flash note: the message, its icon, a close button; a success goes by itself. -->
<script setup lang="ts">
import { watch } from 'vue';
import { toast } from '@/lib/toast';
import { text } from '@/lib/shell';

let timer: ReturnType<typeof setTimeout> | undefined;
watch(toast, (n) => { clearTimeout(timer); if (n && n.kind === 'success') timer = setTimeout(() => { if (toast.value === n) toast.value = null; }, 4000); });
</script>

<template>
  <div v-if="toast" :key="toast.at" :class="`z-toast flash-${toast.kind}`" :role="toast.kind === 'error' ? 'alert' : 'status'">
    <i :class="`ti ti-${toast.kind === 'error' ? 'alert-circle' : toast.kind === 'warn' ? 'alert-triangle' : 'circle-check'}`"></i><span>{{ toast.message }}</span>
    <button type="button" class="z-toast-close" :aria-label="text.t('Close')" @click="toast = null"><i class="ti ti-x"></i></button>
  </div>
</template>
