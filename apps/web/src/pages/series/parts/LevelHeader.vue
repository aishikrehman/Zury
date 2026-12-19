<script setup lang="ts">
import { sized } from '@/lib/thumb';
import { computed, ref } from 'vue';
import SignArt from '@/components/SignArt.vue';
import ShareItems from '@/components/ShareItems.vue';
import HeadTabs, { type HeadTab } from '@/components/HeadTabs.vue';
import { t, statusOf } from '../srcKit';

const props = defineProps<{ kind: 'series' | 'edition' | 'org'; mark?: string; people?: number; layers?: string[]; progress?: number | null; dots?: number; span?: [string, string] | null; marks?: { at: number; type?: string }[]; crumbs: [string, string][]; heading: string; sharePath: string; logo?: string; logoIcon?: string; banner?: string; status?: string; tab: string; tabs: HeadTab[] }>();
const sharing = ref(false);
const st = computed(() => (props.status ? statusOf(props.status) : null));
const HERE = { series: ['stack-3', 'Series'], edition: ['stack-2', 'Edition'], org: ['users-group', 'Organization'] };
</script>

<template>
<header :class="`z-evhead z-lvlhead is-kind-${kind} d-print-none has-cover`">
  <div :class="`z-evhead-cover${banner ? '' : ' is-art has-art'}`" :style="banner ? `background-image: url('${banner}')` : undefined">
    <div class="container-xl z-kind-row"><nav class="z-crumbs" :aria-label="t('Breadcrumb')"><template v-for="([label, href]) in crumbs" :key="href"><a :href="href">{{ label }}</a><span class="z-crumb-sep" aria-hidden="true">/</span></template><span :class="`z-kind-here is-${kind}`" aria-current="page"><i :class="`ti ti-${HERE[kind][0]}`" aria-hidden="true"></i>{{ t(HERE[kind][1]) }}</span></nav></div>
    <SignArt v-if="!banner" :kind="kind" :layers="layers" :progress="progress" :dots="dots" :people="people" :mark="mark" :span="span" :marks="marks" />
  </div>
  <div class="container-xl">
    <div class="z-evhead-main">
      <span v-if="logo" class="z-evhead-logo" :style="`background-image: url('${sized(logo, 240)}')`"></span>
      <span v-else class="z-evhead-logo is-icon" aria-hidden="true"><i :class="`ti ti-${logoIcon || 'stack-2'}`"></i></span>
      <div class="z-evhead-text">
        <h1 class="z-evhead-title">{{ heading }}</h1>
        <div class="z-evhead-meta">
          <span v-if="st" :class="`z-evhead-status is-${st.badge === 'dark' ? 'secondary' : st.badge}`"><i></i><span class="z-status-word">{{ t(st.label) }}</span></span>
          <slot />
        </div>
      </div>
      <div class="z-evhead-actions"><slot name="actions" />
        <button v-if="!$slots.more" class="btn btn-icon" type="button" :title="t('Share')" :aria-label="t('Share')" @click="sharing = true"><i class="ti ti-share"></i></button>
        <div v-else class="dropdown">
          <button class="btn btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots"></i></button>
          <div class="dropdown-menu dropdown-menu-end">
            <button class="dropdown-item" type="button" @click="sharing = true"><i class="ti ti-share me-2"></i>{{ t('Share') }}</button>
            <slot name="more" />
          </div>
        </div>
      </div>
    </div>
    <HeadTabs v-if="tabs.length > 1" :tabs="tabs" :active="tab" :label="heading" />
  </div>
</header>
<ShareItems v-if="sharing" :open="sharing" :title="heading" :path="sharePath" @close="sharing = false" />
</template>
