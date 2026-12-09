<!-- An event's list: what it asks people to cover. A map of the items
     that have a place (covered ones marked), then the table: each item, where it is on the wiki, and its entries
     or a way to make one. The organizers set the list below it (sent in place). The map is lib/ui.ts's [data-map]. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { setTitle } from '@/lib/title';
import { submitter } from '@/pages/admin/kit';
import { evApi, evText, useEvData } from '@/components/event/evKit';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const { t, fmt, fd } = evText(props.event);
const router = useRouter();
const { data: d, missing, load } = useEvData<any>(props.event, 'list');
const contest = computed(() => props.event.contest as any);
const base = computed(() => props.event.base as string);
watch(() => contest.value.title, (title) => setTitle(`List — ${title}`), { immediate: true });
// No list yet and not the organizers': back to the event's page.
watch(() => d.value && d.value.redirect, (to) => { if (to) void router.replace(to); });

const thumb = (f: string) => (f ? 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(f.replace(/ /g, '_')) + '?width=250' : '');
const page = (title: string) => `https://${d.value.host}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
const itemUrl = (it: any) => (it.id ? 'https://www.wikidata.org/wiki/' + it.id : it.article && d.value.host ? page(it.article) : '');
const uploadUrl = (it: any) => 'https://commons.wikimedia.org/wiki/Special:UploadWizard?' + [d.value.uploadCampaign ? 'campaign=' + encodeURIComponent(d.value.uploadCampaign) : '', 'categories=' + encodeURIComponent([it.cat, d.value.eventCat].filter(Boolean).join('|')), it.id ? 'id=' + encodeURIComponent(it.id) : ''].filter(Boolean).join('&');
const view = computed(() => {
  const items: any[] = (d.value && d.value.items) || [];
  const covered = items.filter((it) => it.entries.length).length;
  const pts = items.filter((it) => it.lat != null && it.lon != null).map((it) => ({ a: it.lat, o: it.lon, t: it.name, th: thumb(it.image), v: '', u: itemUrl(it), s: it.entries.length ? 'approved' : 'todo' }));
  return { items, covered, pct: items.length ? Math.round((covered * 100) / items.length) : 0, pts };
});
const doneHref = (it: any) => (it.entries.length === 1 ? `${base.value}/submissions/${it.entries[0].id}` : `${base.value}/submissions?q=${encodeURIComponent(d.value.photos ? it.cat : it.article)}`);

const saveAt = computed(() => evApi(props.event, 'list').replace(/^\/api/, ''));
const onSubmit = submitter(async () => { await load(); });
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else-if="d && !d.redirect" class="page-body" @submit="onSubmit"><div class="container-xl" data-live>
    <template v-if="view.items.length">
      <div class="z-wl-head">
        <span class="z-wl-n"><b>{{ fmt(view.covered) }}</b> / {{ fmt(view.items.length) }}</span>
        <span class="text-secondary">{{ t(d.photos ? 'have photos' : 'covered') }}</span>
        <div class="z-wl-bar" :title="`${fmt(view.pct)}%`"><i :style="`width: ${view.pct}%`"></i></div>
      </div>
      <div v-if="view.pts.length" class="card mb-3"><div class="z-map-wrap">
        <div :key="JSON.stringify(view.pts)" class="z-map" data-map :data-points="JSON.stringify(view.pts)" :data-open="t('Open')" data-view-label=""></div>
        <div class="z-map-foot small text-secondary"><span><i class="ti ti-map-pin me-1"></i>{{ t('{n} on the map', { n: fmt(view.pts.length) }) }}</span><span>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></span></div>
      </div></div>
      <div class="card mb-3">
        <div class="table-responsive">
          <table class="table card-table table-vcenter z-wl-table">
            <thead><tr><th></th><th>{{ t('Name') }}</th><th>{{ d.photos ? t('Commons category') : t('Article') }}</th><th class="text-end">{{ t('Entries') }}</th></tr></thead>
            <tbody>
              <tr v-for="(it, i) in view.items" :key="it.id || it.name + i" :class="it.entries.length ? 'is-done' : ''">
                <td class="z-wl-pic"><img v-if="it.image" :src="thumb(it.image).replace('width=250', 'width=80')" alt="" loading="lazy" referrerpolicy="no-referrer"><i v-else :class="`ti ti-${d.photos ? 'photo' : 'file-text'}`"></i></td>
                <td><a v-if="itemUrl(it)" :href="itemUrl(it)" target="_blank" rel="noopener">{{ it.name }}</a><template v-else>{{ it.name }}</template><template v-if="it.id">{{ ' ' }}<small class="text-secondary">{{ it.id }}</small></template></td>
                <td class="text-truncate" style="max-width: 18rem">
                  <a v-if="d.photos && it.cat" :href="`https://commons.wikimedia.org/wiki/Category:${encodeURIComponent(it.cat.replace(/ /g, '_'))}`" target="_blank" rel="noopener">{{ it.cat }}</a>
                  <a v-else-if="!d.photos && it.article" :href="page(it.article)" target="_blank" rel="noopener">{{ it.article }}</a>
                  <span v-else class="text-secondary">—</span>
                </td>
                <td class="text-end text-nowrap">
                  <a v-if="it.entries.length" class="z-wl-done" :href="doneHref(it)"><i class="ti ti-circle-check"></i>{{ fmt(it.entries.length) }}</a>
                  <a v-else-if="d.photos" class="btn btn-sm z-btn-soft" :href="uploadUrl(it)" target="_blank" rel="noopener" :title="t('Upload on Commons')" :aria-label="t('Upload on Commons')"><i class="ti ti-cloud-upload"></i></a>
                  <a v-else-if="it.article && d.canSubmit" class="btn btn-sm z-btn-soft" :href="`${base}/submit?entry=${encodeURIComponent(it.article)}`" :title="t('Submit entries')" :aria-label="t('Submit entries')"><i class="ti ti-upload"></i></a>
                  <span v-else class="text-secondary">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
    <div v-else class="empty py-4"><div class="empty-icon"><i class="ti ti-list-check"></i></div><p class="empty-title">{{ t('No list yet') }}</p><p class="empty-subtitle text-secondary">{{ t('A list of monuments, places or articles for people to cover, with a map.') }}</p></div>

    <details v-if="d.canEdit && d.edit" class="card mb-3 z-wl-edit" :open="!view.items.length">
      <summary class="card-header"><h3 class="card-title"><i class="ti ti-pencil me-2"></i>{{ t('Edit the list') }}</h3><span v-if="d.edit.at" class="text-secondary small ms-auto">{{ fd(d.edit.at) }}</span></summary>
      <form method="post" :action="saveAt" class="card-body">
        <textarea class="form-control font-monospace" name="text" rows="8" placeholder="SELECT ?item WHERE { ?item wdt:P1435 wd:Q17101470 }" :value="d.edit.text"></textarea>
        <div class="form-hint">{{ t('A Wikidata query (its first item column is used), or one Wikidata item or article title per line. Items bring their name, place, article, Commons category and picture.') }}</div>
        <div v-if="d.edit.error" class="text-danger small mt-1">{{ t(d.edit.error) }}</div>
        <button class="btn btn-primary mt-2" type="submit"><i class="ti ti-refresh me-1"></i>{{ t('Save and fetch') }}</button>
      </form>
    </details>
  </div></div>
</template>
