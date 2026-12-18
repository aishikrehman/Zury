<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import CertificatesPanel from './CertificatesPanel.vue';

const route = useRoute();
const at = computed(() => {
  const p = route.params;
  const part = (v: unknown) => encodeURIComponent(String(v || ''));
  return `/api/series/${part(p.series)}${p.edition ? '/' + part(p.edition) : ''}/certificates`;
});
</script>

<template>
<CertificatesPanel :api="at" />
</template>
