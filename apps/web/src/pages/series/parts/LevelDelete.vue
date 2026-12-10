<!-- Deleting a series or an edition: what is still inside, ways to move
     it out, and for Zury administrators everything at once (the address typed to confirm). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { shell } from '@/lib/shell';
import { t, tn, fmt } from '../srcKit';

const props = defineProps<{ inside: any; seriesSlug: string; editionSlug: string | null; canDelete: boolean }>();
const csrf = computed(() => shell.csrfToken || '');
const evs = computed(() => [...props.inside.directEvents.map((c: any) => [c, 'series']), ...props.inside.editionEvents.map((c: any) => [c, 'edition'])] as [any, string][]);
const slug = computed(() => props.editionSlug || props.seriesSlug);
const nEv = computed(() => props.inside.directEvents.length + props.inside.editionEvents.length + props.inside.editions.reduce((n: number, e: any) => n + e._count.events, 0));
const delAction = computed(() => `/series/${props.seriesSlug}${props.editionSlug ? `/${props.editionSlug}` : ''}/delete`);
const pattern = computed(() => slug.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
</script>

<template>
<div class="card mt-3">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-trash me-2"></i>{{ editionSlug ? t('Delete edition') : t('Delete series') }}</h3></div>
  <div class="card-body">
    <template v-if="inside.blocked">
      <div class="alert alert-warning mb-3">{{ editionSlug ? t('It can be deleted once it has no event. Move the event out first:') : t('Move or delete these first:') }}</div>
      <div class="list-group mb-2">
        <div v-for="e in inside.editions" :key="e.id" class="list-group-item d-flex align-items-center gap-2">
          <i class="ti ti-calendar"></i><span class="fw-medium">{{ e.identifier || e.slug }}</span><span class="text-secondary small">{{ e.title }} · {{ tn('{n} event', '{n} events', e._count.events) }}</span>
          <a class="btn btn-sm ms-auto" :href="`/series/${seriesSlug}/${e.slug}/settings`">{{ t('Manage edition') }}</a>
        </div>
        <div v-for="[c, where] in evs" :key="c.id" class="list-group-item d-flex flex-wrap align-items-center gap-2">
          <i class="ti ti-calendar-event"></i><a class="fw-medium" :href="c.path">{{ c.title }}</a><span class="text-secondary small">{{ c.path }}</span>
          <span class="ms-auto d-flex gap-1">
            <form v-if="where === 'edition'" method="post" :action="`/series/${seriesSlug}/detach`" :data-confirm="t('Move it directly under the series? Entries, people and settings stay.')"><input type="hidden" name="_csrf" :value="csrf"><input type="hidden" name="eventId" :value="c.id"><input type="hidden" name="to" value="series"><input type="hidden" name="back" value="edition"><input type="hidden" name="edition" :value="editionSlug || ''"><button class="btn btn-sm" type="submit">{{ t('Directly under the series') }}</button></form>
            <form method="post" :action="`/series/${seriesSlug}/detach`" :data-confirm="t('Make it a standalone event? Its entries, people and settings stay.')"><input type="hidden" name="_csrf" :value="csrf"><input type="hidden" name="eventId" :value="c.id"><input type="hidden" name="to" value="standalone"><template v-if="editionSlug"><input type="hidden" name="back" value="edition"><input type="hidden" name="edition" :value="editionSlug"></template><button class="btn btn-sm" type="submit">{{ t('Make standalone') }}</button></form>
            <a class="btn btn-sm btn-ghost-secondary" :href="`${c.path}/config`">{{ t('Move or delete') }}</a>
          </span>
        </div>
      </div>
      <form v-if="canDelete" method="post" :action="delAction" class="d-flex flex-wrap align-items-center gap-2 mt-3 pt-3 border-top" :data-confirm="editionSlug ? t('Delete this edition and its {n} events?', { n: nEv }) : t('Delete this series, its editions and its {n} events?', { n: nEv })"><input type="hidden" name="_csrf" :value="csrf">
        <input type="hidden" name="all" value="1">
        <input class="form-control form-control-sm z-fit" name="confirmation" required autocomplete="off" :pattern="pattern" :placeholder="slug" :aria-label="t('Type {slug} to confirm', { slug })" :title="t('Type {slug} to confirm', { slug })">
        <button class="btn btn-danger btn-sm" type="submit"><i class="ti ti-trash me-1"></i>{{ t('Delete all') }} <span class="badge bg-white text-danger ms-1">{{ fmt(nEv) }}</span></button>
      </form>
    </template>
    <template v-else-if="canDelete">
      <p class="text-secondary small">{{ t('Nothing is inside. It can be restored from Administration.') }}</p>
      <form method="post" :action="delAction" :data-confirm="editionSlug ? t('Delete this edition?') : t('Delete this series?')"><input type="hidden" name="_csrf" :value="csrf"><button class="btn btn-ghost-danger" type="submit"><i class="ti ti-trash me-1"></i>{{ editionSlug ? t('Delete edition') : t('Delete series') }}</button></form>
    </template>
    <p v-else class="text-secondary small mb-0">{{ t('Nothing is inside. Zury administrators can delete it.') }}</p>
  </div>
</div>
</template>
