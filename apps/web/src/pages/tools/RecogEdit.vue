<!-- Adding or changing one certificate or medal design: a small form that opens in place. x: the design (null to add one); type: certificate | medal when adding.
     The chosen SVG file goes into the hidden text box and the criteria follow the audience (lib/ui.ts,
     [data-recog-form]); the form goes to the API in place and says "saved" to the page. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed } from 'vue';
import { api as call, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { say } from '@/lib/toast';

const props = defineProps<{ x: any | null; type?: string; api: string; q?: string }>();
const emit = defineEmits<{ saved: [] }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const AUD: Record<string, string> = { participant: 'Participants', winner: 'Winners', reviewer: 'Reviewers', organizer: 'Organizers' };
const ty = computed(() => (props.x ? props.x.type : props.type || 'certificate'));
const busy = ref(false);
const box = ref<HTMLDetailsElement | null>(null);
const msgOf = (m: any) => (typeof m === 'string' ? t(m) : t(m.text, m.params || {}));

async function submit(e: SubmitEvent): Promise<void> {
  const form = e.target as HTMLFormElement;
  const by = e.submitter as HTMLButtonElement | null;
  if (busy.value) return;
  const body: Record<string, string> = {};
  for (const [k, v] of new FormData(form).entries()) if (typeof v === 'string' && k !== '_csrf') body[k] = v;
  const url = (by && by.dataset.action) || (props.x ? `${props.api}/${props.x.id}/update` : props.api);
  busy.value = true;
  if (by) by.classList.add('btn-loading');
  try {
    const r = await call(url + (props.q || ''), { method: 'POST', body });
    if (r.ok === false) { say('error', r.danger ? msgOf(r.danger) : t('Something Went Wrong')); return; }
    if (r.success) say('success', msgOf(r.success));
    if (box.value) box.value.open = false;
    if (!props.x) form.reset();
    emit('saved');
  } catch (err) {
    say('error', err instanceof ApiError ? t(err.message) : String(err));
  } finally {
    busy.value = false;
    if (by) by.classList.remove('btn-loading');
  }
}
</script>

<template>
<details ref="box" class="z-recog-edit" :class="{ 'is-new': !x }">
  <summary class="btn btn-sm" :class="{ 'btn-icon btn-ghost-secondary': x }" :title="x ? t('Edit') : ''"><i class="ti" :class="x ? 'ti-pencil' : 'ti-plus me-1'"></i>{{ x ? '' : (ty === 'medal' ? t('Add a medal') : t('Add a design')) }}</summary>
  <form method="post" :action="x ? `${api}/${x.id}/update` : api" class="z-recog-form" data-recog-form data-no-busy @submit.prevent="submit">
    <input type="hidden" name="type" :value="ty">
    <div class="row g-2">
      <div class="col-sm-7"><input class="form-control form-control-sm" name="name" maxlength="200" required :value="x ? x.name : ''" :placeholder="ty === 'medal' ? t('Section title, e.g. A barnstar for you') : t('Name, e.g. Winner')" :aria-label="t('Name')"></div>
      <div class="col-sm-5">
        <select class="form-select form-select-sm" name="audience" data-recog-aud :aria-label="t('For')">
          <option v-for="(l, k) in AUD" :key="k" :value="k" :selected="(x ? x.audience : 'participant') === k">{{ t(l) }}</option>
        </select>
      </div>
      <div class="col-4" data-recog-when="participant,winner"><input class="form-control form-control-sm" type="number" min="0" name="minAccepted" :value="x ? x.minAccepted : 0" :title="t('Accepted entries at least (0: the event’s minimum)')" :aria-label="t('Accepted entries at least')"></div>
      <div class="col-4" data-recog-when="winner"><input class="form-control form-control-sm" type="number" min="1" name="maxRank" :value="x && x.maxRank ? x.maxRank : 3" :title="t('Places 1 to this')" :aria-label="t('Places 1 to this')"></div>
      <div class="col-4" data-recog-when="reviewer"><input class="form-control form-control-sm" type="number" min="1" name="minReviews" :value="x ? x.minReviews : 1" :title="t('Reviews at least')" :aria-label="t('Reviews at least')"></div>
      <div class="col-4"><input class="form-control form-control-sm" type="number" name="sort" :value="x ? x.sort : 0" :title="t('Order (smaller first)')" :aria-label="t('Order')"></div>
      <div class="col-12">
        <textarea v-if="ty === 'medal'" class="form-control form-control-sm font-monospace" name="body" rows="5" :required="!x" placeholder="{{subst:Barnstar|1={{NAME}}, {{ACCEPTED_ARTICLES}} … {{EVENT}}}}" :value="x ? x.body : ''"></textarea>
        <template v-else>
          <input class="form-control form-control-sm" type="file" accept=".svg,image/svg+xml" data-recog-file aria-label="SVG" :required="!x">
          <textarea name="body" hidden data-recog-svg></textarea>
          <div v-if="x" class="form-hint">{{ t('Leave empty to keep the current file.') }}</div>
        </template>
      </div>
      <div class="col-12 d-flex gap-2">
        <button class="btn btn-sm btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
        <button v-if="x" class="btn btn-sm btn-ghost-danger ms-auto" type="submit" :data-action="`${api}/${x.id}/delete`" formnovalidate :data-confirm="t('Remove this design?')"><i class="ti ti-trash"></i></button>
      </div>
    </div>
  </form>
</details>
</template>
