<script setup lang="ts">
import { sized } from '@/lib/thumb';
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';
import { text, shell } from '@/lib/shell';
import { useEventHead, type HeadModel } from '@/lib/eventHead';
import RoundNow from '@/components/RoundNow.vue';
import HeadTabs from '@/components/HeadTabs.vue';
import SignArt from '@/components/SignArt.vue';
import { defineAsyncComponent } from 'vue';
import EventControls from '@/components/EventControls.vue';
const ShareItems = defineAsyncComponent(() => import('@/components/ShareItems.vue'));
const EvHistory = defineAsyncComponent(() => import('@/components/event/EvHistory.vue'));

const props = defineProps<{ event: Record<string, any>; active: string }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
const { head, activeKey } = useEventHead(() => props.event, () => props.active);
const artDone = computed(() => { const d = head.value && head.value.dates; if (!d || !d.start || !d.end) return null; const a = new Date(d.start).getTime(); const b = new Date(d.end).getTime(); return b > a ? (Date.now() - a) / (b - a) : null; });

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const missing = (h: HeadModel): number => (h.checks || []).filter((c) => !c.ok).length;
const sharing = ref(false);
const logging = ref(false);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, tz as string);
const fdt = (d: unknown, tz?: string | null) => text.value.formatDateTime(d, tz as string);
const syncTip = (name: string) => t('This event is kept in step with {name}: submit and review there. Turn the sync off to do it here.', { name });
const syncAsk = (name: string) => t('This event is run on {name}. Open it there?', { name });
const srcTip = (key: string, on: boolean) => `${t(key === 'feather' ? 'Feather' : 'Fountain')} · ${t(on ? 'Linked' : 'Unlinked')}`;
const pillText = (p: NonNullable<HeadModel['pill']>) => (p.kind === 'starts' ? tn('Starts in {n} day', 'Starts in {n} days', p.n) : p.kind === 'left' ? tn('{n} day left', '{n} days left', p.n) : tn('Ended {n} day ago', 'Ended {n} days ago', p.n));

const now = ref(Date.now());
let tick = 0;
const clockText = (to: string) => {
  const left = Math.max(0, Math.floor((new Date(to).getTime() - now.value) / 1000));
  const d = Math.floor(left / 86400); const pad = (n: number) => String(n).padStart(2, '0');
  return (d ? tn('{n} day', '{n} days', d) + ' ' : '') + text.value.digits(`${pad(Math.floor((left % 86400) / 3600))}:${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`);
};
onMounted(() => { tick = window.setInterval(() => { if (head.value && head.value.clock) now.value = Date.now(); }, 1000); });
onBeforeUnmount(() => { clearInterval(tick); });
</script>

<template>
  <template v-if="head">
    <header :class="`z-evhead is-kind-event d-print-none${' has-cover'}`" :style="`--z-proj: ${head.proj.color}`">
      <div :class="`z-evhead-cover${head.banner ? '' : ' is-art has-art'}`" :style="head.banner ? `background-image: url('${head.banner}')` : undefined"><div class="container-xl z-kind-row"><nav class="z-crumbs" :aria-label="t('Breadcrumb')"><a href="/events">{{ t('Events') }}</a><span class="z-crumb-sep" aria-hidden="true">/</span><template v-if="head.path.series"><a :href="head.path.series.href">{{ head.path.series.title }}</a><span class="z-crumb-sep" aria-hidden="true">/</span></template><template v-if="head.path.edition"><a :href="head.path.edition.href">{{ text.digits(head.path.edition.text) }}</a><span class="z-crumb-sep" aria-hidden="true">/</span></template><template v-if="head.path.event"><a :href="head.path.event.href">{{ head.path.event.title }}</a><span class="z-crumb-sep" aria-hidden="true">/</span></template><span class="z-kind-here is-event" aria-current="page"><i class="ti ti-calendar-event" aria-hidden="true"></i>{{ t('Event') }}</span></nav></div><SignArt v-if="!head.banner" kind="event" :art="head.art" :progress="artDone" /></div>
      <div class="container-xl">
        <div class="z-evhead-main">
          <span v-if="head.logo" class="z-evhead-logo" :style="`background-image: url('${sized(head.logo, 240)}')`"></span>
          <span v-else class="z-evhead-logo is-proj" :title="`${head.proj.label} · ${t(head.typeName)}`" :style="`background-image: url('${head.proj.logo}')`"></span>
          <div class="z-evhead-text">
            <h1 class="z-evhead-title">{{ head.title }}<template v-if="head.scopeCode"> <span class="z-evhead-wiki">/{{ head.scopeCode }}</span></template></h1>
            <div class="z-evhead-meta">
              <span v-for="m in head.srcMarks" :key="m.key" :class="m.on ? `z-evsrc z-evsrc-${m.key}` : `z-evsrc z-evsrc-off z-evsrc-${m.key}`" :title="srcTip(m.key, m.on)" :aria-label="srcTip(m.key, m.on)"><span class="z-evsrc-i"><i v-if="m.key === 'feather'" class="ti ti-feather"></i><svg v-else class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z" /><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z" /><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6" /><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4" /></svg></span>{{ t(m.key === 'feather' ? 'Feather' : 'Fountain') }}</span>
              <span v-if="!head.pill" :class="`z-evhead-status is-${head.status.color}`" :title="t(head.status.label)"><i></i><span class="z-status-word">{{ t(head.status.label) }}</span></span>
              <span v-else :class="`z-time-pill z-shield is-${head.status.color}`" :title="`${fd(head.dates?.start, head.dates?.tz)} – ${fd(head.dates?.end, head.dates?.tz)}`"><i :class="`z-pill-dot is-${head.status.color}`"></i><span class="z-pill-status">{{ t(head.status.label) }}</span><span class="z-pill-sep">·</span><span class="z-pill-val">{{ pillText(head.pill) }}</span></span>
              <span v-if="head.private"><i class="ti ti-lock"></i>{{ t('Private') }}</span>
              <a v-if="head.roundNow" class="z-round-link" :href="head.roundNow.href"><RoundNow :round-now="head.roundNow" /></a>
            </div>
            <div class="z-evhead-facts">
              <template v-if="head.dates">
                <span v-if="head.dates.cal" class="dropdown"><button type="button" class="z-evhead-dates z-cal-btn" data-bs-toggle="dropdown" aria-expanded="false" :title="`${t('Add to my calendar')} · ${fdt(head.dates.start, head.dates.tz)} – ${fdt(head.dates.end, head.dates.tz)}`"><i class="ti ti-calendar-plus"></i>{{ fd(head.dates.start, head.dates.tz) }} – {{ fd(head.dates.end, head.dates.tz) }}</button>
                  <div class="dropdown-menu">
                    <a class="dropdown-item" :href="head.dates.cal.google" target="_blank" rel="noopener"><i class="ti ti-brand-google me-2"></i>Google</a>
                    <a class="dropdown-item" :href="head.dates.cal.outlook" target="_blank" rel="noopener"><i class="ti ti-brand-windows me-2"></i>Outlook</a>
                    <a class="dropdown-item" :href="head.dates.cal.ics"><i class="ti ti-download me-2"></i>{{ t('Calendar file') }} (.ics)</a>
                  </div></span>
                <span v-else class="z-evhead-dates" :title="fdt(head.dates.start, head.dates.tz)"><i class="ti ti-calendar"></i>{{ fd(head.dates.start, head.dates.tz) }}</span>
              </template>
              <span v-if="head.clock" class="z-evhead-clock" role="timer"><i class="ti ti-clock-hour-4"></i>{{ clockText(head.clock) }}</span>
              <span><i :class="`ti ti-${head.type.icon}`"></i>{{ t(head.type.label) }}</span>
              <span v-if="head.orgs.length" class="z-evhead-orgs"><i class="ti ti-users-group"></i><template v-for="(e, i) in head.orgs" :key="e.href">{{ i ? ' · ' : '' }}<a :href="e.href">{{ e.name }}</a></template></span>
              <span v-if="head.wikis && 'one' in head.wikis"><i class="ti ti-world"></i>{{ head.wikis.one }}</span>
              <span v-else-if="head.wikis"><i class="ti ti-world"></i>{{ tn('{n} wiki', '{n} wikis', head.wikis.count) }}</span>
            </div>
          </div>
          <div class="z-evhead-actions">
            <div v-if="head.picker" class="dropdown">
              <button class="btn btn-ghost-secondary dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-world me-1"></i>{{ head.picker.code ? '/' + head.picker.code : t('All wikis') }}</button>
              <div class="dropdown-menu dropdown-menu-end">
                <a :class="`dropdown-item${head.picker.code ? '' : ' active'}`" :href="head.picker.allHref">{{ t('All wikis') }}</a>
                <div class="dropdown-divider"></div>
                <a v-for="w in head.picker.items" :key="w.code" :class="`dropdown-item d-flex${w.active ? ' active' : ''}`" :href="w.href">/{{ w.code }}<span class="text-secondary ms-auto ps-3 small">{{ w.name !== null ? w.name : t(w.note || '') }}</span></a>
              </div>
            </div>
            <a v-if="head.myPage" class="btn" :href="head.myPage" :title="t('My entries')"><i class="ti ti-user me-1"></i>{{ t('My page') }}</a>
            <a v-if="head.myDetails" class="btn" :href="head.myDetails" :title="t('Change the details you gave when joining')"><i class="ti ti-id me-1"></i>{{ t('My details') }}</a>
            <template v-if="head.join">
              <a v-if="head.join.kind === 'login'" :href="head.join.href" class="btn btn-primary"><i class="ti ti-login me-1"></i>{{ t('Log in to join') }}</a>
              <a v-else-if="head.join.kind === 'page'" class="btn btn-primary" :href="head.join.href"><i class="ti ti-user-plus me-1"></i>{{ t('Join this event') }}</a>
              <div v-else-if="head.join.kind === 'wikis'" class="dropdown">
                <button class="btn btn-primary dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-user-plus me-1"></i>{{ t('Join this event') }}</button>
                <div class="dropdown-menu dropdown-menu-end">
                  <div class="dropdown-header">{{ t('Your wiki') }}</div>
                  <form v-for="w in head.join.wikis" :key="w.wiki" method="post" :action="head.join.action"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="wiki" :value="w.wiki">
                    <button class="dropdown-item" type="submit">{{ w.name }}</button>
                  </form>
                </div>
              </div>
              <form v-else-if="head.join.kind === 'form'" method="post" :action="head.join.action"><input type="hidden" name="_csrf" :value="shell.csrfToken">
                <button class="btn btn-primary" type="submit"><i class="ti ti-user-plus me-1"></i>{{ t('Join this event') }}</button>
              </form>
            </template>
            <template v-if="head.review">
              <a v-if="head.review.sync && head.sync" :href="head.review.href" class="btn z-ev-rev" target="_blank" rel="noopener" :title="syncTip(head.sync.name)" :data-confirm="syncAsk(head.sync.name)"><i class="ti ti-grid-scan me-1"></i>{{ t('Review') }}</a>
              <a v-else :href="head.review.href" class="btn z-ev-rev"><i class="ti ti-grid-scan me-1"></i>{{ t('Review') }}</a>
            </template>
            <template v-if="head.submit">
              <a v-if="head.submit.kind === 'sync' && head.sync" :href="head.submit.href" class="btn btn-primary" target="_blank" rel="noopener" :title="syncTip(head.sync.name)" :data-confirm="syncAsk(head.sync.name)"><i class="ti ti-upload me-1"></i>{{ t('Submit entries') }}</a>
              <a v-else-if="head.submit.kind === 'import'" :href="head.submit.href" class="btn btn-primary"><i class="ti ti-file-import me-1"></i>{{ t('Import entries') }}</a>
              <a v-else-if="head.submit.kind === 'feather'" :href="head.submit.href" class="btn btn-primary" target="_blank" rel="noopener"><i class="ti ti-feather me-1"></i>{{ t('Submit on Feather') }} </a>
              <a v-else-if="head.submit.kind === 'fountain'" :href="head.submit.href" class="btn btn-primary" target="_blank" rel="noopener"><i class="ti ti-droplet me-1"></i>{{ t('Submit on Fountain') }} </a>
              <a v-else :href="head.submit.href" class="btn btn-primary"><i class="ti ti-upload me-1"></i>{{ t('Submit entries') }}</a>
            </template>
            <a v-if="head.upload" :href="head.upload.href" class="btn z-btn-soft" target="_blank" rel="noopener" :title="head.upload.auto ? t('Photos uploaded here come into the event by themselves.') : t('Upload on Commons')"><i class="ti ti-cloud-upload me-1"></i>{{ t('Upload on Commons') }}</a>
            <button v-if="head.manage" class="btn z-evhead-manage" type="button" :title="t('Manage')" :aria-label="t('Manage')" data-bs-toggle="modal" data-bs-target="#event-controls"><i class="ti ti-adjustments"></i><span class="z-evhead-lbl">{{ t('Manage') }}</span><span v-if="missing(head)" class="z-checks-count" :title="t('Still to set')">{{ text.digits(missing(head)) }}</span></button>
            <div class="dropdown">
              <button class="btn btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots"></i></button>
              <div class="dropdown-menu dropdown-menu-end">
                <button class="dropdown-item" type="button" @click="sharing = true"><i class="ti ti-share me-2"></i>{{ t('Share') }}</button>
                <button v-if="head.log" class="dropdown-item" type="button" @click="logging = true"><i class="ti ti-history me-2"></i>{{ t('Log') }}</button>
                <div v-if="head.more.length" class="dropdown-divider"></div>
                <template v-for="(m, i) in head.more" :key="i">
                  <div v-if="!m" class="dropdown-divider"></div>
                  <div v-else-if="m.assign" class="z-dd-assign">
                    <a class="dropdown-item" :href="m.href"><i :class="`ti ti-${m.icon} me-2`"></i>{{ t(m.label) }}</a>
                    <form method="post" :action="m.assign.action" class="z-seg z-assign-mode is-sm" role="group" :aria-label="t('Who reviews which entry')">
                      <input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="back" :value="m.assign.back">
                      <button type="submit" name="mode" value="open" :class="m.assign.mode === 'open' ? 'is-on' : ''" :title="t('Any reviewer of the wiki')" :data-confirm="m.assign.mode !== 'open' ? t('Turn assignment off? Entries not yet reviewed go back to every reviewer.') : undefined">{{ t('Off') }}</button>
                      <button type="submit" name="mode" value="equal" :class="['equal', 'fixed'].includes(m.assign.mode) ? 'is-on' : ''" :title="t('Shared out equally, automatically')">{{ t('Automatic') }}</button>
                      <button type="submit" name="mode" value="assigned" :class="m.assign.mode === 'assigned' ? 'is-on' : ''" :title="t('Only assigned reviewers')">{{ t('Manual') }}</button>
                    </form>
                  </div>
                  <a v-else class="dropdown-item" :href="m.href"><i :class="`ti ti-${m.icon} me-2`"></i>{{ t(m.label) }}</a>
                </template>
              </div>
            </div>
          </div>
        </div>
        <HeadTabs :tabs="head.tabs" :active="activeKey" :label="t('Event')" />
      </div>
    </header>
    <ShareItems v-if="sharing" :open="sharing" :title="head.title" :path="event.base || '/'" :event-id="event.contest.id" :scope="event.wikiScope && event.wikiScope.code" @close="sharing = false" />
    <EvHistory v-if="logging" :event-id="event.contest.id" :scope="event.wikiScope ? event.wikiScope.code : ''" @close="logging = false" />
    <EventControls v-if="head.controls" :controls="head.controls" :checks="head.checks" />
  </template>
</template>
