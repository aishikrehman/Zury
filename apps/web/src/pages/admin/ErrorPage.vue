<!-- The error page: access denied and the like. -->
<script setup lang="ts">
import SpotArt from '@/components/SpotArt.vue';
import { setTitle } from '@/lib/title';
import { t } from './kit';

const props = defineProps<{ status: number; message: string }>();
const TITLES: Record<number, string> = { 400: 'Bad Request', 403: 'Access Denied', 404: 'Not Found' };
const title = TITLES[props.status] || (props.status === 409 ? 'Conflict' : 'Something Went Wrong');
setTitle(title);
</script>

<template>
<div class="page-body">
  <div class="container-tight py-4">
    <div class="empty">
      <div class="empty-img"><SpotArt kind="error" /></div>
      <p class="empty-title">{{ t(title) }}</p>
      <p class="empty-subtitle text-secondary">{{ t(message) }}</p>
      <div class="empty-action"><a href="/" class="btn btn-primary"><i class="ti ti-arrow-left me-1"></i>{{ t("Take me home") }}</a></div>
    </div>
  </div>
</div>
</template>
