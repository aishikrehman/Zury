<!-- A series' or an edition's header: crumbs, logo, name, status, the
     facts (slot), and the Overview / Statistics / Settings tabs. -->
<script setup lang="ts">
import { computed } from 'vue';
import { t, statusOf } from '../srcKit';

const props = defineProps<{ crumbs: [string, string][]; heading: string; logo?: string; logoIcon?: string; status?: string; base: string; tab: string; tabs: [string, string, string, string?][] }>();
const st = computed(() => (props.status ? statusOf(props.status) : null));
const hrefOf = (key: string, href?: string) => href || (props.base + (key === props.tabs[0][0] ? '' : `/${key}`));
</script>

<template>
<div class="page-header d-print-none">
  <div class="container-xl">
    <ol class="breadcrumb mb-1"><li v-for="[label, href] in crumbs" :key="href" class="breadcrumb-item"><a :href="href">{{ label }}</a></li></ol>
    <div class="z-account-bar">
      <span v-if="logo !== undefined" :class="`z-lvl-logo${logo ? '' : ' is-icon'}`" aria-hidden="true"><img v-if="logo" :src="logo" alt="" loading="lazy"><i v-else :class="`ti ti-${logoIcon || 'stack-2'}`"></i></span>
      <div class="min-w-0">
        <h2 class="page-title">{{ heading }}</h2>
        <div class="z-evhead-meta">
          <span v-if="st" :class="`z-evhead-status is-${st.badge === 'dark' ? 'secondary' : st.badge}`"><i></i>{{ t(st.label) }}</span>
          <slot />
        </div>
      </div>
      <nav v-if="tabs.length > 1" class="z-seg ms-auto" :aria-label="heading">
        <a v-for="[key, icon, label, href] in tabs" :key="key" :href="hrefOf(key, href)" :class="key === tab ? 'active' : ''" :aria-current="key === tab ? 'page' : undefined"><i :class="`ti ti-${icon}`"></i>{{ label }}</a>
      </nav>
    </div>
  </div>
</div>
</template>
