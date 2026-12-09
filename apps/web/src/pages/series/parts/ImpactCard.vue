<!-- What accepted articles did afterwards: readers, women and men among the biographies. Its numbers come from the wikis after the page is up. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { api } from '@/lib/api';
import { t, fmt } from '../srcKit';

const props = defineProps<{ src: string }>();
const impact = ref<any>(null);
const state = ref<'wait' | 'done' | 'none' | 'fail'>('wait');
onMounted(async () => {
  try {
    const x = await api('/api' + props.src);
    impact.value = x;
    state.value = x.articles ? 'done' : 'none';
  } catch { state.value = 'fail'; }
});
const g = computed(() => (impact.value && impact.value.gender) || { women: 0, men: 0, other: 0 });
const gAll = computed(() => g.value.women + g.value.men + g.value.other);
const share = (n: number) => (gAll.value ? ` (${fmt(Math.round((n / gAll.value) * 100))}%)` : '');
</script>

<template>
<div class="card mb-3 z-impact">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-world-heart me-2 text-pink"></i>{{ t('Impact') }}</h3><span class="card-actions small text-secondary">{{ state === 'done' ? t('{n} articles', { n: fmt(impact.articles) }) : '' }}</span></div>
  <div class="card-body">
    <div v-if="state !== 'done'" class="z-impact-wait text-secondary small"><template v-if="state === 'wait'"><span class="spinner-border spinner-border-sm me-2"></span>{{ t('Reading the wikis…') }}</template><template v-else-if="state === 'none'">{{ t('No accepted articles yet.') }}</template><template v-else>{{ t('Could not read it now. Try again later.') }}</template></div>
    <div v-else class="z-impact-grid">
      <section class="z-impact-views">
        <div class="z-impact-k"><i class="ti ti-eye"></i>{{ t('Read') }}</div>
        <div class="z-impact-big">{{ impact.views ? fmt(impact.views.total) : '—' }}</div>
        <div class="small text-secondary">{{ impact.views ? t('times, the {n} biggest articles, since the event began', { n: fmt(impact.views.of) }) : t('Not yet: the event has only begun.') }}</div>
        <ol class="z-impact-top"><li v-for="(x, i) in (impact.views ? impact.views.top : [])" :key="i"><a :href="x.url" target="_blank" rel="noopener">{{ x.title }}</a><b>{{ fmt(x.n) }}</b></li></ol>
      </section>
      <section class="z-impact-gender">
        <div class="z-impact-k"><i class="ti ti-gender-bigender"></i>{{ t('Biographies') }}</div>
        <div :class="`z-impact-bar${gAll ? '' : ' is-empty'}`"><i class="is-w" :style="`flex: ${g.women || 0}`"></i><i class="is-m" :style="`flex: ${g.men || 0}`"></i><i class="is-o" :style="`flex: ${g.other || 0}`"></i></div>
        <div class="z-impact-legend small">
          <span><i class="is-w"></i>{{ t('Women') }} <b>{{ fmt(g.women) + share(g.women) }}</b></span>
          <span><i class="is-m"></i>{{ t('Men') }} <b>{{ fmt(g.men) + share(g.men) }}</b></span>
          <span><i class="is-o"></i>{{ t('Other') }} <b>{{ fmt(g.other) }}</b></span>
        </div>
      </section>
    </div>
  </div>
</div>
</template>
