<!-- Shown instead of a page that needs a login; only the button goes on to Wikimedia's login
     (meta.wikimedia.org), which brings the visitor back to the page they asked for. -->
<script setup lang="ts">
import { computed } from 'vue';
import { text } from '@/lib/shell';
import { startHref } from '@/lib/login';

const props = defineProps<{ back?: string | null }>();
const t = (s: string) => text.value.t(s);
const go = computed(() => startHref(props.back));
</script>

<template>
  <section class="z-login container-xl" aria-labelledby="z-login-title">
    <div class="z-login-card">
      <span class="z-mark z-login-mark" aria-hidden="true"></span>
      <h1 id="z-login-title" class="z-login-title">{{ t('Log in to continue') }}</h1>
      <a class="btn btn-primary btn-lg z-login-go" :href="go" data-native><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Log in with Wikimedia') }}</a>
      <a class="z-login-home" href="/"><i class="ti ti-arrow-left"></i>{{ t('Go to the home page') }}</a>
    </div>
  </section>
</template>
