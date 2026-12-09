<!-- An event's recognition page (/wam/2026/bn/certificates): the certificate and wiki-medal designs, publishing
     and every certificate at once. The panel is the same one a series and an edition use. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import CertificatesPanel from '@/pages/tools/CertificatesPanel.vue';

const props = defineProps<{ event: Record<string, any> }>();
const at = computed(() => `/api/events/${props.event.contest.id}/certificates`);
const q = computed(() => (props.event.wikiScope ? `?scope=${encodeURIComponent(props.event.wikiScope.code)}` : ''));
</script>

<template>
<CertificatesPanel :api="at" :q="q" />
</template>
