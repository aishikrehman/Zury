<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import SpotArt from '@/components/SpotArt.vue';
import { t, fmt } from '../admin/kit';

const props = defineProps<{ d: any }>();
const places = computed<{ title: string; href: string }[]>(() => props.d.head.places || []);
const isEdition = (href: string) => href.split('/').filter(Boolean).length > 1;
</script>

<template>
<div class="page-body"><div class="container-xl">
  <h2 class="z-ev-section-head z-sr-head"><span class="z-ev-ico"><i class="ti ti-stack-3"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ t('Series') }}<span class="z-ev-count">{{ fmt(places.length) }}</span></span></span><span class="z-ev-rule"></span></h2>
  <div v-if="!places.length" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No series yet.') }}</p></div></div>
  <div v-else class="z-org-lvls">
    <a v-for="l in places" :key="l.href" :class="`card z-org-lvl ${isEdition(l.href) ? 'is-edition' : 'is-series'}`" :href="l.href">
      <span class="z-org-lvl-ico" aria-hidden="true"><i :class="`ti ti-${isEdition(l.href) ? 'stack-2' : 'stack-3'}`"></i></span>
      <span class="z-org-lvl-body"><b>{{ l.title }}</b><small>{{ t(isEdition(l.href) ? 'Edition' : 'Series') }}</small></span>
    </a>
  </div>
</div></div>
</template>
