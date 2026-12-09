<!-- A ranking round's board in the review window: the reviewer drags the round's photos into order (or uses
     their arrows), best first, then saves (POST /api/events/:id/review/rank). The large view and the picture
     sizes are the review window's own (lib/reviewDom.ts: [data-view-open], [data-thumb-size]). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, watch } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import RoundNow from '@/components/RoundNow.vue';

interface Photo { id: number; title: string; th: string; big: string; mp: number | null }
const props = defineProps<{ board: { round: number; saved: boolean; entries: Photo[] }; blind?: boolean; roundNow?: any; saveUrl: string }>();
const emit = defineEmits<{ (e: 'done', reply: any): void }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmt = (n: unknown) => text.value.formatNumber(n);

const order = ref<Photo[]>([]);
watch(() => props.board, (b) => { order.value = [...(b ? b.entries : [])]; }, { immediate: true });
const titleOf = (p: Photo) => (props.blind || !p.title ? t('Photo #{n}', { n: p.id }) : p.title);
const thumb = (() => { try { return localStorage.getItem('zury.thumb') || 'm'; } catch { return 'm'; } })();

// Moving: by the arrows, or by dragging one photo over another (before it, or after it past its middle).
function move(i: number, by: number) {
  const j = i + by;
  if (j < 0 || j >= order.value.length) return;
  const list = [...order.value];
  [list[i], list[j]] = [list[j], list[i]];
  order.value = list;
}
const dragged = ref<number | null>(null);
function onDragStart(e: DragEvent, id: number) {
  dragged.value = id;
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(id)); }
}
function onDragOver(e: DragEvent, id: number) {
  if (dragged.value == null) return;
  e.preventDefault();
  if (id === dragged.value) return;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = (e.clientY - r.top) / r.height;
  const after = y > 0.5 || (y > 0.2 && (e.clientX - r.left) / r.width > 0.5);
  const list = order.value.filter((p) => p.id !== dragged.value);
  const at = list.findIndex((p) => p.id === id);
  list.splice(after ? at + 1 : at, 0, order.value.find((p) => p.id === dragged.value)!);
  if (list.some((p, i) => p.id !== order.value[i].id)) order.value = list;
}

const busy = ref(false);
const saved = computed(() => props.board.saved);
async function save() {
  if (busy.value || !order.value.length) return;
  busy.value = true;
  try {
    emit('done', await api(props.saveUrl, { method: 'POST', body: { order: order.value.map((p) => p.id) } }));
  } catch (e) {
    emit('done', { ok: false, danger: { text: e instanceof ApiError ? e.message : 'Something went wrong.' } });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
<div class="card z-rank" data-view-set>
  <div class="card-header flex-wrap gap-2">
    <h3 class="card-title"><i class="ti ti-list-numbers me-2"></i>{{ t('Put the photos in order') }}</h3>
    <RoundNow v-if="roundNow" :round-now="roundNow" rn-class="is-compact" />
    <span class="text-secondary small">{{ t('Best first. Drag a photo, or use its arrows.') }}</span>
    <span class="btn-group z-thumb-size" role="group" :aria-label="t('Picture size')">
      <button type="button" :class="['btn btn-sm btn-icon', thumb === 's' && 'active']" data-thumb-size="s" :title="t('Small pictures')" :aria-label="t('Small pictures')"><i class="ti ti-layout-grid"></i></button>
      <button type="button" :class="['btn btn-sm btn-icon', thumb !== 's' && thumb !== 'l' && 'active']" data-thumb-size="m" :title="t('Medium pictures')" :aria-label="t('Medium pictures')"><i class="ti ti-grid-dots"></i></button>
      <button type="button" :class="['btn btn-sm btn-icon', thumb === 'l' && 'active']" data-thumb-size="l" :title="t('Large pictures')" :aria-label="t('Large pictures')"><i class="ti ti-square"></i></button>
    </span>
    <div class="ms-auto d-flex gap-2 align-items-center">
      <span v-if="saved" class="badge bg-green-lt" :title="t('Saved')"><i class="ti ti-check"></i></span>
      <button class="btn btn-primary" type="button" :disabled="!order.length || busy" :title="t('Save my order')" @click="save"><i class="ti ti-device-floppy me-1"></i>{{ t('Save my order') }}</button>
    </div>
  </div>
  <div class="card-body">
    <div v-if="!order.length" class="text-secondary text-center py-4">{{ t('No photos to rank in this round.') }}</div>
    <ol v-else class="z-rank-grid">
      <li v-for="(p, i) in order" :key="p.id" :class="['z-rank-item', dragged === p.id && 'is-drag']" draggable="true" :data-view="p.big" :data-view-title="titleOf(p)"
        @dragstart="onDragStart($event, p.id)" @dragover="onDragOver($event, p.id)" @dragend="dragged = null" @drop.prevent>
        <span class="z-rank z-rank-no">{{ fmt(i + 1) }}</span>
        <img v-if="p.th" :src="p.th" :alt="titleOf(p)" loading="lazy" referrerpolicy="no-referrer" draggable="false">
        <span v-else class="z-rank-noimg"><i class="ti ti-photo"></i></span>
        <span class="z-rank-tools">
          <button type="button" :title="t('Up')" :aria-label="t('Up')" :disabled="i === 0" @click="move(i, -1)"><i class="ti ti-arrow-left"></i></button>
          <button v-if="p.big" type="button" data-view-open :title="t('View large')" :aria-label="t('View large')"><i class="ti ti-arrows-maximize"></i></button>
          <button type="button" :title="t('Down')" :aria-label="t('Down')" :disabled="i === order.length - 1" @click="move(i, 1)"><i class="ti ti-arrow-right"></i></button>
        </span>
        <span class="z-rank-t" :title="titleOf(p)">{{ titleOf(p) }}<template v-if="p.mp"> · {{ fmt(p.mp) }} MP</template></span>
      </li>
    </ol>
  </div>
</div>
</template>
