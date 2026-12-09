<!-- The display picker's panel (language, mode, colours, live updates): in the top bar's menu and the chat rail's. -->
<script setup lang="ts">
import { ref } from 'vue';
import { display } from '@zury/shared';
import { shell } from '@/lib/shell';
import { useNav, closeOnPageChange } from '@/lib/nav';

const { route, t, languages } = useNav();
const root = ref<HTMLElement | null>(null);
closeOnPageChange(root);
</script>

<template>
  <div ref="root" class="z-dpick">
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-language"></i>{{ t('Language') }}</span>
      <select class="form-select form-select-sm z-dpick-lang" data-lang-select :aria-label="t('Language')">
        <option v-for="l in languages" :key="l.code" :value="l.code" :lang="l.code" :selected="l.code === shell.lang?.code">{{ l.native }}</option>
      </select>
    </div>
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-sun-moon"></i>{{ t('Mode') }}</span>
      <div class="z-dpick-seg" role="group" :aria-label="t('Mode')">
        <a v-for="[key, label, ic] in [['auto', t('Automatic'), 'device-desktop'], ['light', t('Light'), 'sun'], ['dark', t('Dark'), 'moon']]" :key="key" :href="`/preferences/display?theme=${key}&next=${encodeURIComponent(route.fullPath)}`" :class="shell.ui?.theme === key ? 'active' : ''" :data-ui-theme="key" :aria-pressed="shell.ui?.theme === key" :title="label" :aria-label="label"><i :class="`ti ti-${ic}`"></i></a>
      </div>
    </div>
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-palette"></i>{{ t('Colours') }}</span>
      <div class="z-dpick-seg" role="group" :aria-label="t('Colours')">
        <a v-for="[key, label] in [['multi', t('Colourful')], ['soft', t('Simple')], ['mono', t('Black and white')]]" :key="key" :href="`/preferences/display?palette=${key}&next=${encodeURIComponent(route.fullPath)}`" :class="shell.ui?.palette === key ? 'active' : ''" :data-ui-palette="key" :aria-pressed="shell.ui?.palette === key" :title="label" :aria-label="label"><span :class="`z-dpick-sw is-${key}`" aria-hidden="true"><i></i><i></i><i></i></span></a>
      </div>
    </div>
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-grid-scan"></i>{{ t('Review page') }}</span>
      <div class="z-dpick-seg" role="group" :aria-label="t('Review page')">
        <a v-for="key in display.REVIEW_MODES" :key="key" :href="`/preferences/display?reviewMode=${key}&next=${encodeURIComponent(route.fullPath)}`" :class="shell.ui?.reviewMode === key ? 'active' : ''" :data-ui-review="key" :aria-pressed="shell.ui?.reviewMode === key" :title="t(display.REVIEW_MODE_LOOK[key].label)" :aria-label="t(display.REVIEW_MODE_LOOK[key].label)"><i :class="`ti ti-${display.REVIEW_MODE_LOOK[key].icon}`"></i></a>
      </div>
    </div>
    <div class="z-dpick-row">
      <span class="z-dpick-k"><i class="ti ti-broadcast"></i>{{ t('Live updates') }}</span>
      <label class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" data-live-toggle :aria-label="t('Live updates')"></label>
    </div>
    <a class="z-dpick-more" href="/user/settings#access"><i class="ti ti-accessible"></i>{{ t('Other accessibility') }}<i class="ti ti-chevron-right ms-auto"></i></a>
  </div>
</template>
