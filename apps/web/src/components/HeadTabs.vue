<!-- The row of tabs under a page header (an event, a series, an edition): it scrolls sideways on narrow screens,
     shows arrows where more tabs are hidden, and keeps the open tab in view. -->
<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { text } from '@/lib/shell';

export type HeadTab = { key: string; icon: string; label: string; href: string; team?: string | boolean; divider?: boolean };
const props = defineProps<{ tabs: HeadTab[]; active: string; label: string }>();
const t = (s: string) => text.value.t(s);

const nav = ref<HTMLElement | null>(null);
const sides = ref({ l: false, r: false });
const rtl = () => !!nav.value && getComputedStyle(nav.value).direction === 'rtl';
function edges() {
  const n = nav.value;
  if (!n) return;
  const max = n.scrollWidth - n.clientWidth;
  const x = rtl() ? -n.scrollLeft : n.scrollLeft;
  sides.value = { l: max > 2 && x > 2, r: max > 2 && x < max - 2 };
}
const NUDGED = 'z-tabs-nudged';
function nudge() {
  const n = nav.value;
  if (!n || !sides.value.r || window.innerWidth >= 768 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  try { if (localStorage.getItem(NUDGED)) return; localStorage.setItem(NUDGED, '1'); } catch { return; }
  const step = (rtl() ? -1 : 1) * 36;
  setTimeout(() => { n.scrollBy({ left: step, behavior: 'smooth' }); setTimeout(() => n.scrollBy({ left: -step, behavior: 'smooth' }), 550); }, 500);
}
function center() {
  const n = nav.value;
  if (!n) return;
  const on = n.querySelector('a.active, a[aria-current="page"]');
  if (!on || n.scrollWidth <= n.clientWidth) { edges(); return; }
  const nr = n.getBoundingClientRect();
  const r = on.getBoundingClientRect();
  n.scrollLeft += (r.left - nr.left) - (nr.width - r.width) / 2;
  edges();
  nudge();
}
const slide = (dir: 'l' | 'r') => { const n = nav.value; if (n) n.scrollBy({ left: (dir === 'l' ? -1 : 1) * (rtl() ? -1 : 1) * n.clientWidth * 0.7, behavior: 'smooth' }); };
watch(() => [props.active, props.tabs.length], async () => { await nextTick(); center(); });
onMounted(() => {
  window.addEventListener('resize', edges);
  center();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(center);
});
onBeforeUnmount(() => window.removeEventListener('resize', edges));
</script>

<template>
<div :class="`z-tabs-wrap${sides.l ? ' has-l' : ''}${sides.r ? ' has-r' : ''}`"><nav ref="nav" class="z-evhead-tabs" :aria-label="label" @scroll.passive="edges">
  <template v-for="tab in tabs" :key="tab.key + tab.href + (tab.team || '')">
    <span v-if="tab.divider" class="z-tabs-divider" aria-hidden="true"></span>
    <a :class="`${active === tab.key ? 'active' : ''}${tab.team ? ' is-team' : ''}`" :href="tab.href" :title="t(tab.label)" :aria-current="active === tab.key ? 'page' : undefined"><i :class="`ti ti-${tab.icon}`" aria-hidden="true"></i><span class="z-tab-label">{{ t(tab.label) }}</span></a>
  </template>
</nav><button type="button" class="z-tabs-more is-l" tabindex="-1" aria-hidden="true" @click="slide('l')"><i class="ti ti-arrow-left"></i></button><button type="button" class="z-tabs-more is-r" tabindex="-1" aria-hidden="true" @click="slide('r')"><i class="ti ti-arrow-right"></i></button></div>
</template>
