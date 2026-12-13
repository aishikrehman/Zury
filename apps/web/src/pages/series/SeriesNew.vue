<!-- A new series (/create/series): name, address (checked as it is
     typed, lib/ui.ts) and description. The form goes to the API; a new series opens at its address. -->
<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { shell, can } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter } from '@/pages/admin/kit';
import { toLogin } from '@/pages/home/signIn';
import NotFound from '@/pages/NotFound.vue';
import { t } from './srcKit';
import CreateTabs from './parts/CreateTabs.vue';
import SignArt from '@/components/SignArt.vue';

const router = useRouter();
const errors = ref<Record<string, string>>({});
const host = location.host;
const csrf = computed(() => shell.csrfToken || '');
const allowed = computed(() => can('importEvents'));
onMounted(() => {
  if (!shell.user) { void toLogin(); return; }
  setTitle(`${t('New series')} — Zury`);
});
const onSubmit = submitter(async (r) => {
  errors.value = (r && r.errors) || {};
  if (r && r.ok !== false && typeof r.to === 'string') await router.push(r.to);
});
</script>

<template>
<NotFound v-if="shell.user && !allowed" />
<div v-else-if="shell.user" @submit="onSubmit">
<CreateTabs kind="series" />
<div class="page-body">
  <div class="container-xl">
    <div class="row g-4 z-account-row">
      <div class="col-lg-8 col-xl-7">
    <form method="post" action="/series" class="card">
      <input type="hidden" name="_csrf" :value="csrf">
      <div class="card-body">
        <div class="mb-3">
          <label class="form-label required" for="title">{{ t('Name') }}</label>
          <input :class="`form-control${errors.title ? ' is-invalid' : ''}`" id="title" name="title" required maxlength="120" placeholder="Wiki Loves Monuments">
          <div v-if="errors.title" class="invalid-feedback">{{ t(errors.title) }}</div>
        </div>
        <div class="mb-3">
          <label class="form-label required" for="slug">{{ t('Address') }}</label>
          <div class="input-group"><span class="input-group-text">{{ host }}/</span><input :class="`form-control${errors.slug ? ' is-invalid' : ''}`" id="slug" name="slug" required maxlength="40" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="wlm"></div>
          <div data-series-address-status aria-live="polite"></div>
          <div v-if="errors.slug" class="invalid-feedback d-block">{{ t(errors.slug) }}</div>
        </div>
        <div>
          <label class="form-label" for="description">{{ t('Description') }}</label>
          <textarea class="form-control" id="description" name="description" rows="3" maxlength="2000"></textarea>
        </div>
      </div>
      <div class="card-footer text-end"><button class="btn btn-primary" type="submit">{{ t('Create series') }}</button></div>
    </form>
      </div>
    </div>
  </div>
  <SignArt kind="create" />
</div>
</div>
</template>
