<!-- Copy check, as Earwig's Copyvio Detector has it: a page (title, link or
     revision ID) searched on the web or compared with one address, many at once, or pasted text against the wiki's
     articles. Everything runs in the browser (lib/copyCheck.ts, copyTool.ts) and is kept on this device. -->
<script setup lang="ts">
import { ref, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import NotFound from '@/pages/NotFound.vue';
import { setUpCopyTool } from './copyTool';

const t = (s: string) => text.value.t(s);
const wiki = ref('');
const missing = ref(false);
const ready = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const stop = new AbortController();
onMounted(async () => {
  setTitle('Copy check');
  try {
    wiki.value = (await api<{ wiki: string }>('/api/tools/copy')).wiki;
    ready.value = true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { missing.value = true; return; }
    throw e;
  }
  await nextTick();
  if (formEl.value) setUpCopyTool(formEl.value, stop.signal);
});
onBeforeUnmount(() => stop.abort());
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="ready" class="page-body"><div class="container-xl">
  <div class="d-flex align-items-center gap-2 mb-3"><h2 class="m-0"><i class="ti ti-copy-check me-1"></i>{{ t('Copy check') }}</h2><a class="btn btn-sm btn-icon btn-ghost-secondary ms-auto" href="https://copyvios.toolforge.org/" target="_blank" rel="noopener" :title="`Earwig · ${t('Kept on this device')}`" aria-label="Earwig"><i class="ti ti-external-link"></i></a></div>
  <form ref="formEl" class="card z-copy-form" data-copy-form>
    <div class="card-body">
      <div class="z-copy-line">
        <div class="input-icon z-copy-wiki"><span class="input-icon-addon"><i class="ti ti-world"></i></span><input class="form-control" name="wiki" :value="wiki" required spellcheck="false" autocapitalize="off" :placeholder="t('Wiki')" :aria-label="t('Wiki')" :title="t('Wiki')"></div>
        <input class="form-control" name="title" :placeholder="t('Title, link or revision ID')" :aria-label="t('Title, link or revision ID')">
        <button class="btn btn-primary" type="submit"><i class="ti ti-search me-1"></i>{{ t('Check') }}</button>
      </div>
      <div class="z-copy-opts mt-2">
        <div class="z-seg" role="radiogroup" :aria-label="t('Check')">
          <label><input type="radio" name="mode" value="search" checked><i class="ti ti-world-search me-1"></i>{{ t('Search') }}</label>
          <label><input type="radio" name="mode" value="compare"><i class="ti ti-columns-2 me-1"></i>{{ t('Compare') }}</label>
          <label><input type="radio" name="mode" value="many"><i class="ti ti-list-details me-1"></i>{{ t('Many') }}</label>
        </div>
        <span class="z-copy-search">
          <label class="form-check form-switch m-0" :title="t('Search engine')"><input class="form-check-input" type="checkbox" name="engine" checked><span class="form-check-label"><i class="ti ti-brand-google me-1"></i>{{ t('Search engine') }}</span></label>
          <label class="form-check form-switch m-0" :title="t('Links in the page')"><input class="form-check-input" type="checkbox" name="links" checked><span class="form-check-label"><i class="ti ti-link me-1"></i>{{ t('Links in the page') }}</span></label>
          <label class="form-check form-switch m-0" :title="t('Read every source, none skipped')"><input class="form-check-input" type="checkbox" name="noskip"><span class="form-check-label"><i class="ti ti-list-check me-1"></i>{{ t('No skipping') }}</span></label>
        </span>
        <input class="form-control form-control-sm z-copy-url" name="url" type="url" :placeholder="t('Address to compare with')" :aria-label="t('Address to compare with')">
        <label class="form-check form-switch m-0 ms-auto" :title="t('Check again instead of using a kept result')"><input class="form-check-input" type="checkbox" name="fresh"><span class="form-check-label"><i class="ti ti-refresh me-1"></i>{{ t('Fresh') }}</span></label>
      </div>
      <textarea class="form-control mt-2 z-copy-many" name="titles" rows="6" :placeholder="t('Titles or links, one per line (up to 50)')" :aria-label="t('Many')"></textarea>
      <details class="mt-2 z-copy-paste">
        <summary class="small text-secondary"><i class="ti ti-clipboard-text me-1"></i>{{ t('Or paste text') }}</summary>
        <textarea class="form-control mt-2" name="text" rows="6" :placeholder="t('Text to check against the wiki’s articles')" :aria-label="t('Or paste text')"></textarea>
      </details>
    </div>
  </form>
  <div class="z-cv-recents mt-2" data-copy-recent hidden></div>
  <div class="card mt-3 z-copy-res is-tool" data-copy-out hidden></div>
  <div class="z-copy-empty" data-copy-empty>
    <span><i class="ti ti-world-search"></i>{{ t('Search the web and the wiki') }}</span>
    <span><i class="ti ti-columns-2"></i>{{ t('Compare with one address') }}</span>
    <span><i class="ti ti-list-details"></i>{{ t('Check many at once') }}</span>
  </div>
</div></div>
</template>
