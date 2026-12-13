<!-- Faint scenes of rural Bengal. Series, edition and event covers without a picture of their own: village and paddy fields, river and boat, pond and water lilies.
     Page bands of village Bengal: monsoon with a bamboo bridge (home), a working river with sail boats and a lift net (dashboard), a winter morning with date palms and mustard (create, at the foot, shore above). A click replays the motion. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps<{ kind: 'series' | 'edition' | 'event' | 'home' | 'create' | 'dashboard'; layers?: string[]; progress?: number | null; dots?: number }>();
const band = computed(() => !['series', 'edition', 'event'].includes(props.kind));
const box = ref<HTMLElement | null>(null);
let still = false;
const uid = `cs${Math.random().toString(36).slice(2, 8)}`;
const SHORE = 'M0 0 H1600 V168' + Array.from({ length: 16 }, (_, i) => ` Q${1550 - i * 100} ${i % 2 ? 176 : 160} ${1500 - i * 100} 168`).join('') + ' Z';
const EDGE = SHORE.replace(/^M0 0 H1600 V168/, 'M1600 168').replace(/ Z$/, '');

function treeLine(y: number, seed: number, flat: number) {
  let d = `M0 ${y + 10}`;
  for (let x = 0, i = 0; x < 1600; i += 1) {
    const r = 12 + ((i * seed) % 15);
    d += ` a${r} ${(r * flat).toFixed(1)} 0 0 1 ${2 * r} 0`;
    x += 2 * r;
  }
  return `${d} V220 H0Z`;
}
const far = computed(() => treeLine(props.kind === 'edition' ? 136 : 128, props.kind === 'event' ? 7 : 5, 0.8));
const paddy = Array.from({ length: 100 }, (_, i) => `M${i * 16 + 6} 214 l-3 -12 M${i * 16 + 6} 214 l3 -11`).join(' ');
const done = computed(() => (props.progress == null ? 0.4 : Math.max(0, Math.min(1, props.progress))));
const boatX = computed(() => Math.round(720 + done.value * 640));
const kash = [...[18, 40, 62, 86, 108, 132, 154].map((x, i) => [x, 54 + ((i * 23) % 34)]), ...[1452, 1476, 1500, 1526, 1550, 1574, 1596].map((x, i) => [x, 50 + ((i * 19) % 38)])];
const lilies = [[760, 196, 1], [930, 204, 0.8], [1080, 194, 1.1], [1230, 204, 0.85]];
const pads = [[700, 202, 1], [820, 208, 0.8], [880, 196, 0.7], [1010, 206, 1], [1150, 200, 0.9], [1300, 206, 0.8]];
const CLOUD = 'M0 0 H72 C84 0 86 -18 72 -20 C70 -36 50 -40 40 -29 C34 -42 8 -40 8 -22 C-8 -22 -10 0 0 0Z';
const PALM = Array.from({ length: 12 }, (_, i) => i * 30);

const foot = computed(() => props.kind === 'create');
const FOOT = 'M0 220 H1600 V52' + Array.from({ length: 16 }, (_, i) => ` Q${1550 - i * 100} ${i % 2 ? 44 : 60} ${1500 - i * 100} 52`).join('') + ' Z';
const FOOT_EDGE = FOOT.replace(/^M0 220 H1600 V52/, 'M1600 52').replace(/ Z$/, '');
const bandFar = computed(() => {
  const a = ({ home: [134, 5, 0.8], create: [140, 5, 0.6], dashboard: [134, 9, 0.7] } as Record<string, [number, number, number]>)[props.kind];
  return a ? treeLine(...a) : '';
});
type Spots = number[][];
type Village = { ghats: Spots; hays: Spots; huts: Spots; bananas: Spots; cows: Spots; carts: Spots; boats: Spots };
const VILLAGE: Record<string, Partial<Village>> = {
  home: { ghats: [[392, 200, 0.8]], huts: [[1190, 160, 1], [1330, 156, 0.85]], bananas: [[1100, 166, 0.8], [1450, 156, 0.9]], boats: [[250, 212, 0.5]] },
  dashboard: { cows: [[1340, 198, 0.85, 0], [1530, 192, 0.75, 1]] },
  create: { hays: [[1040, 186, 0.9], [1076, 188, 0.7]], huts: [[1200, 184, 0.95]], carts: [[760, 214, 1]] },
};
const V = computed<Village>(() => ({ ghats: [], hays: [], huts: [], bananas: [], cows: [], carts: [], boats: [], ...VILLAGE[props.kind] }));
const COW_BODY = 'M-26 -30 Q-26 -36 -18 -36 H6 Q12 -42 18 -36 H22 L26 -32 V-22 Q24 -14 16 -14 H-20 Q-26 -14 -26 -22Z';
const COW_LEGS = 'M-20 -16 V0 M-13 -16 V0 M13 -16 V0 M20 -16 V0 M-26 -30 Q-32 -22 -30 -10';
const rain = Array.from({ length: 64 }, (_, i) => `M${(i * 97) % 1600} ${16 + ((i * 41) % 150)} l-6 16`).join('');
const kadam = [[-28, -70], [-10, -88], [14, -80], [28, -62], [-18, -52], [4, -58], [22, -90], [-34, -56]];
const homeLilies = [[150, 206, 0.8], [230, 212, 0.7], [320, 204, 0.9]];
const homePads = [[120, 210], [190, 204], [280, 214], [350, 208]];
const homeRings = [[700, 206, 0], [860, 196, 1.1], [960, 210, 0.5], [180, 212, 1.8], [330, 206, 2.3]];
const mustard = Array.from({ length: 180 }, (_, i) => `M${((i * 37) % 1600) + ((i * 7) % 9)} ${186 + ((i * 13) % 30)}h.01`).join('');
const dates = [[250, 182, 1], [330, 186, 0.8], [1480, 184, 0.9]];
const SAIL = 'M-74 -4 Q-62 14 -46 16 H46 Q62 14 74 -4 Q0 4 -74 -4Z';

let timer = 0;
function play() {
  if (still || !box.value) return;
  box.value.classList.remove('is-play');
  void box.value.offsetWidth;
  box.value.classList.add('is-play');
  clearTimeout(timer);
  timer = window.setTimeout(() => box.value?.classList.remove('is-play'), 1800);
}
onMounted(() => { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; });
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
<div ref="box" :class="`z-cart is-${kind}${band ? ' is-band' : ''}${foot ? ' is-foot' : ''}`" aria-hidden="true">
  <svg class="z-cart-svg" viewBox="0 0 1600 220" preserveAspectRatio="xMidYMax slice">
    <defs><clipPath :id="`${uid}-shore`"><path :d="foot ? FOOT : SHORE" /></clipPath></defs>
    <g :clip-path="foot ? `url(#${uid}-shore)` : undefined"><g :transform="foot ? 'translate(0 36)' : undefined">
    <g v-if="kind !== 'home'" class="z-cs-sun" :transform="`translate(1420 ${band ? 84 : 58})`"><circle class="z-cs-glow" r="40" /><circle class="z-cs-t2" r="26" /></g>
    <path v-for="([x, y, k], i) in [[260, 64, 1.1], [820, 44, 0.8], [1180, 72, 0.9]]" :key="'c' + i" :class="`z-cs-cloud ${kind === 'home' ? 'z-cs-t2' : 'z-cs-t1'}`" :style="`animation-delay:${-i * 5}s`" :d="CLOUD" :transform="`translate(${x} ${y}) scale(${k})`" />
    <g v-if="kind !== 'home'" class="z-cs-ink"><g v-for="([x, y, k], i) in [[1000, 40, 1], [1026, 54, 0.7], [978, 58, 0.55]]" :key="'b' + i" :transform="`translate(${x} ${y}) scale(${k})`"><path class="z-cs-bird" :style="`animation-delay:${i * 0.4}s`" d="M-12 0 Q-6 -7 0 0 Q6 -7 12 0" /></g></g>
    <g v-if="kind === 'home'" class="z-cs-b"><g v-for="i in 2" :key="'r' + i" class="z-cs-rain" :style="`animation-delay:${-i * 0.7}s`" :transform="`translate(${i * 40 - 40} ${i * 24 - 24})`"><path :d="rain" /></g></g>
    </g></g>
    <g :clip-path="band ? `url(#${uid}-shore)` : undefined"><g :transform="foot || !band ? undefined : 'translate(0 -48)'">
    <path v-if="!band" class="z-cs-t0" :d="far" />
    <path v-else class="z-cs-t0" :d="bandFar" />
    <template v-if="kind === 'series'">
      <path class="z-cs-t1" d="M0 170 C400 158 800 176 1600 162 V220 H0Z" />
      <path class="z-cs-t0" d="M0 196 C500 186 1000 202 1600 190 V220 H0Z" />
      <path class="z-cs-ail" d="M0 170 C400 158 800 176 1600 162 M0 196 C500 186 1000 202 1600 190" />
      <g class="z-cs-paddy"><path class="z-cs-ail" :d="paddy" /></g>
      <g transform="translate(1040 172)"><rect class="z-cs-t3" x="-36" y="-32" width="72" height="32" /><rect class="z-cs-white" x="-8" y="-22" width="16" height="22" /><path class="z-cs-t4" d="M-52 -30 L0 -66 L52 -30Z" /></g>
      <g transform="translate(1150 174)"><path class="z-cs-t3" d="M-26 0 C-26 -32 -10 -46 0 -50 C10 -46 26 -32 26 0Z" /><path class="z-cs-t4" d="M-2 -50 H2 V-62 H-2Z" /></g>
      <g v-for="([x, h, k], i) in [[860, 72, 1], [1270, 84, 1.05], [1330, 62, 0.8], [70, 64, 0.8]]" :key="'p' + i" :transform="`translate(${x} ${172 + (i % 2) * 6}) scale(${k})`">
        <path class="z-cs-t4" :d="`M-3 0 C-1 ${-h / 2} 2 ${-h * 0.8} 1 ${-h} H5 C6 ${-h * 0.8} 3 ${-h / 2} 3 0Z`" />
        <g class="z-cs-sway" :style="`animation-delay:${-i * 0.9}s`" :transform="`translate(3 ${-h})`"><path v-for="a in PALM" :key="a" class="z-cs-t3" d="M0 0 L28 -4 L28 4Z" :transform="`rotate(${a})`" /><circle class="z-cs-t4" r="7" /></g>
      </g>
    </template>

    <template v-else-if="kind === 'edition'">
      <path class="z-cs-t1" d="M0 156 C500 148 1100 160 1600 150 V168 H0Z" />
      <rect class="z-cs-t0" x="0" y="166" width="1600" height="54" />
      <path class="z-cs-ripple" d="M220 182 H300 M420 196 H480 M600 186 H660 M980 204 H1040 M1180 188 H1240 M1380 200 H1420" />
      <path class="z-cs-ripple is-slow" d="M330 204 H370 M760 208 H800 M1100 196 H1130 M520 176 H560" />
      <g transform="translate(1320 164) scale(.45)"><path class="z-cs-t3" d="M-60 0 H60 Q50 14 40 16 H-40 Q-50 14 -60 0Z" /><path class="z-cs-t2" d="M-26 0 C-26 -22 26 -22 26 0Z" /></g>
      <g :transform="`translate(${boatX} 0)`"><g class="z-cs-boat">
        <g transform="translate(0 190)">
          <path class="z-cs-t4" d="M-70 -2 H70 Q58 16 44 18 H-44 Q-58 16 -70 -2Z" />
          <path class="z-cs-t3" d="M-34 -2 C-34 -28 30 -28 30 -2Z" />
          <path class="z-cs-t4" d="M38 -2 V-96 H42 V-2Z" />
          <path class="z-cs-t2" d="M44 -92 C70 -70 84 -36 88 -8 H44Z" />
        </g>
      </g></g>
      <g v-for="([x, h], i) in kash" :key="'k' + i" class="z-cs-sway" :style="`animation-delay:${-i * 0.37}s`">
        <path class="z-cs-stem" :d="`M${x} 222 Q${x + 4} ${222 - h / 2} ${x + 9} ${222 - h}`" />
        <ellipse class="z-cs-white z-cs-plume" :cx="x + 11" :cy="214 - h" rx="6" ry="15" :transform="`rotate(14 ${x + 11} ${214 - h})`" />
      </g>
    </template>

    <template v-else-if="kind === 'event'">
      <path class="z-cs-t1" d="M0 164 C400 154 1200 166 1600 156 V220 H0Z" />
      <g transform="translate(140 0)">
      <path class="z-cs-t0" d="M560 220 C600 180 1360 174 1460 220Z" />
      <path class="z-cs-t1" d="M620 220 C660 190 1320 186 1400 220Z" />
      <ellipse v-for="([x, y, k], i) in pads" :key="'d' + i" class="z-cs-t3" :cx="x" :cy="y" :rx="24 * k" :ry="6 * k" />
      <g v-for="([x, y, k], i) in lilies" :key="'l' + i" class="z-cs-lily" :style="`animation-delay:${-i * 0.8}s`" :transform="`translate(${x} ${y}) scale(${k})`">
        <path v-for="a in [-50, -25, 0, 25, 50]" :key="a" :class="a ? 'z-cs-t3' : 'z-cs-t4'" d="M0 0 C-7 -8 -5 -20 0 -24 C5 -20 7 -8 0 0Z" :transform="`rotate(${a})`" />
      </g>
      </g>
      <g transform="translate(1260 200)" class="z-cs-egret">
        <path d="M-2 -26 L-4 0 M5 -26 L9 -3 L14 0" />
        <path class="is-fill" d="M-30 -36 C-20 -47 4 -49 15 -41 C20 -37 20 -31 14 -28 C2 -23 -16 -25 -30 -36Z" />
        <path class="z-cs-egret-neck" d="M12 -40 C20 -50 8 -58 14 -68 C16 -72 20 -73 22 -71" />
        <circle class="is-fill" cx="21" cy="-71" r="3.8" />
        <path class="is-fill" d="M23 -73 L38 -69 L23 -68.5Z" />
      </g>
      <g transform="translate(130 176)">
        <path class="z-cs-t4" d="M-5 0 V-60 H5 V0Z" />
        <g class="z-cs-sway"><path v-for="(a, i) in [-150, -120, -60, -30, -90]" :key="a" :class="i % 2 ? 'z-cs-t2' : 'z-cs-t3'" d="M0 0 C20 -14 60 -12 78 4 C56 0 22 4 0 0Z" :transform="`translate(0 -60) rotate(${a + 90})`" /></g>
      </g>
      <g transform="translate(1520 182)">
        <path class="z-cs-t4" d="M-3 0 C0 -50 10 -90 24 -130 H29 C16 -90 6 -50 4 0Z" />
        <g class="z-cs-sway" transform="translate(26 -130)"><path v-for="a in [-170, -140, -110, -70, -40, -10]" :key="a" class="z-cs-t3" d="M0 0 C18 -10 40 -4 54 16 C36 4 18 2 0 0Z" :transform="`rotate(${a + 90})`" /></g>
      </g>
    </template>

    <template v-else-if="kind === 'home'">
      <path class="z-cs-t1" d="M0 176 C200 168 400 172 600 182 L560 220 H0Z" />
      <path class="z-cs-t1" d="M1040 220 C1010 190 1060 160 1160 156 C1300 150 1500 152 1600 156 V220Z" />
      <path class="z-cs-t0" d="M1060 220 C1060 200 1120 184 1240 182 C1380 178 1500 184 1600 186 V220Z" />
      <path class="z-cs-t1 z-cs-b" d="M560 220 C590 196 600 186 640 184 H960 C1000 186 1010 196 1040 220Z" />
      <path class="z-cs-t1 z-cs-b" d="M60 220 C90 190 380 186 420 220Z" />
      <ellipse v-for="([x, y], i) in homePads" :key="'hp' + i" class="z-cs-t3" :cx="x" :cy="y" rx="18" ry="4.5" />
      <g v-for="([x, y, k], i) in homeLilies" :key="'hl' + i" class="z-cs-lily z-cs-r" :style="`animation-delay:${-i * 0.8}s`" :transform="`translate(${x} ${y}) scale(${k})`"><path v-for="a in [-50, -25, 0, 25, 50]" :key="a" :class="a ? 'z-cs-t2' : 'z-cs-t3'" d="M0 0 C-7 -8 -5 -20 0 -24 C5 -20 7 -8 0 0Z" :transform="`rotate(${a})`" /></g>
      <g class="z-cs-b"><ellipse v-for="([x, y, d], i) in homeRings" :key="'hr' + i" class="z-cs-ring" :style="`animation-delay:${-d}s`" :cx="x" :cy="y" rx="18" ry="4.5" /></g>
      <g class="z-cs-k">
        <path class="z-cs-line" d="M690 204 L716 169 M716 204 L690 169 M798 204 L822 162 M822 204 L798 162 M910 204 L934 161 M934 204 L910 161 M703 169 V155 M810 162 V148 M922 161 V147 M606 170 Q800 136 1036 152" />
        <path class="z-cs-stem" d="M600 182 Q800 150 1040 166" />
        <path class="z-cs-line" d="M362 196 L300 208" />
      </g>
      <g transform="translate(520 182)">
        <path class="z-cs-t3 z-cs-k" d="M-5 0 C-3 -16 -5 -30 -2 -40 H3 C5 -30 3 -16 6 0Z" />
        <g class="z-cs-sway"><circle class="z-cs-t2" cy="-70" r="38" /><circle v-for="([x, y], i) in kadam" :key="'kd' + i" class="z-cs-t3 z-cs-r" :cx="x" :cy="y" r="5" /></g>
      </g>
    </template>

    <template v-else-if="kind === 'dashboard'">
      <path class="z-cs-t1 z-cs-b" d="M0 160 C500 154 1100 164 1600 156 V220 H0Z" />
      <path class="z-cs-t1" d="M0 176 C120 170 260 176 360 196 L380 220 H0Z" />
      <path class="z-cs-t1" d="M1240 220 C1290 186 1460 176 1600 172 V220Z" />
      <g class="z-cs-b"><path class="z-cs-ripple" d="M420 210 H480 M600 186 H650 M820 204 H880 M1000 176 H1040 M1160 210 H1210 M560 214 H600" /><path class="z-cs-ripple is-slow" d="M700 172 H740 M900 188 H940 M1220 184 H1260" /></g>
      <g transform="translate(170 192)">
        <path class="z-cs-stem z-cs-k" d="M-60 0 V-34 M-20 0 V-38 M20 0 V-38 M60 0 V-34" />
        <path class="z-cs-t3 z-cs-b" d="M-76 -32 L-56 -52 H56 L76 -32Z" />
        <path class="z-cs-line z-cs-b" d="M-40 -50 L-46 -34 M0 -50 V-34 M40 -50 L46 -34" />
        <path class="z-cs-t2 z-cs-r" d="M-50 0 C-50 -14 -30 -14 -30 0Z M-10 0 C-10 -12 10 -12 10 0Z M30 0 C30 -16 52 -16 52 0Z" />
      </g>
      <g class="z-cs-k"><path class="z-cs-t3" d="M340 194 H520 V198 H340Z" /><path class="z-cs-stem" d="M360 198 V214 M410 198 V214 M460 198 V214 M510 198 V214" /></g>
      <g>
        <path class="z-cs-stem z-cs-k" d="M1000 206 V184 M1016 206 V184 M990 184 H1030 M1010 184 L930 118 M930 118 Q900 124 892 150 M930 118 Q960 124 968 150" />
        <path class="z-cs-t2 z-cs-b" d="M892 150 Q930 176 968 150 Q930 162 892 150Z" />
        <path class="z-cs-ail z-cs-k" d="M904 153 L912 164 M920 156 V169 M940 156 V169 M956 153 L948 164" />
      </g>
      <g v-for="([x, y, k], i) in [[720, 196, 1], [1120, 180, 0.65], [1250, 166, 0.3]]" :key="'sb' + i" class="z-cs-r" :transform="`translate(${x} 0)`"><g class="z-cs-boat" :style="`animation-delay:${-i * 1.3}s`"><g :transform="`translate(0 ${y}) scale(${k})`">
        <path class="z-cs-t4" :d="SAIL" />
        <path class="z-cs-t3" d="M-30 -2 C-30 -26 26 -26 26 -2Z" />
        <path class="z-cs-t4" d="M34 -2 V-104 H38 V-2Z" />
        <path class="z-cs-t2" d="M40 -100 L92 -88 L84 -10 L40 -8Z" />
        <path class="z-cs-line" d="M41 -70 L89 -61 M41 -40 L86 -35" />
      </g></g></g>
      <g transform="translate(1440 180)">
        <path class="z-cs-t3 z-cs-k" d="M-6 0 C-4 -20 -6 -34 -2 -48 H4 C6 -34 4 -20 8 0Z" />
        <g class="z-cs-sway"><ellipse class="z-cs-t2" cy="-56" rx="64" ry="18" /><ellipse class="z-cs-t3" cy="-68" rx="44" ry="14" /></g>
      </g>
    </template>

    <template v-else-if="kind === 'create'">
      <g class="z-cs-b"><rect v-for="([x, y, w], i) in [[-60, 146, 720], [820, 154, 640], [300, 162, 900]]" :key="'m' + i" class="z-cs-t1 z-cs-mist" :style="`animation-delay:${-i * 9}s`" :x="x" :y="y" :width="w" height="6" rx="3" /></g>
      <path class="z-cs-t0" d="M0 172 C400 164 1000 178 1600 168 V220 H0Z" />
      <path class="z-cs-dots z-cs-r" :d="mustard" />
      <path class="z-cs-t1 z-cs-k" d="M0 208 C400 200 900 212 1600 202 V214 C900 224 400 212 0 220Z" />
      <g v-for="([x, y, k], i) in dates" :key="'dt' + i" :transform="`translate(${x} ${y}) scale(${k})`">
        <path class="z-cs-t4" d="M-4 0 L-3 -96 H3 L4 0Z" />
        <path class="z-cs-line z-cs-k" d="M-4 -20 L4 -28 M-4 -40 L4 -48 M-4 -60 L4 -68" />
        <g class="z-cs-sway" :style="`animation-delay:${-i * 1.4}s`" transform="translate(0 -98)"><path v-for="a in [-165, -140, -115, -95, -75, -50, -25]" :key="a" class="z-cs-t3" d="M0 0 L36 -3 L36 3Z" :transform="`rotate(${a})`" /></g>
        <path class="z-cs-t4 z-cs-r" d="M-3 -88 C-12 -88 -14 -74 -6 -72 H6 C14 -74 12 -88 3 -88Z" />
      </g>
      <g class="z-cs-k"><rect class="z-cs-t3" x="1218" y="128" width="8" height="16" /><circle v-for="(d, i) in [0, 1.4, 2.8]" :key="'sm' + i" class="z-cs-t1 z-cs-smoke" :style="`animation-delay:${-d}s`" cx="1222" cy="120" r="8" /></g>
    </template>

    <template v-if="band">
      <g v-for="([x, y, k], i) in V.ghats" :key="'gh' + i" class="z-cs-k" :transform="`translate(${x} ${y}) scale(${k})`"><rect class="z-cs-t3" x="-48" y="-30" width="8" height="24" /><rect class="z-cs-t3" x="40" y="-30" width="8" height="24" /><rect class="z-cs-t2" x="-40" y="-14" width="80" height="6" /><rect class="z-cs-t2" x="-32" y="-8" width="64" height="6" /><rect class="z-cs-t2" x="-24" y="-2" width="48" height="6" /></g>
      <g v-for="([x, y, k], i) in V.hays" :key="'hy' + i" class="z-cs-r" :transform="`translate(${x} ${y}) scale(${k})`"><path class="z-cs-t2" d="M-22 0 C-24 -30 -10 -46 0 -50 C10 -46 24 -30 22 0Z" /><path class="z-cs-line z-cs-k" d="M0 -50 V-62" /></g>
      <g v-for="([x, y, k], i) in V.huts" :key="'hu' + i" class="z-cs-r" :transform="`translate(${x} ${y}) scale(${k})`"><rect class="z-cs-t2" x="-34" y="-30" width="68" height="30" /><rect class="z-cs-t3 z-cs-k" x="-7" y="-20" width="14" height="20" /><path class="z-cs-t4" d="M-50 -24 Q0 -36 50 -24 L28 -58 Q0 -64 -28 -58Z" /></g>
      <g v-for="([x, y, k], i) in V.bananas" :key="'bn' + i" :transform="`translate(${x} ${y}) scale(${k})`"><path class="z-cs-t4" d="M-4 0 V-50 H4 V0Z" /><g class="z-cs-sway" :style="`animation-delay:${-i * 1.1}s`"><path v-for="(a, j) in [-150, -120, -60, -30, -90]" :key="a" :class="j % 2 ? 'z-cs-t2' : 'z-cs-t3'" d="M0 0 C16 -12 48 -10 62 4 C44 0 18 4 0 0Z" :transform="`translate(0 -50) rotate(${a + 90})`" /></g></g>
      <g v-for="([x, y, k, f], i) in V.cows" :key="'cw' + i" class="z-cs-k z-cs-beast" :transform="`translate(${x} ${y}) scale(${f ? -k : k} ${k})`"><path class="is-leg" :d="COW_LEGS" /><path :d="COW_BODY" /><g class="z-cs-graze" :style="`animation-delay:${-i * 3}s`"><path d="M22 -34 L38 -30 L42 -22 L36 -18 L26 -24Z" /><path class="is-leg" d="M30 -33 L28 -40 M35 -32 L38 -38" /></g></g>
      <g v-for="([x, y, k], i) in V.carts" :key="'ct' + i" :transform="`translate(${x} ${y}) scale(${k})`">
        <g class="z-cs-r"><path class="z-cs-t3" d="M-56 -26 H18 V-20 H-56Z" /><path class="z-cs-t2" d="M-52 -26 C-52 -54 10 -54 10 -26Z" /></g>
        <path class="z-cs-line z-cs-k" d="M18 -23 L70 -28 M-30 -12 a12 12 0 1 0 24 0 a12 12 0 1 0 -24 0 M-30 -12 H-6 M-18 -24 V0" />
        <g class="z-cs-k z-cs-beast" transform="translate(88 0) scale(.8)"><path class="is-leg" :d="COW_LEGS" /><path :d="COW_BODY" /><path d="M22 -34 L38 -30 L42 -22 L36 -18 L26 -24Z" /><path class="is-leg" d="M30 -33 L28 -40 M35 -32 L38 -38" /></g>
      </g>
      <g v-for="([x, y, k], i) in V.boats" :key="'bt' + i" class="z-cs-r" :transform="`translate(${x} 0)`"><g class="z-cs-boat" :style="`animation-delay:${-i * 1.6}s`"><g :transform="`translate(0 ${y}) scale(${k})`"><path class="z-cs-t4" d="M-74 -4 Q-62 14 -46 16 H46 Q62 14 74 -4 Q0 4 -74 -4Z" /><path class="z-cs-t3" d="M-30 -2 C-30 -26 26 -26 26 -2Z" /><path class="z-cs-line" d="M-44 -2 L-96 24" /></g></g></g>
    </template>
    </g></g>
    <path v-if="band" class="z-cs-shore" :d="foot ? FOOT_EDGE : EDGE" />
  </svg>
  <button type="button" class="z-cart-hit" tabindex="-1" @click="play"></button>
</div>
</template>
