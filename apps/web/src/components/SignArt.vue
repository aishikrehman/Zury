<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { text } from '@/lib/shell';

type Mark = { at: number; type?: string };
const props = defineProps<{
  kind: 'series' | 'edition' | 'event' | 'home' | 'dashboard' | 'create' | 'org';
  layers?: string[]; progress?: number | null; dots?: number; mark?: string;
  art?: { type?: string; wikis?: string[] } | null;
  span?: [string, string] | null; marks?: Mark[]; nowLabel?: string;
  rings?: number[]; bars?: number[]; labels?: string[]; nums?: string[]; people?: number;
}>();
const tx = (s: string) => text.value.t(s);
const steps = computed(() => props.labels || [tx('Series'), tx('Edition'), tx('Event')]);
const stepNums = computed(() => props.nums || ['1', '2', '3'].map((n) => text.value.digits(n)));
const band = computed(() => ['home', 'dashboard', 'create'].includes(props.kind));

const SCRIPT: Record<string, string> = { bn: 'অ', as: 'অ', en: 'W', simple: 'W', hi: 'अ', mr: 'अ', ne: 'अ', sa: 'अ', ar: 'ي', fa: 'ف', ur: 'ے', ps: 'ي', zh: '文', ja: 'あ', ko: '한', ru: 'Ж', uk: 'Ї', bg: 'Ж', sr: 'Ж', el: 'Ω', he: 'א', ta: 'அ', te: 'అ', kn: 'ಅ', ml: 'അ', gu: 'અ', pa: 'ਅ', or: 'ଅ', si: 'අ', th: 'ก', my: 'က', ka: 'ა', hy: 'Ա', am: 'አ', km: 'ក', lo: 'ກ', bo: 'ཀ', sat: 'ᱚ', commons: 'C', wikidata: 'Q', meta: 'M', species: 'S' };
const FILL = ['W', 'অ', 'Ω', '文', 'Ж', 'ي', 'अ', 'あ', 'ა', 'அ', 'ก', 'Q', '한', 'א'];
const langOf = (w: string) => {
  const m = /^([a-z-]+?)(wiki|wiktionary|wikisource|wikivoyage|wikibooks|wikiquote|wikinews|wikiversity)$/.exec(w.replace(/\.org$/, '').replace(/\./g, ''));
  return m ? m[1].replace(/-/g, '_') : w;
};
const letterOf = (w: string) => SCRIPT[langOf(w)] || (langOf(w)[0] || 'W').toUpperCase();
const own = computed(() => [...new Set((props.art?.wikis || []).map(letterOf))]);
const glyph = computed(() => ({ photo: 'camera', proofread: 'book' } as Record<string, string>)[props.art?.type || ''] || 'pen');
const glyphOf = (type?: string) => ({ photo: 'camera', proofread: 'book' } as Record<string, string>)[type || ''] || 'pen';
const done = computed(() => (props.progress == null ? null : Math.max(0, Math.min(1, props.progress))));

const STAR = 'M0 -10 Q1.8 -1.8 10 0 Q1.8 1.8 0 10 Q-1.8 1.8 -10 0 Q-1.8 -1.8 0 -10 Z';

const sheets = computed(() => {
  const ls = props.layers && props.layers.length ? props.layers.slice(0, 4) : [''];
  return ls.map((y, k) => ({ y, k, x: 590 - k * 94, yy: 104 - k * 5, a: -6 * k, s: 1 - 0.09 * k, t: [6, 10, 8, 6][k] })).reverse();
});
const SERIES_STARS = [[704, 26, 0.9], [470, 20, 0.6], [262, 36, 0.75], [150, 160, 0.55], [700, 182, 0.5], [360, 182, 0.45]];

const BZ = [[60, 150], [240, 78], [440, 202], [650, 118]];
const cb = (t: number) => {
  const f = Math.max(0, Math.min(1, t)); const u = 1 - f;
  const k = [u * u * u, 3 * u * u * f, 3 * u * f * f, f * f * f];
  return [k.reduce((s, w, i) => s + w * BZ[i][0], 0), k.reduce((s, w, i) => s + w * BZ[i][1], 0)];
};
const RIBBON = `M${BZ[0][0]} ${BZ[0][1]} C${BZ[1][0]} ${BZ[1][1]} ${BZ[2][0]} ${BZ[2][1]} ${BZ[3][0]} ${BZ[3][1]}`;
const marks = computed(() => {
  const list: Mark[] = props.marks && props.marks.length ? props.marks.slice(0, 16) : (() => { const n = Math.max(2, Math.min(props.dots || 6, 16)); return Array.from({ length: n }, (_, i) => ({ at: i / (n - 1) })); })();
  return list.map((m, i) => { const [x, y] = cb(m.at); return { x, y, i, shape: glyphOf(m.type), on: done.value != null && m.at <= done.value }; });
});
const nowP = computed(() => cb(done.value == null ? 0.5 : done.value));
const CONFETTI = [[676, 60, 'r', 20], [698, 78, 'g', -30], [688, 44, 'b', 45], [708, 104, 'r', 10], [664, 40, 'g', -15]] as const;

const CL = [[448, 58, 60, -8], [452, 146, 56, 7], [664, 44, 50, 9], [676, 156, 48, -8], [372, 100, 42, -5], [706, 100, 34, 5]];
const mainCh = computed(() => own.value[0] || 'W');
const cluster = computed(() => {
  const mine = own.value.length ? own.value.slice(0, 3) : ['W'];
  const rest = FILL.filter((x) => !mine.includes(x));
  let r = 0;
  return CL.map(([x, y, s, a], i) => { const isOwn = i < 2 && i + 1 < mine.length; return { x, y, s, a, i, own: isOwn, ch: isOwn ? mine[i + 1] : rest[r++] }; });
});
const RING_C = 2 * Math.PI * 70;
const RAYS = Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * Math.PI * 2; const r1 = 80; const r2 = i % 2 ? 86 : 92; return `M${(560 + Math.cos(a) * r1).toFixed(1)} ${(100 + Math.sin(a) * r1).toFixed(1)} L${(560 + Math.cos(a) * r2).toFixed(1)} ${(100 + Math.sin(a) * r2).toFixed(1)}`; }).join(' ');

const NET_AT = [[90, 120], [230, 70], [370, 140], [520, 80], [680, 150], [830, 70], [980, 130], [1130, 70], [1280, 140], [1430, 90], [1540, 150]];
const net = computed(() => {
  const ws = (props.art?.wikis || []).slice(0, NET_AT.length);
  const used = ws.map(letterOf);
  const fill = FILL.filter((x) => !used.includes(x));
  return NET_AT.map(([x, y], i) => ({ x, y, i, ch: i < ws.length ? used[i] : fill[(i - ws.length) % fill.length], c: ['r', 'g', 'b'][i % 3], big: i < ws.length, r: i < ws.length ? 32 : [24, 19, 27, 21][i % 4] }));
});
const netPath = NET_AT.slice(1).map((p, i) => `M${NET_AT[i][0]} ${NET_AT[i][1]} Q${(NET_AT[i][0] + p[0]) / 2} ${i % 2 ? 40 : 190} ${p[0]} ${p[1]}`).join(' ');
const netCross = [[0, 2], [1, 3], [3, 5], [4, 6], [5, 7], [7, 9], [8, 10]].map(([a, b]) => `M${NET_AT[a][0]} ${NET_AT[a][1]} Q${(NET_AT[a][0] + NET_AT[b][0]) / 2} 110 ${NET_AT[b][0]} ${NET_AT[b][1]}`).join(' ');
const SKY = [[160, 38, 0.7], [300, 196, 0.5], [450, 26, 0.6], [610, 202, 0.4], [760, 30, 0.8], [905, 196, 0.5], [1055, 26, 0.6], [1205, 200, 0.4], [1360, 30, 0.7], [1500, 204, 0.5], [40, 196, 0.5], [1575, 36, 0.6], [600, 112, 0.35], [1060, 104, 0.35]];

const DC = [360, 112];
const RING_AT = [[86, 'g'], [64, 'b'], [42, 'r']] as const;
const rings = computed(() => RING_AT.map(([r, c], i) => ({ r, c, i, f: Math.max(0.02, Math.min(1, (props.rings || [0.72, 0.45, 0.9])[i] ?? 0)) })));
const ring = (r: number, f: number) => { const c = 2 * Math.PI * r; return `${c * f} ${c}`; };
const TICKS = Array.from({ length: 36 }, (_, i) => { const a = (i / 36) * Math.PI * 2; const r2 = i % 3 ? 102 : 108; return `M${(DC[0] + Math.cos(a) * 98).toFixed(1)} ${(DC[1] + Math.sin(a) * 98).toFixed(1)} L${(DC[0] + Math.cos(a) * r2).toFixed(1)} ${(DC[1] + Math.sin(a) * r2).toFixed(1)}`; }).join(' ');
const bars = computed(() => {
  const v = props.bars && props.bars.length ? props.bars.slice(-12) : [3, 5, 4, 7, 6, 8, 6, 9, 7, 10, 8, 11];
  const max = Math.max(1, ...v);
  return v.map((n, i) => ({ x: i * 36, h: 10 + (n / max) * 110, c: ['g', 'b', 'r'][i % 3], top: n === max && max > 0 }));
});

const STATIONS = [[430, 96, 'r'], [800, 112, 'g'], [1170, 96, 'b']] as const;
const ROUTE = 'M250 176 C330 70 380 96 430 96 C560 96 660 152 800 112 C940 72 1040 96 1170 96 C1260 96 1320 64 1390 40';

const ORG_P = [[340, 100], [290, 57], [390, 57], [290, 143], [390, 143], [240, 100], [190, 57]];
const ORG_T = [[560, 74], [560, 12], [560, 136], [640, 74], [640, 12], [640, 136]];
const orgPeople = computed(() => ORG_P.slice(0, Math.max(1, Math.min(props.people || 0, ORG_P.length))).map(([x, y], i) => ({ x, y, own: i === 0 && !!props.people })));
const orgTiles = computed(() => {
  const n = props.dots || 0;
  return ORG_T.slice(0, Math.max(1, Math.min(n, ORG_T.length))).map(([x, y], i) => ({ x, y, own: n > 0, more: n > ORG_T.length && i === ORG_T.length - 1 ? '+' + text.value.digits(String(n - ORG_T.length + 1)) : '', link: x === 560 }));
});

const narrow = ref(false);
let mq: MediaQueryList | null = null;
const onMq = () => { narrow.value = !!mq && mq.matches; };
onMounted(() => { mq = window.matchMedia('(max-width: 767.98px)'); onMq(); mq.addEventListener('change', onMq); });
onBeforeUnmount(() => { if (mq) mq.removeEventListener('change', onMq); });
const VB: Record<string, string> = { home: '40 20 690 200', dashboard: '220 2 540 208', create: '330 20 1040 190' };
const box = computed(() => (narrow.value ? VB[props.kind] : '0 0 1600 220'));
const fit = computed(() => (narrow.value ? 'xMidYMid meet' : 'xMidYMid slice'));
</script>

<template>
<div :class="`z-cart z-sign is-${kind}${band ? ' is-band' : ''}${kind === 'create' ? ' is-foot' : ''}`" aria-hidden="true">
  <svg v-if="kind === 'series'" class="z-sign-svg z-sx" viewBox="0 0 720 200" preserveAspectRatio="xMaxYMid meet" font-family="Google Sans, sans-serif">
    <path class="z-sx-orbit z-sx-fade" d="M120 178 C260 214 520 176 712 34" />
    <path class="z-sx-orbit is-faint z-sx-fade" d="M190 196 C360 222 600 170 716 70" />
    <circle class="z-sx-dot z-sx-drift" cx="300" cy="196" r="3.5" />
    <circle class="z-sx-dot is-soft z-sx-drift" cx="640" cy="118" r="3" style="animation-delay:-3s" />
    <g v-for="s in sheets" :key="s.k" :transform="`translate(${s.x} ${s.yy}) rotate(${s.a}) scale(${s.s})`">
      <g class="z-sx-in" :style="`animation-delay:${(3 - s.k) * 0.12}s`"><g :class="s.k ? 'z-sx-bob' : ''" :style="`animation-delay:${-s.k * 1.7}s`">
        <rect class="z-sx-sheet-o" x="-67" y="-58" width="150" height="132" rx="18" />
        <rect class="z-sx-sheet" :style="`--t:${s.t}%`" x="-75" y="-66" width="150" height="132" rx="18" />
        <rect class="z-sx-inner" x="-65" y="-56" width="130" height="112" rx="12" />
        <template v-if="s.k === 0">
          <path class="z-sx-ribbon" d="M40 -67 V-28 L50 -36 L60 -28 V-67" />
          <text class="z-sx-year" x="0" y="12" text-anchor="middle">{{ s.y }}</text>
          <path class="z-sx-line" d="M-40 34 H40 M-26 48 H26" />
        </template>
        <template v-else>
          <text class="z-sx-year is-small" x="-60" y="-36">{{ s.y }}</text>
          <path class="z-sx-line is-faint" d="M-58 30 H20 M-58 44 H-6" />
        </template>
      </g></g>
    </g>
    <g v-for="(st, i) in SERIES_STARS" :key="'s' + i" :transform="`translate(${st[0]} ${st[1]}) scale(${st[2]})`"><path class="z-sx-star z-sx-twinkle" :d="STAR" :style="`animation-delay:${i * 0.6}s`" /></g>
  </svg>

  <svg v-else-if="kind === 'edition'" class="z-sign-svg z-sx" viewBox="0 0 720 200" preserveAspectRatio="xMaxYMid meet" font-family="Google Sans, sans-serif">
    <text v-if="mark" class="z-sx-mark z-sx-fade" x="712" y="100" text-anchor="end">{{ mark }}</text>
    <path class="z-sx-ribbon-o" :d="RIBBON" transform="translate(0 12)" />
    <path class="z-sx-track" :d="RIBBON" />
    <path v-if="done != null" class="z-sx-done z-sx-draw" pathLength="1" :stroke-dasharray="`${done} 1`" :d="RIBBON" />
    <g v-for="m in marks" :key="m.i" :transform="`translate(${m.x.toFixed(1)} ${m.y.toFixed(1)})`">
      <g class="z-sx-pop" :style="`animation-delay:${0.25 + m.i * 0.05}s`">
        <rect v-if="m.shape === 'camera'" :class="m.on ? 'z-sx-stop is-on' : 'z-sx-stop'" x="-6.5" y="-6.5" width="13" height="13" rx="3.5" />
        <path v-else-if="m.shape === 'book'" :class="m.on ? 'z-sx-stop is-on' : 'z-sx-stop'" d="M0 -8.5 L8.5 0 L0 8.5 L-8.5 0 Z" />
        <circle v-else :class="m.on ? 'z-sx-stop is-on' : 'z-sx-stop'" r="6.5" />
      </g>
    </g>
    <g class="z-sx-fade">
      <path class="z-sx-pole" d="M650 118 V64" />
      <path class="z-sx-flag z-sx-wave" d="M650 64 L690 76 L650 90 Z" />
      <g v-for="(c, i) in CONFETTI" :key="'c' + i" :class="`z-sx-${c[2]}`" :transform="`translate(${c[0]} ${c[1]}) rotate(${c[3]})`">
        <path v-if="i % 2" class="z-sx-star z-sx-twinkle" :d="STAR" transform="scale(.55)" :style="`animation-delay:${i * 0.5}s`" />
        <rect v-else class="z-sx-conf z-sx-twinkle" x="-4" y="-2" width="8" height="4" rx="1.5" :style="`animation-delay:${i * 0.5}s`" />
      </g>
    </g>
    <g v-if="done != null" :transform="`translate(${nowP[0].toFixed(1)} ${nowP[1].toFixed(1)})`">
      <circle class="z-sx-glow z-sx-pulse" r="18" />
      <circle class="z-sx-glow" r="10" />
      <g class="z-sx-drop">
        <path class="z-sx-pin" d="M0 -4 C-8 -15 -13 -21 -13 -29 A13 13 0 1 1 13 -29 C13 -21 8 -15 0 -4 Z" />
        <circle class="z-sx-pinhole" cy="-29" r="5" />
        <text class="z-sx-small is-strong" y="-50" text-anchor="middle">{{ nowLabel || tx('Today') }}</text>
      </g>
    </g>
    <template v-if="span">
      <text class="z-sx-small" x="60" y="184" text-anchor="start">{{ span[0] }}</text>
      <text class="z-sx-small" x="712" y="152" text-anchor="end">{{ span[1] }}</text>
    </template>
  </svg>

  <svg v-else-if="kind === 'event'" class="z-sign-svg z-sx" viewBox="0 0 720 200" preserveAspectRatio="xMaxYMid meet" font-family="Google Sans, sans-serif">
    <path class="z-sx-ray z-sx-fade" :d="RAYS" />
    <g v-for="c in cluster" :key="c.i" :transform="`translate(${c.x} ${c.y}) rotate(${c.a})`">
      <g class="z-sx-pop" :style="`animation-delay:${0.1 + c.i * 0.07}s`"><g class="z-sx-bob" :style="`animation-delay:${-c.i * 1.3}s`">
        <rect class="z-sx-tile-o" :x="-c.s / 2 + 5" :y="-c.s / 2 + 5" :width="c.s" :height="c.s" :rx="c.s / 4" />
        <rect :class="c.own ? 'z-sx-tile is-own' : 'z-sx-tile'" :x="-c.s / 2" :y="-c.s / 2" :width="c.s" :height="c.s" :rx="c.s / 4" />
        <text :class="c.own ? 'z-sx-letter is-own' : 'z-sx-letter'" :y="c.s * 0.17" text-anchor="middle" :style="`font-size:${Math.round(c.s * 0.48)}px`">{{ c.ch }}</text>
      </g></g>
    </g>
    <circle class="z-sx-track is-ring" cx="560" cy="100" r="70" />
    <circle v-if="done != null" class="z-sx-done is-ring z-sx-draw" cx="560" cy="100" r="70" :stroke-dasharray="`${RING_C * done} ${RING_C}`" transform="rotate(-90 560 100)" />
    <g transform="translate(560 100)"><g class="z-sx-pop">
      <rect class="z-sx-tile-o" x="-42" y="-42" width="96" height="96" rx="24" />
      <rect class="z-sx-tile is-main" x="-48" y="-48" width="96" height="96" rx="24" />
      <rect class="z-sx-inner" x="-40" y="-40" width="80" height="80" rx="18" />
      <text class="z-sx-letter is-main" y="17" text-anchor="middle">{{ mainCh }}</text>
    </g></g>
    <g transform="translate(610 150)"><g class="z-sx-pop" style="animation-delay:.5s">
      <circle class="z-sx-badge" r="21" />
      <g class="z-sx-glyph" transform="scale(.55)">
        <template v-if="glyph === 'camera'"><rect x="-26" y="-16" width="52" height="36" rx="8" /><circle cx="0" cy="2" r="10" /><path d="M-10 -16 L-6 -24 H6 L10 -16" /></template>
        <path v-else-if="glyph === 'book'" d="M0 -18 C-10 -24 -24 -24 -30 -20 V20 C-24 16 -10 16 0 22 C10 16 24 16 30 20 V-20 C24 -24 10 -24 0 -18 Z M0 -18 V22" />
        <path v-else d="M-20 22 L-16 6 L14 -24 L26 -12 L-4 18 Z M8 -18 L20 -6 M-16 6 L-4 18" />
      </g>
    </g></g>
    <g v-for="(st, i) in [[610, 24, 0.7], [400, 176, 0.5], [716, 186, 0.45], [340, 40, 0.45]]" :key="'s' + i" :transform="`translate(${st[0]} ${st[1]}) scale(${st[2]})`"><path class="z-sx-star z-sx-twinkle" :d="STAR" :style="`animation-delay:${i * 0.7}s`" /></g>
  </svg>

  <svg v-else-if="kind === 'home'" class="z-sign-svg z-sx" :viewBox="box" :preserveAspectRatio="fit" font-family="Google Sans, sans-serif">
    <path class="z-sx-net is-faint z-sx-fade" :d="netCross" />
    <path class="z-sx-net z-sx-fade z-sx-flow" :d="netPath" />
    <g v-for="(st, i) in SKY" :key="'s' + i" :transform="`translate(${st[0]} ${st[1]}) scale(${st[2]})`" :class="`z-sx-${['r', 'g', 'b'][i % 3]}`"><path class="z-sx-star z-sx-twinkle" :d="STAR" :style="`animation-delay:${i * 0.45}s`" /></g>
    <g v-for="n in net" :key="n.i" :class="`z-sx-${n.c}`" :transform="`translate(${n.x} ${n.y})`">
      <g class="z-sx-pop" :style="`animation-delay:${n.i * 0.09}s`"><g class="z-sx-float" :style="`animation-delay:${-n.i * 0.7}s`">
        <circle v-if="n.big" class="z-sx-halo z-sx-spin" :r="n.r + 9" />
        <circle class="z-sx-node-o" :r="n.r" cx="4" cy="4" />
        <circle :class="n.big ? 'z-sx-node is-own' : 'z-sx-node'" :r="n.r" />
        <text class="z-sx-nodet" :y="n.r * 0.34" text-anchor="middle" :style="`font-size:${Math.round(n.r * 0.9)}px`">{{ n.ch }}</text>
      </g></g>
    </g>
  </svg>

  <svg v-else-if="kind === 'dashboard'" class="z-sign-svg z-sx" :viewBox="box" :preserveAspectRatio="fit" font-family="Google Sans, sans-serif">
    <path class="z-sx-ray z-sx-fade" :d="TICKS" />
    <g v-for="g in rings" :key="g.i" :class="`z-sx-${g.c}`" :transform="`translate(${DC[0]} ${DC[1]}) rotate(-90)`">
      <circle class="z-sx-rtrack" :r="g.r" />
      <circle class="z-sx-rfill z-sx-draw" :r="g.r" :stroke-dasharray="ring(g.r, g.f)" :style="`animation-delay:${g.i * 0.15}s`" />
    </g>
    <g :transform="`translate(${DC[0]} ${DC[1]})`"><g class="z-sx-pop" style="animation-delay:.5s">
      <circle class="z-sx-badge" r="20" />
      <path class="z-sx-star is-solid z-sx-twinkle" :d="STAR" transform="scale(1.25)" />
    </g></g>
    <g v-for="(st, i) in [[220, 40, 0.6], [500, 30, 0.7], [480, 196, 0.5], [210, 190, 0.45], [780, 60, 0.55]]" :key="'s' + i" :class="`z-sx-${['b', 'r', 'g'][i % 3]}`" :transform="`translate(${st[0]} ${st[1]}) scale(${st[2]})`"><path class="z-sx-star z-sx-twinkle" :d="STAR" :style="`animation-delay:${i * 0.6}s`" /></g>
    <g :transform="narrow ? 'translate(510 196) scale(.55)' : 'translate(900 192)'">
      <path class="z-sx-ground" d="M-24 0 H452" />
      <g v-for="(b, i) in bars" :key="i" :class="`z-sx-${b.c}`">
        <rect class="z-sx-bar z-sx-grow" :x="b.x" :y="-b.h" width="26" :height="b.h" rx="7" :style="`animation-delay:${i * 0.06}s`" />
        <path v-if="b.top" class="z-sx-star is-solid z-sx-twinkle" :d="STAR" :transform="`translate(${b.x + 13} ${-b.h - 18}) scale(.8)`" />
      </g>
    </g>
  </svg>

  <svg v-else-if="kind === 'org'" class="z-sign-svg" viewBox="0 0 720 200" preserveAspectRatio="xMaxYMid meet" font-family="Google Sans, sans-serif">
    <path class="z-sg-net" :d="orgPeople.slice(1).map((q) => `M340 100 L${q.x} ${q.y}`).join(' ') || 'M340 100'" />
    <path class="z-sg-arrow" d="M366 100 H500" />
    <path class="z-sg-net" :d="orgTiles.filter((q) => q.link).map((q) => `M500 100 C530 100 530 ${q.y + 26} ${q.x} ${q.y + 26}`).join(' ')" />
    <path class="z-sg-dash" :d="orgTiles.filter((q) => !q.link).map((q) => `M612 ${q.y + 26} H${q.x}`).join(' ') || 'M612 100'" />
    <circle class="z-sg-now" cx="500" cy="100" r="6" />
    <g v-for="(q, i) in orgPeople" :key="'p' + i" :transform="`translate(${q.x} ${q.y})`"><g class="z-sg-in" :style="`animation-delay:${i * 0.08}s`">
      <circle :class="q.own ? 'z-sg-node is-own' : 'z-sg-node'" r="26" />
      <g class="z-sg-glyph"><circle cy="-6" r="7" /><path d="M-13 15 C-13 3 13 3 13 15" /></g>
    </g></g>
    <g v-for="(q, i) in orgTiles" :key="'t' + i" :transform="`translate(${q.x} ${q.y})`"><g class="z-sg-in" :style="`animation-delay:${0.3 + i * 0.08}s`">
      <rect :class="q.own ? 'z-sg-tile is-own' : 'z-sg-tile'" width="52" height="52" rx="12" />
      <text v-if="q.more" class="z-sg-small is-strong" x="26" y="31" text-anchor="middle">{{ q.more }}</text>
      <path v-else class="z-sg-glyph" transform="translate(26 27) scale(.8)" d="M-12 -8 H12 V12 H-12 Z M-12 -2 H12 M-6 -13 V-6 M6 -13 V-6" />
    </g></g>
  </svg>

  <svg v-else class="z-sign-svg z-sx" :viewBox="box" :preserveAspectRatio="fit" font-family="Google Sans, sans-serif">
    <path class="z-sx-route z-sx-fade z-sx-march" :d="ROUTE" />
    <g v-for="(st, i) in [[330, 40, 0.6], [620, 36, 0.7], [990, 190, 0.5], [1300, 186, 0.6], [1400, 70, 0.5], [560, 196, 0.45]]" :key="'s' + i" :class="`z-sx-${['r', 'g', 'b'][i % 3]}`" :transform="`translate(${st[0]} ${st[1]}) scale(${st[2]})`"><path class="z-sx-star z-sx-twinkle" :d="STAR" :style="`animation-delay:${i * 0.5}s`" /></g>
    <g v-for="(s, i) in STATIONS" :key="i" :class="`z-sx-${s[2]}`" :transform="`translate(${s[0]} ${s[1]})`">
      <g class="z-sx-in" :style="`animation-delay:${i * 0.15}s`">
        <circle class="z-sx-disc-o" r="66" />
        <circle class="z-sx-disc" r="56" />
        <g v-if="i === 0">
          <rect class="z-sx-sheet" style="--t:8%" x="-30" y="-26" width="52" height="42" rx="8" transform="rotate(-12)" />
          <rect class="z-sx-sheet" style="--t:5%" x="-26" y="-22" width="52" height="42" rx="8" transform="rotate(-5)" />
          <rect class="z-sx-sheet" style="--t:0%" x="-22" y="-16" width="52" height="42" rx="8" />
          <path class="z-sx-line" d="M-12 0 H20 M-12 10 H10" />
        </g>
        <g v-else-if="i === 1">
          <path class="z-sx-track is-thin" d="M-38 14 C-18 -22 12 30 38 -10" />
          <path class="z-sx-done is-thin" d="M-38 14 C-28 -4 -16 -4 -4 4" />
          <circle class="z-sx-stop is-on" cx="-38" cy="14" r="5" /><circle class="z-sx-stop" cx="0" cy="5" r="5" /><circle class="z-sx-stop" cx="38" cy="-10" r="5" />
          <path class="z-sx-pole" d="M38 -10 V-34" /><path class="z-sx-flag" d="M38 -34 L54 -29 L38 -23 Z" />
        </g>
        <g v-else>
          <circle class="z-sx-track is-thin" r="34" />
          <circle class="z-sx-done is-thin" r="34" stroke-dasharray="140 214" transform="rotate(-90)" />
          <rect class="z-sx-tile is-own" x="-20" y="-20" width="40" height="40" rx="10" />
          <path class="z-sx-star is-solid" :d="STAR" transform="scale(1.1)" />
        </g>
        <g v-if="steps.length === 3">
          <circle class="z-sx-num" cx="-44" cy="-44" r="15" /><text class="z-sx-numt" x="-44" y="-38.5" text-anchor="middle">{{ stepNums[i] }}</text>
          <text class="z-sx-small is-strong" y="94" text-anchor="middle">{{ steps[i] }}</text>
        </g>
      </g>
    </g>
  </svg>
</div>
</template>
