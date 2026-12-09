<!-- The page foot. -->
<script setup lang="ts">
import { computed } from 'vue';
import { shell, text } from '@/lib/shell';
import { th } from '@/lib/html';
import { pwa, install } from '@/pages/home/pwa';

const t = (s: string) => text.value.t(s);
const year = computed(() => text.value.formatNumber(new Date().getFullYear()).replace(/,/g, ''));
const made = computed(() => th(text.value.t, 'Made by {name}', { name: '<a href="https://aishik.bd" rel="noopener">ঐশিক রেহমান</a> <a href="https://meta.wikimedia.org/wiki/User:Aishik_Rehman" rel="noopener" lang="en" dir="ltr">[[User:Aishik Rehman]]</a>' }));
const support = computed(() => th(text.value.t, 'With support from {name}', { name: '<a href="https://wikimedia.org.bd" rel="noopener">' + text.value.t('Wikimedia Bangladesh') + '</a>' }));
</script>

<template>
  <footer class="gh-footer z-ft d-print-none">
    <div class="container-xl">
      <div class="z-ft-top">
        <div class="z-ft-id">
          <a :href="shell.user ? '/home' : '/'" class="z-ft-brand">{{ t('Zury') }}</a>
          <span class="z-ft-tag">{{ t('Wikimedia contests and events') }}</span>
        </div>
        <nav class="z-ft-links" :aria-label="t('Footer')">
          <button type="button" class="z-ft-install" data-pwa-install :hidden="!pwa.canInstall" @click="install"><i class="ti ti-download"></i>{{ t('Install Zury') }}</button>
          <a href="https://github.com/aishikrehman/Zury" rel="noopener"><i class="ti ti-brand-github"></i>{{ t('Source code') }}</a>
          <a href="https://github.com/aishikrehman/Zury/issues" rel="noopener"><i class="ti ti-bug"></i>{{ t('Report an issue') }}</a>
          <a href="https://foundation.wikimedia.org/wiki/Policy:Privacy_policy" rel="noopener"><i class="ti ti-shield-lock"></i>{{ t('Wikimedia privacy policy') }}</a>
        </nav>
      </div>
      <div class="z-ft-bottom">
        <span class="z-credit" v-html="made"></span>
        <span class="z-ft-support" v-html="support"></span>
        <span class="z-ft-copy">© {{ year }} {{ t('Zury') }} · MIT</span>
      </div>
    </div>
  </footer>
</template>
