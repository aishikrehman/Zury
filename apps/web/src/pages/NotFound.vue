<!-- The 404 page. -->
<script setup lang="ts">
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';

setTitle('Page Not Found');
</script>

<template>
  <div class="page-body">
    <div class="container-tight py-4">
      <div class="empty">
        <div class="empty-img"><SpotArt kind="lost" /></div>
        <div class="empty-header">404</div>
        <p class="empty-title">{{ text.t('Oops… you just found an error page') }}</p>
        <p class="empty-subtitle text-secondary">{{ text.t("The page you're looking for doesn't exist, or you don't have access to it.") }}</p>
        <div class="empty-action"><a href="/" class="btn btn-primary"><i class="ti ti-arrow-left me-1"></i>{{ text.t('Take me home') }}</a></div>
      </div>
    </div>
  </div>
</template>
