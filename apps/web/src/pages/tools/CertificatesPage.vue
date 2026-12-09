<!-- A series' or an edition's recognition page (/series/wam/certificates, /series/wam/2026/certificates): the
     designs panel for that level. An event's own page mounts CertificatesPanel the same way with its API address. -->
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
