<!-- How an event is tied to Feather or Fountain, as one joined pill: the site's mark, linked (in its colours) or unlinked (grey), and for an event only
     tracked there, "Tracked" after it. Nothing for events made in Zury, unless zury is set (lists).
     c: the event with its wikis' Feather and Fountain fields and _umb (its edition follows a Feather bundle). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { text } from '@/lib/shell';

const props = defineProps<{ c: Record<string, any>; zury?: boolean }>();
const t = (s: string) => text.value.t(s);
const NIB = '<svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg>';

const sync = computed(() => {
  const ws: any[] = props.c.wikis || [];
  for (const site of ['feather', 'fountain']) {
    const w = ws.find((x) => x[site + 'Code']);
    if (!w) continue;
    const kind = w[site + 'TrackOnly'] ? 'track' : site === 'feather' && props.c._umb ? 'umbrella' : site;
    return { kind, site, on: !!(w[site + 'Auto'] || w[site + 'TrackOnly']) };
  }
  return { kind: 'zury', site: '', on: false };
});
// The site's own mark (evSrcMark with only that site): its name, linked or not.
const mark = computed(() => {
  const s = sync.value;
  const had = (props.c.wikis || []).filter((w: any) => w[s.site + 'Code']);
  const on = had.some((w: any) => w[s.site + 'Auto'] || w[s.site + 'TrackOnly']);
  const name = s.kind === 'umbrella' ? t('Feather bundle') : t(s.site === 'feather' ? 'Feather' : 'Fountain');
  return { on, name, tip: name + ' · ' + t(on ? 'Linked' : 'Unlinked'), icon: s.site === 'feather' ? '<i class="ti ti-feather"></i>' : NIB };
});
</script>

<template><template v-if="sync.kind === 'zury'"><span v-if="zury" class="z-srcb is-zury"><span class="z-srcb-k"><i class="ti ti-sparkles"></i>{{ t('Made in Zury') }}</span></span></template><span v-else-if="sync.kind !== 'track'" :class="['z-evsrc', !mark.on && 'z-evsrc-off', `z-evsrc-${sync.site}`]" :title="mark.tip" :aria-label="mark.tip"><span class="z-evsrc-i" v-html="mark.icon"></span>{{ mark.name }}</span><span v-else class="z-srcb" :title="t('Tracked only')"><span :class="['z-evsrc', !mark.on && 'z-evsrc-off', `z-evsrc-${sync.site}`]" :title="mark.tip" :aria-label="mark.tip"><span class="z-evsrc-i" v-html="mark.icon"></span>{{ mark.name }}</span><span class="z-srcb-k is-track"><i class="ti ti-radar"></i>{{ t('Tracked') }}</span></span></template>
