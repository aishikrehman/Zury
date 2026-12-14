<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { text } from '@/lib/shell';
let seen = false;
try { seen = sessionStorage.getItem('z-art-seen') === '1'; } catch { seen = false; }
const still = seen;
if (!seen) { seen = true; try { sessionStorage.setItem('z-art-seen', '1'); } catch { seen = true; } }

type Mark = { at: number; type?: string };
const props = defineProps<{
  kind: 'series' | 'edition' | 'event' | 'home' | 'dashboard' | 'create' | 'org';
  layers?: string[]; progress?: number | null; dots?: number; mark?: string;
  art?: { type?: string; wikis?: string[]; cheer?: boolean; logos?: string[] } | null;
  span?: [string, string] | null; marks?: Mark[]; nowLabel?: string;
  rings?: number[]; bars?: number[]; labels?: string[]; nums?: string[]; people?: number; logo?: string;
}>();
const band = computed(() => ['home', 'dashboard', 'create'].includes(props.kind));
const SCRIPT: Record<string, string> = { bn: 'অ', as: 'অ', en: 'W', simple: 'W', hi: 'अ', mr: 'अ', ne: 'अ', sa: 'अ', ar: 'ي', fa: 'ف', ur: 'ے', ps: 'ي', zh: '文', ja: 'あ', ko: '한', ru: 'Ж', uk: 'Ї', bg: 'Ж', sr: 'Ж', el: 'Ω', he: 'א', ta: 'அ', te: 'అ', kn: 'ಅ', ml: 'അ', gu: 'અ', pa: 'ਅ', or: 'ଅ', si: 'අ', th: 'ก', my: 'က', ka: 'ა', hy: 'Ա', am: 'አ', km: 'ក', lo: 'ກ', bo: 'ཀ', sat: 'ᱚ', commons: 'C', wikidata: 'Q', meta: 'M', species: 'S' , yi: 'א', mni: 'ꯃ', mai: 'अ', bh: 'अ', new: 'अ', bpy: 'অ', dty: 'अ', pnb: 'ي', sd: 'ي', ckb: 'ي', ug: 'ي', dz: 'ཀ', zh_yue: '文', wuu: '文', gan: '文'};
const FILL = ['W', 'অ', 'Ω', '文', 'Ж', 'ي', 'अ', 'あ', 'ა', 'அ', 'ก', 'Q', '한', 'א'];
const langOf = (w: string) => {
  const m = /^([a-z-]+?)(wiki|wiktionary|wikisource|wikivoyage|wikibooks|wikiquote|wikinews|wikiversity)$/.exec(w.replace(/\.org$/, '').replace(/\./g, ''));
  return m ? m[1].replace(/-/g, '_') : w;
};
const letterOf = (w: string) => SCRIPT[langOf(w)] || 'W';
const letters = computed(() => { const raw = (props.art?.wikis || []).map(letterOf); const own = [...new Set(raw)]; return [...own, ...FILL.filter((x) => !own.includes(x))]; });
const tone = computed(() => ({ series: 'r', edition: 'g', event: 'b', org: 'b', home: 'b', dashboard: 'g', create: 'r' } as Record<string, string>)[props.kind]);

const PROJ: [RegExp, string[]][] = [[/wikisource$/, ['g', 'b', 'r']], [/wiktionary$|wikiquote$|wikibooks$/, ['r', 'b', 'g']], [/wikivoyage$|wikinews$|wikiversity$/, ['g', 'r', 'b']], [/commons|wikidata/, ['r', 'g', 'b']], [/wiki$/, ['b', 'r', 'g']]];
const one = computed(() => { const w = String((props.art?.wikis || [])[0] || '').replace(/\.org$/, '').replace(/\./g, ''); const hit = w && PROJ.find(([re]) => re.test(w)); return hit ? hit[1][0] : tone.value; });
const SEASON = (() => { const d = new Date(); const n = (d.getMonth() + 1) * 100 + d.getDate(); return n >= 415 && n < 615 ? 'grishma' : n >= 615 && n < 815 ? 'barsha' : n >= 815 && n < 1015 ? 'sharat' : n >= 1015 && n < 1215 ? 'hemanta' : n >= 215 && n < 415 ? 'basanta' : 'sheet'; })();
const RAIN = Array.from({ length: 22 }, (_, i) => [140 + ((i * 53) % 620), 10 + ((i * 37) % 120)]);
const PADDY = Array.from({ length: 9 }, (_, i) => 150 + i * 26);
const SHIMUL = [[230, 64], [262, 50], [300, 70], [282, 96], [214, 98]];
const ALPANA = Array.from({ length: 40 }, (_, i) => 20 + i * 40);
const uid = Math.random().toString(36).slice(2, 8);
const CX = 1250; const CY = 100; const R = 80;
const PX = CX - 34; const PY = CY + 14;
const star = (r: number) => Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2 - Math.PI / 2; const rr = i % 2 ? r * 0.72 : r; return `${i ? 'L' : 'M'}${(Math.cos(a) * rr).toFixed(1)} ${(Math.sin(a) * rr).toFixed(1)}`; }).join('') + 'Z';
const STARS = [14, 28, 42, 56, 70, 84, 98].map(star);
const leaf = (l: number) => `M0 0 C${l * 0.3} ${-l * 0.3} ${l * 0.22} ${-l * 0.8} 0 ${-l} C${-l * 0.22} ${-l * 0.8} ${-l * 0.3} ${-l * 0.3} 0 0Z`;
const KANTHA = [{ r: 46, n: 12, l: 16 }].map((k) => ({ ...k, d: leaf(k.l), a: Array.from({ length: k.n }, (_, i) => (i * 360) / k.n) }));
const STITCH = [20, 64];
const SUN = { x: 780, y: 150, r: 44 };
const BIRDS = [[700, 52, 1], [736, 40, 0.8], [762, 60, 0.65], [1430, 30, 0.7]];
const GRASS = Array.from({ length: 16 }, (_, i) => { const x = 60 + i * 17 + (i % 3) * 5; const h = 34 + ((i * 37) % 26); const bend = (i % 2 ? 1 : -1) * (6 + (i % 4) * 3); return { stem: `M${x} 200 Q${x + bend * 0.3} ${200 - h * 0.6} ${x + bend} ${200 - h}`, tip: [x + bend, 200 - h], kash: i % 3 === 0 }; });
type Scene = { sun?: boolean; hills?: boolean; boat?: boolean; birds?: boolean; grass?: boolean; kl?: boolean; kr?: boolean; fl?: number; pads?: boolean; amp: number; lift: number };
const SCENES: Record<string, Scene> = {
  event: { fl: 3, pads: true, kr: true, amp: 1, lift: 0 },
  series: { sun: true, hills: true, boat: true, birds: true, amp: 0.6, lift: 18 },
  edition: { grass: true, sun: true, birds: true, kl: true, fl: 1, amp: 0.8, lift: 10 },
  org: { kl: true, kr: true, birds: true, fl: 2, amp: 0.5, lift: -6 },
  home: { sun: true, hills: true, boat: true, birds: true, grass: true, kl: true, kr: true, fl: 3, pads: true, amp: 1, lift: 0 },
  dashboard: { sun: true, grass: true, birds: true, fl: 2, kr: true, amp: 0.7, lift: 8 },
  create: { boat: true, hills: true, birds: true, fl: 1, amp: 1.2, lift: 4 },
};
const S = computed(() => SCENES[props.kind] || SCENES.event);
const waves = computed(() => { const a = S.value.amp * 0.6; const l = S.value.lift; return Array.from({ length: 7 }, (_, i) => { const k = (i - 3) * 1.6; return `M-20 ${104 + l + k * 9} C240 ${104 + l - 84 * a + k * 7} ${CX - 360} ${104 + l + 92 * a + k * 4} ${PX} ${PY + k * 2.6} C${CX + 120} ${CY - 80 * a + k * 3} ${CX + 230} ${CY + 110 * a + k * 6} 1620 ${96 - l + k * 10}`; }); });
const PADS: number[][] = [];
const pad = (rx: number) => `M0 0 L${rx} -3 A${rx} ${rx * 0.4} 0 1 1 ${rx} 3 Z`;
const petal = (n: number, r: number) => Array.from({ length: n }, (_, i) => (i * 360) / n).map((a) => ({ a, r }));
const FLOWERS = computed(() => ALLFL.value.slice(0, S.value.fl ?? 3));
const ALLFL = computed(() => [
  { x: CX - 118, y: CY - 52, r: 24, n: 10, c: 'r', ch: letters.value[1] },
  { x: CX + 196, y: CY + 38, r: 38, n: 12, c: 'b', ch: letters.value[2] },
  { x: CX - 300, y: CY + 58, r: 17, n: 9, c: 'g', ch: letters.value[3] },
]);
const XS = [[180, 40], [560, 176], [930, 26], [1490, 178], [1560, 30], [760, 70]];
const SLASH = ['M1015 12 L1075 -30', 'M1395 196 L1440 160', 'M330 190 L370 158'];
const HILLS = ['M520 160 L640 92 L700 126 L790 58 L880 120 L960 84 L1080 160 Z', 'M600 160 L700 112 L770 140 L850 98 L930 140 L1010 116 L1100 160 Z', 'M470 160 L560 128 L640 150 L720 122 L800 160 Z'];

const narrow = ref(false);
let mq: MediaQueryList | null = null;
const onMq = () => { narrow.value = !!mq && mq.matches; };
onMounted(() => { mq = window.matchMedia('(max-width: 991.98px)'); onMq(); mq.addEventListener('change', onMq); if (root.value && 'ResizeObserver' in window) { ro = new ResizeObserver(([e]) => { const { width, height } = e.contentRect; if (width > 0) vbH.value = Math.max(220, Math.min(1600, Math.round((740 * height) / width))); measure(); }); ro.observe(root.value); const cr = crumbs(); if (cr) ro.observe(cr); } });
onBeforeUnmount(() => { if (mq) mq.removeEventListener('change', onMq); if (ro) ro.disconnect(); });
const tall = computed(() => true);
const root = ref<HTMLElement | null>(null);
const vbH = ref(300);
let ro: ResizeObserver | null = null;
const crumbDrop = ref(90);
const crumbs = () => root.value?.closest('.z-evhead')?.querySelector<HTMLElement>('.z-crumbs') || null;
function measure() { const cr = crumbs(); const el = root.value; if (!cr || !el) return; const a = el.getBoundingClientRect(); if (a.width > 0) crumbDrop.value = Math.max(0, Math.round(((cr.getBoundingClientRect().bottom - a.top) * 740) / a.width) + 30); }
const drop = computed(() => (narrow.value && ['event', 'series', 'edition', 'org'].includes(props.kind) ? crumbDrop.value : 0));
const bottom = computed(() => (narrow.value ? vbH.value - drop.value : 300));
const SEATS = [[0, 0, 62], [104, 34, 40], [-98, 46, 34]];
const seals = computed(() => (props.art?.logos || []).slice(0, 3).map((src, i) => ({ src, x: CX + SEATS[i][0], y: CY + SEATS[i][1], r: SEATS[i][2], i })));
const box = computed(() => (narrow.value ? (props.kind === 'create' ? `860 ${300 - vbH.value} 740 ${vbH.value}` : `860 ${-drop.value} 740 ${vbH.value}`) : props.kind === 'create' ? '0 -100 1600 300' : '0 0 1600 300'));
const lowAt = (y: number) => Array.from({ length: 6 }, (_, i) => { const k = i - 2.5; return `M-20 ${y + k * 7} C300 ${y - 30 + k * 5} 700 ${y + 64 + k * 4} 1000 ${y + 26 + k * 5} S1450 ${y - 10 + k * 6} 1620 ${y + 14 + k * 8}`; });
const LOW = computed(() => (narrow.value ? [] : lowAt(236)));
</script>

<template>
<div :class="`z-cart z-sign z-wa z-sx-${one} is-${kind}${still ? ' is-still' : ''}${band ? ' is-band' : ''}${kind === 'create' ? ' is-foot' : ''}`" aria-hidden="true" ref="root">
  <svg class="z-sign-svg z-wa-fade" :viewBox="box" :preserveAspectRatio="tall ? (kind === 'create' ? 'xMidYMax meet' : 'xMidYMin meet') : 'xMaxYMid meet'" font-family="Google Sans, sans-serif">
    <defs><clipPath :id="`wa-a-${uid}`"><circle :cx="CX - 190" :cy="CY - 18" r="96" /></clipPath><clipPath :id="`wa-b-${uid}`"><circle cx="400" cy="122" r="66" /></clipPath></defs>
    <clipPath :id="`wa-s-${uid}`"><rect x="0" y="0" width="1600" :height="SUN.y" /></clipPath>
    <circle v-if="S.sun" class="z-wa-sun" :cx="SUN.x" :cy="SUN.y" :r="SUN.r" :clip-path="`url(#wa-s-${uid})`" />
    <path v-if="S.sun" class="z-wa-x" :d="`M${SUN.x - 150} ${SUN.y} H${SUN.x + 150}`" />
    <path v-for="(h, i) in (S.hills ? HILLS : [])" :key="'h' + i" :class="`z-wa-hill is-${i}`" :d="h" />
    <g v-if="S.kr" :clip-path="`url(#wa-a-${uid})`" class="z-wa-geo is-tone"><g :transform="`translate(${CX - 190} ${CY - 18})`"><g v-for="(k, i) in KANTHA" :key="'k' + i"><path v-for="a in k.a" :key="a" :d="k.d" :transform="`rotate(${a}) translate(0 ${-k.r + k.l})`" /></g><circle v-for="s in STITCH" :key="'s' + s" class="z-wa-stitch" :r="s" /></g></g>
    <g v-if="S.kl" :clip-path="`url(#wa-b-${uid})`" class="z-wa-geo is-tone"><g transform="translate(400 122)"><g v-for="(k, i) in KANTHA" :key="'k' + i"><path v-for="a in k.a" :key="a" :d="k.d" :transform="`rotate(${a + 7}) translate(0 ${-k.r + k.l})`" /></g><circle v-for="s in STITCH" :key="'s' + s" class="z-wa-stitch" :r="s" /></g></g>
    <g v-for="s in seals" :key="'sl' + s.i" class="z-wa-seal" :style="`animation-delay:${s.i * 0.15}s`">
      <circle class="z-wa-disc" :cx="s.x" :cy="s.y" :r="s.r" />
      <circle class="z-wa-ring" :cx="s.x" :cy="s.y" :r="s.r - 4" />
      <clipPath :id="`wa-l${s.i}-${uid}`"><circle :cx="s.x" :cy="s.y" :r="s.r - 10" /></clipPath>
      <image :href="s.src" :x="s.x - s.r * 0.6" :y="s.y - s.r * 0.6" :width="s.r * 1.2" :height="s.r * 1.2" preserveAspectRatio="xMidYMid meet" :clip-path="`url(#wa-l${s.i}-${uid})`" />
    </g>
    <path v-for="(w, i) in waves" :key="'w' + i" :class="'z-wa-wave'" :d="w" :style="`animation-delay:${i * 0.05}s`" />
    <g v-for="(fl, j) in FLOWERS" :key="'f' + j" :class="`z-wa-flower `" :transform="`translate(${fl.x} ${fl.y})`">
      <g class="z-wa-spin" :style="`animation-delay:${j * -3}s`"><path v-for="p in petal(fl.n, fl.r)" :key="p.a" class="z-wa-petal" :d="leaf(fl.r)" :transform="`rotate(${p.a})`" /><path v-for="p in petal(fl.n, fl.r)" :key="'i' + p.a" class="z-wa-petal" :d="leaf(fl.r * 0.62)" :transform="`rotate(${p.a + 180 / fl.n})`" /></g>
      <circle class="z-wa-core" :r="fl.r * 0.26" />
      <text v-if="fl.ch" class="z-wa-core-t" dy=".35em" text-anchor="middle" :font-size="fl.r * 0.32">{{ fl.ch }}</text>
    </g>
    <g v-for="(p, i) in (S.pads ? PADS : [])" :key="'pd' + i" class="z-wa-pad" :transform="`translate(${p[0]} ${p[1]}) rotate(${p[3]})`"><path :d="pad(p[2])" /></g>
    <g v-if="S.boat" class="z-wa-boat" transform="translate(560 166)"><path class="z-wa-hull" d="M-46 -4 Q-30 10 0 11 Q30 10 50 -8 Q20 2 -46 -4Z" /><path class="z-wa-line" d="M2 1 V-52" /><path class="z-wa-sail" d="M4 -50 Q30 -34 26 -4 Q14 -6 4 -2Z" /><path class="z-wa-line" d="M-60 14 Q-30 8 0 15 T60 12" /></g>
    <path v-for="(b, i) in (S.birds ? BIRDS : [])" :key="'bd' + i" class="z-wa-bird" :d="`M${b[0]} ${b[1]} q${7 * b[2]} ${-7 * b[2]} ${14 * b[2]} 0 q${7 * b[2]} ${-7 * b[2]} ${14 * b[2]} 0`" />
    <path v-for="(w, i) in (tall && kind !== 'create' ? LOW : [])" :key="'lw' + i" class="z-wa-wave is-low" :d="w" />
    <g v-if="S.grass" class="z-wa-grass" :transform="tall && kind !== 'create' ? `translate(0 ${bottom - 200})` : undefined"><path v-for="(g, i) in GRASS" :key="'g' + i" :d="g.stem" /><g v-for="(g, i) in GRASS.filter((x) => x.kash)" :key="'kh' + i" :class="'z-wa-kash'" :transform="`translate(${g.tip[0]} ${g.tip[1]})`"><path d="M0 0 q-6 -10 -2 -20 M0 0 q6 -9 3 -19 M0 0 q-1 -12 1 -24" /></g></g>
    <g :class="`z-wa-season is-${SEASON}`" :transform="tall && kind !== 'create' ? `translate(0 ${bottom - 200})` : undefined">
      <path v-for="(d, i) in (SEASON === 'barsha' ? RAIN : [])" :key="'rn' + i" class="z-wa-rain" :d="`M${d[0]} ${d[1]} l-6 16`" />
      <g v-if="SEASON === 'hemanta'" class="z-wa-paddy"><path v-for="x in PADDY" :key="'pd' + x" :d="`M${x} 200 Q${x + 4} 160 ${x + 16} 138 M${x + 16} 138 q-2 8 -8 12 M${x + 12} 146 q-2 8 -8 11 M${x + 8} 155 q-1 7 -7 9`" /></g>
      <g v-if="SEASON === 'sheet'" class="z-wa-palm" transform="translate(250 200)"><path d="M0 0 C2 -40 -2 -80 4 -118" /><path d="M4 -118 q-30 -2 -52 22 M4 -118 q30 -4 50 20 M4 -118 q-20 -20 -46 -18 M4 -118 q22 -22 48 -16 M4 -118 q-4 -24 -2 -40" /><path d="M-2 -60 h10 M-1 -40 h10 M0 -20 h10 M-2 -80 h10" /><path class="z-wa-mist" d="M-120 -30 h260 M-90 -18 h220" /></g>
      <g v-if="SEASON === 'basanta'" class="z-wa-shimul"><path class="z-wa-branch" d="M140 150 Q210 110 320 40 M220 104 q20 -10 30 -40" /><g v-for="(p, i) in SHIMUL" :key="'sm' + i" :transform="`translate(${p[0]} ${p[1]})`"><path v-for="a in [0, 72, 144, 216, 288]" :key="a" :d="leaf(11)" :transform="`rotate(${a})`" /></g></g>
      <g v-if="SEASON === 'grishma'" class="z-wa-rays"><path v-for="a in [200, 220, 240, 260, 280, 300, 320, 340]" :key="'ry' + a" :d="`M${SUN.x + Math.cos(a * Math.PI / 180) * 56} ${SUN.y + Math.sin(a * Math.PI / 180) * 56} L${SUN.x + Math.cos(a * Math.PI / 180) * 72} ${SUN.y + Math.sin(a * Math.PI / 180) * 72}`" /></g>
      <g v-if="SEASON === 'sharat'" class="z-wa-kash"><path v-for="x in PADDY" :key="'ks' + x" :d="`M${x} 200 Q${x + 2} 170 ${x + 8} 140 M${x + 8} 140 q-7 -10 -3 -22 M${x + 8} 140 q6 -9 3 -20 M${x + 8} 140 q-1 -13 1 -26`" /></g>
    </g>
    <g v-if="art && art.cheer" class="z-wa-cheer">
      <circle v-for="x in ALPANA" :key="'al' + x" :cx="x" cy="192" r="3" />
      <path v-for="x in ALPANA" :key="'ap' + x" class="z-wa-alp" :d="`M${x + 8} 192 q12 -12 24 0 q-12 12 -24 0`" />
      <g :transform="`translate(${CX + 62} ${CY + 54})`"><path class="z-wa-ribbon" d="M-8 -26 L-14 -2 M8 -26 L14 -2" /><circle class="z-wa-medal" r="14" /><path class="z-wa-medal-s" d="M0 -7 l2 5 5 0 -4 3 2 5 -5 -3 -5 3 2 -5 -4 -3 5 0z" /></g>
    </g>
    <path v-for="(x, i) in XS" :key="'x' + i" class="z-wa-x" :d="`M${x[0] - 5} ${x[1] - 5} l10 10 M${x[0] + 5} ${x[1] - 5} l-10 10`" />
    <path v-for="(s, i) in SLASH" :key="'s' + i" class="z-wa-x" :d="s" />
  </svg>
</div>
</template>
