<!-- The page foot. -->
<script setup lang="ts">
import { computed } from 'vue';
import { shell, text } from '@/lib/shell';
import { th } from '@/lib/html';
import { pwa, install } from '@/pages/home/pwa';

const t = (s: string) => text.value.t(s);
const year = computed(() => text.value.formatNumber(new Date().getFullYear()).replace(/,/g, ''));
const made = computed(() => th(text.value.t, 'Made by {name}', { name: '<a class="z-credit-name" href="https://aishik.bd" rel="noopener">' + text.value.t('Aishik Rehman') + '</a><span class="z-credit-sep" aria-hidden="true">·</span><a class="z-credit-wiki" href="https://meta.wikimedia.org/wiki/User:Aishik_Rehman" rel="noopener" lang="en" dir="ltr">[[User:Aishik Rehman]]</a>' }));
const ver = __ZURY_VER__;
</script>

<template>
  <footer class="gh-footer z-ft d-print-none">
    <div class="container-xl">
      <div class="z-ft-top">
        <div class="z-ft-id">
          <a :href="shell.user ? '/home' : '/'" class="z-ft-brand"><svg class="z-ft-logo" viewBox="-1.09 0 23.56 23.56" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M0 0V23.56H20.62C20.32 22.92 20.03 22.4 19.74 22.01 18.73 20.66 17.54 19.48 16.16 18.48 14.83 17.44 13.34 16.63 11.69 16.04 10.08 15.4 8.41 15 6.67 14.82l-5.71-5.84c1.83-1.31 3.58-2.51 5.23-3.6 1.7-1.13 3.28-2.11 4.75-2.92-1.19-.91-2.43-1.54-3.71-1.9-.68-.22-1.37-.4-2.06-.55zm14.84 0c1.3 1.42 2.57 3.1 3.8 5.03l-8.25 4.69c1.19.59 2.29 1.2 3.3 1.83 1.01.63 1.95 1.34 2.82 2.11.87.72 1.7 1.54 2.48 2.45.78.86 1.58 1.81 2.41 2.85V0z" /></svg>{{ t('Zury') }}</a>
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
        <span class="z-ft-copy">© {{ year }} {{ t('Zury') }} · MIT · <component :is="ver.commit ? 'a' : 'span'" class="z-ft-ver" :href="ver.commit ? `https://github.com/aishikrehman/Zury/commit/${ver.commit}` : undefined" rel="noopener" lang="en" dir="ltr" :title="ver.built">v{{ ver.v }}<template v-if="ver.commit"> · {{ ver.commit }}</template></component></span>
      </div>
    </div>
  </footer>
</template>
