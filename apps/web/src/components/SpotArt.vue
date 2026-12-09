<!-- Small SVG pictures for empty states, error pages and the dashboard. -->
<script setup lang="ts">
withDefaults(defineProps<{ kind?: string; size?: number }>(), { kind: 'people', size: 160 });
</script>

<template>
<svg :class="`z-art z-spot is-${kind}`" viewBox="0 0 160 120" :width="size" :height="Math.round(size * 0.75)" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
  <rect x="14" y="10" width="132" height="100" rx="18" class="zh-field"/>
<template v-if="kind === 'welcome'">
  <g class="zh-float"><rect class="zh-card" x="34" y="26" width="70" height="66" rx="12"/>
    <circle cx="48" cy="40" r="6" fill="#3366cc"/><rect class="zh-ink" x="58" y="36" width="34" height="6" rx="3"/>
    <rect class="zh-line" x="44" y="54" width="48" height="5" rx="2.5"/><rect class="zh-line" x="44" y="64" width="40" height="5" rx="2.5"/>
    <circle cx="86" cy="80" r="9" fill="#339966"/><path class="zh-draw" d="M81.5 80 l3 3 l6 -6.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></g>
  <g class="zh-float is-late"><rect class="zh-card" x="96" y="20" width="40" height="40" rx="10"/>
    <path d="M106 30 h20 v8 a10 10 0 0 1 -20 0 z" fill="#f2b600"/><rect x="113.5" y="47" width="5" height="5" fill="#d39e00"/><rect x="109" y="51" width="14" height="4" rx="1.5" fill="#d39e00"/></g>
  <path class="zh-twinkle" d="M128 76 l3 6 l6 3 l-6 3 l-3 6 l-3 -6 l-6 -3 l6 -3 z" fill="#f2b600"/>
  <circle class="zh-twinkle is-late" cx="28" cy="30" r="3" fill="#3366cc"/>
  <circle class="zh-twinkle is-later" cx="120" cy="100" r="2.5" fill="#990000"/>
</template><template v-else-if="kind === 'contest'">
  <g class="zh-float"><rect class="zh-card" x="40" y="30" width="80" height="66" rx="12"/>
    <rect x="40" y="30" width="80" height="16" rx="12" fill="#3366cc"/><rect x="40" y="40" width="80" height="6" fill="#3366cc"/>
    <rect x="54" y="24" width="5" height="12" rx="2.5" class="zh-ink"/><rect x="101" y="24" width="5" height="12" rx="2.5" class="zh-ink"/>
    <rect v-for="[x, y] in [[52,56],[68,56],[84,56],[100,56],[52,72],[68,72],[84,72]]" :key="`${x}-${y}`" class="zh-line" :x="x" :y="y" width="10" height="9" rx="2.5"/>
    <rect x="100" y="72" width="10" height="9" rx="2.5" fill="#339966" class="zh-pulse"/></g>
  <g class="zh-wave"><rect x="120" y="22" width="2.5" height="34" rx="1.2" class="zh-ink"/><path d="M122.5 23 q9 -4 16 1 v13 q-7 -5 -16 -1 z" fill="#990000"/></g>
</template><template v-else-if="kind === 'people'">
  <g class="zh-float"><circle cx="58" cy="62" r="17" fill="#3366cc"/><circle cx="58" cy="56" r="6.5" fill="#fff" opacity=".9"/><path d="M47 72 a11 8 0 0 1 22 0" fill="#fff" opacity=".9"/></g>
  <g class="zh-float is-late"><circle cx="102" cy="62" r="17" fill="#339966"/><circle cx="102" cy="56" r="6.5" fill="#fff" opacity=".9"/><path d="M91 72 a11 8 0 0 1 22 0" fill="#fff" opacity=".9"/></g>
  <g class="zh-float is-later"><circle cx="80" cy="50" r="20" fill="#990000" class="zh-ring"/><circle cx="80" cy="43" r="7.5" fill="#fff" opacity=".9"/><path d="M67 62 a13 9 0 0 1 26 0" fill="#fff" opacity=".9"/></g>
  <rect class="zh-line" x="52" y="90" width="56" height="6" rx="3"/>
  <circle class="zh-twinkle" cx="34" cy="34" r="3" fill="#f2b600"/><circle class="zh-twinkle is-late" cx="128" cy="32" r="3" fill="#3366cc"/>
</template><template v-else-if="kind === 'list'">
  <g class="zh-float"><rect class="zh-card" x="40" y="22" width="80" height="78" rx="12"/>
    <template v-for="(y, i) in [36, 52, 68, 84]" :key="y"><rect x="50" :y="y" width="8" height="8" rx="2.5" class="zh-line"/><rect class="zh-line" x="64" :y="y + 1" :width="[42, 34, 46, 28][i]" height="6" rx="3"/></template></g>
  <g class="zh-float is-late"><circle cx="118" cy="88" r="13" class="zh-card"/><circle cx="116" cy="86" r="6" fill="none" stroke="#3366cc" stroke-width="3"/><path d="M120.5 90.5 l5 5" stroke="#3366cc" stroke-width="3" stroke-linecap="round"/></g>
</template><template v-else-if="kind === 'lost'">
  <g class="zh-float"><rect class="zh-card" x="36" y="22" width="68" height="80" rx="12"/>
    <rect class="zh-line" x="48" y="36" width="44" height="6" rx="3"/><rect class="zh-line" x="48" y="50" width="36" height="6" rx="3"/><rect class="zh-line" x="48" y="64" width="40" height="6" rx="3"/>
    <text x="70" y="94" text-anchor="middle" font-size="16" font-weight="700" fill="#990000" font-family="system-ui, sans-serif">?</text></g>
  <g class="zh-search"><circle cx="110" cy="56" r="16" class="zh-card" stroke-width="4" style="stroke: #3366cc"/><path d="M121 68 l12 12" stroke="#3366cc" stroke-width="6" stroke-linecap="round"/></g>
</template><template v-else-if="kind === 'error'">
  <g class="zh-float"><rect class="zh-card" x="40" y="24" width="80" height="74" rx="12"/>
    <path d="M52 50 l12 10 l12 -12 l12 12 l12 -10" fill="none" stroke="#990000" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <rect class="zh-line" x="52" y="72" width="56" height="6" rx="3"/><rect class="zh-line" x="52" y="84" width="40" height="6" rx="3"/></g>
  <g class="zh-spin"><circle cx="122" cy="30" r="10" fill="#f2b600"/><circle cx="122" cy="30" r="4" class="zh-card"/></g>
</template><template v-else-if="kind === 'done'">
  <circle cx="80" cy="60" r="34" fill="#339966" opacity=".12" class="zh-pulse"/>
  <circle cx="80" cy="60" r="24" fill="#339966"/>
  <path class="zh-draw" d="M69 60 l8 8 l15 -16" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle class="zh-twinkle" cx="40" cy="34" r="3" fill="#3366cc"/><circle class="zh-twinkle is-late" cx="124" cy="36" r="3.5" fill="#f2b600"/><circle class="zh-twinkle is-later" cx="118" cy="94" r="2.5" fill="#990000"/>
</template><template v-else-if="kind === 'chart'">
  <g class="zh-float"><rect class="zh-card" x="36" y="24" width="88" height="76" rx="12"/>
    <rect class="zh-grow" x="50" y="62" width="11" height="26" rx="3" fill="#3366cc" opacity=".5"/><rect class="zh-grow is-late" x="66" y="48" width="11" height="40" rx="3" fill="#3366cc"/>
    <rect class="zh-grow is-later" x="82" y="70" width="11" height="18" rx="3" fill="#339966" opacity=".6"/><rect class="zh-grow" x="98" y="40" width="11" height="48" rx="3" fill="#339966"/>
    <rect class="zh-line" x="48" y="32" width="30" height="5" rx="2.5"/></g>
</template><template v-else-if="kind === 'chat'">
  <g class="zh-float"><rect class="zh-card" x="30" y="28" width="66" height="38" rx="14"/><rect class="zh-line" x="42" y="40" width="40" height="5" rx="2.5"/><rect class="zh-line" x="42" y="50" width="28" height="5" rx="2.5"/></g>
  <g class="zh-float is-late"><rect x="64" y="60" width="66" height="34" rx="14" fill="#3366cc"/>
    <circle class="zh-dot1" cx="84" cy="77" r="3.5" fill="#fff"/><circle class="zh-dot1 is-late" cx="97" cy="77" r="3.5" fill="#fff"/><circle class="zh-dot1 is-later" cx="110" cy="77" r="3.5" fill="#fff"/></g>
</template><template v-else-if="kind === 'medal'">
  <path d="M66 18 l10 30 h8 l10 -30 z" fill="#3366cc"/><path d="M80 48 l-8 -30 h-6 l10 30 z" fill="#990000"/>
  <g class="zh-swing"><circle cx="80" cy="72" r="24" fill="#f2b600"/><circle cx="80" cy="72" r="17" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>
    <path d="M80 62 l3.2 6.6 7.2 1 -5.2 5 1.3 7.2 -6.5 -3.4 -6.5 3.4 1.3 -7.2 -5.2 -5 7.2 -1 z" fill="#fff"/></g>
  <circle class="zh-twinkle" cx="40" cy="40" r="3" fill="#339966"/><circle class="zh-twinkle is-late" cx="122" cy="44" r="3" fill="#3366cc"/>
</template>
</svg>
</template>
