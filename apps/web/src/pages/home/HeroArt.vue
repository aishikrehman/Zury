<!-- Home hero picture: what Zury does, drawn in one SVG. -->
<script setup lang="ts">
import { text } from '@/lib/shell';
</script>

<template>
<svg class="z-art z-hero-art" viewBox="0 0 560 430" role="img" :aria-label="text.t('Run Wikimedia contests from one place.')" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <filter id="zh-sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#142952" flood-opacity=".12"/></filter>
    <pattern id="zh-dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" class="zh-dot"/></pattern>
  </defs>
    <rect x="40" y="20" width="490" height="380" rx="28" fill="url(#zh-dots)"/>
    <g filter="url(#zh-sh)">
    <rect class="zh-card" x="120" y="62" width="300" height="250" rx="18"/>
  </g>
  <circle cx="152" cy="96" r="15" fill="#3366cc"/>
  <text x="152" y="101.5" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="16" font-weight="700" fill="#fff">W</text>
  <rect class="zh-ink" x="178" y="86" width="140" height="10" rx="5"/>
  <rect class="zh-line" x="178" y="102" width="88" height="7" rx="3.5"/>
  <rect x="340" y="86" width="56" height="20" rx="10" fill="#339966" opacity=".14"/>
  <rect x="350" y="93" width="36" height="6" rx="3" fill="#339966"/>
  <line class="zh-rule" x1="140" y1="128" x2="400" y2="128"/>
  <rect class="zh-line" x="140" y="144" width="150" height="8" rx="4"/>
  <rect class="zh-line" x="140" y="162" width="160" height="8" rx="4"/>
  <rect class="zh-line" x="140" y="180" width="140" height="8" rx="4"/>
  <rect class="zh-line" x="140" y="198" width="155" height="8" rx="4"/>
  <rect class="zh-line" x="140" y="224" width="260" height="8" rx="4"/>
  <rect class="zh-line" x="140" y="242" width="235" height="8" rx="4"/>
  <rect class="zh-line" x="140" y="260" width="250" height="8" rx="4"/>
    <rect x="314" y="142" width="86" height="66" rx="10" fill="#3366cc" opacity=".1"/>
  <path d="M322 200 l20 -24 l14 15 l10 -10 l26 19 z" fill="#3366cc" opacity=".45"/>
  <circle cx="382" cy="158" r="7" fill="#3366cc" opacity=".85"/>
    <g class="zh-pop">
    <rect x="150" y="292" width="112" height="40" rx="20" fill="#339966"/>
    <path d="M191 312 l7 7 l14 -15" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="216" y="308" width="30" height="8" rx="4" fill="#fff" opacity=".85"/>
  </g>
  <rect x="278" y="292" width="112" height="40" rx="20" fill="#990000"/>
  <path d="M312 304 l14 14 M326 304 l-14 14" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
  <rect x="340" y="308" width="30" height="8" rx="4" fill="#fff" opacity=".85"/>
    <path class="zh-cursor" d="M236 322 l0 30 l8 -8 l6 13 l6 -3 l-6 -12 l11 0 z" fill="#202122" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
    <g class="zh-float">
    <g filter="url(#zh-sh)"><rect class="zh-card" x="418" y="34" width="104" height="112" rx="16"/></g>
    <path d="M450 62 h40 v16 a20 20 0 0 1 -40 0 z" fill="#3366cc"/>
    <path d="M450 66 h-9 a10 10 0 0 0 10 14 M490 66 h9 a10 10 0 0 1 -10 14" fill="none" stroke="#3366cc" stroke-width="4" stroke-linecap="round"/>
    <rect x="465" y="97" width="10" height="12" fill="#3366cc"/>
    <rect x="455" y="108" width="30" height="8" rx="3" fill="#3366cc"/>
    <path d="M470 68 l2.6 5.3 5.8 .8 -4.2 4.1 1 5.8 -5.2 -2.7 -5.2 2.7 1 -5.8 -4.2 -4.1 5.8 -.8 z" fill="#fff" opacity=".9"/>
    <rect class="zh-line" x="446" y="124" width="48" height="7" rx="3.5"/>
  </g>
    <g class="zh-float is-late">
    <g filter="url(#zh-sh)"><rect class="zh-card" x="26" y="150" width="118" height="104" rx="16"/></g>
    <rect class="zh-line" x="42" y="166" width="54" height="7" rx="3.5"/>
    <rect x="44" y="208" width="14" height="30" rx="4" fill="#3366cc" opacity=".45"/>
    <rect x="64" y="194" width="14" height="44" rx="4" fill="#3366cc"/>
    <rect x="84" y="214" width="14" height="24" rx="4" fill="#339966" opacity=".55"/>
    <rect x="104" y="186" width="14" height="52" rx="4" fill="#339966"/>
    <path d="M46 196 L71 182 L91 200 L111 172" fill="none" stroke="#990000" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/>
  </g>
    <g class="zh-float is-later">
    <g filter="url(#zh-sh)"><rect class="zh-card" x="404" y="250" width="132" height="70" rx="16"/></g>
    <circle cx="432" cy="276" r="13" fill="#3366cc"/><circle cx="432" cy="272" r="5" fill="#fff" opacity=".9"/><path d="M423 284 a9 7 0 0 1 18 0" fill="#fff" opacity=".9"/>
    <circle cx="452" cy="276" r="13" fill="#339966" class="zh-ring"/><circle cx="452" cy="272" r="5" fill="#fff" opacity=".9"/><path d="M443 284 a9 7 0 0 1 18 0" fill="#fff" opacity=".9"/>
    <circle cx="472" cy="276" r="13" fill="#990000" class="zh-ring"/><circle cx="472" cy="272" r="5" fill="#fff" opacity=".9"/><path d="M463 284 a9 7 0 0 1 18 0" fill="#fff" opacity=".9"/>
    <g fill="#3366cc">
      <path d="M496 268 l2 4 4.4 .6 -3.2 3.1 .8 4.4 -4 -2.1 -4 2.1 .8 -4.4 -3.2 -3.1 4.4 -.6 z"/>
      <path d="M514 268 l2 4 4.4 .6 -3.2 3.1 .8 4.4 -4 -2.1 -4 2.1 .8 -4.4 -3.2 -3.1 4.4 -.6 z"/>
    </g>
    <rect class="zh-line" x="420" y="300" width="96" height="7" rx="3.5"/>
  </g>
    <circle cx="96" cy="74" r="6" fill="#3366cc" opacity=".55"/>
  <rect x="74" y="300" width="12" height="12" rx="3" fill="#339966" opacity=".5" transform="rotate(18 80 306)"/>
  <circle cx="392" cy="372" r="5" fill="#990000" opacity=".45"/>
  <path d="M520 190 l4 8 l8 4 l-8 4 l-4 8 l-4 -8 l-8 -4 l8 -4 z" fill="#3366cc" opacity=".75"/>
  <circle cx="104" cy="352" r="4" fill="#3366cc" opacity=".7"/>
</svg>
</template>
