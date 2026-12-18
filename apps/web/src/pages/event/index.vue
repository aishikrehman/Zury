<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { loginHref } from '@/lib/login';
import { computed, ref, watch } from 'vue';
import { api, ApiError } from '@/lib/api';
import { shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import EvAvatar from '@/components/event/EvAvatar.vue';
import EvStats from '@/components/event/EvStats.vue';
import EvPeopleTable from '@/components/event/EvPeopleTable.vue';
import EvInviteCard from '@/components/event/EvInviteCard.vue';
import { SUBMISSION_STATUSES } from '@/lib/entries';
import { evText, evApi, useEvData } from '@/components/event/evKit';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const { t, tn, fmt, fd, fdt } = evText(props.event);
const { data: d, missing, load } = useEvData<any>(props.event, 'front');
const contest = computed(() => props.event.contest as any);
const base = computed(() => props.event.base as string);
const me = computed(() => shell.user || null);
watch(() => contest.value.title, (title) => setTitle(`${title} — Zury`), { immediate: true });
const juryPct = computed(() => { const p = d.value && d.value.jury && d.value.jury.progress; const n = p ? p.waiting + p.decided : 0; return n ? Math.round((p.decided / n) * 100) : 0; });
const juryAssigned = computed(() => !!(d.value && d.value.jury && d.value.jury.activity.some((j: any) => j.assigned)));

const tl = computed(() => {
  const now = Date.now();
  const stops: { day: string; at: string; labels: string[] }[] = [];
  [...((d.value && d.value.timeline) || [])].sort((x: any, y: any) => +new Date(x.at) - +new Date(y.at)).forEach((x: any) => {
    const day = fd(x.at);
    const last = stops[stops.length - 1];
    if (last && last.day === day) last.labels.push(x.label);
    else stops.push({ day, at: x.at, labels: [x.label] });
  });
  const current = stops.filter((x) => new Date(x.at).getTime() <= now).length - 1;
  const start = contest.value.startDate ? new Date(contest.value.startDate).getTime() : null;
  const finish = contest.value.endDate ? new Date(contest.value.endDate).getTime() : null;
  const done = start && finish ? Math.min(100, Math.max(0, Math.round(((now - start) / (finish - start)) * 100))) : null;
  const next = stops.find((x) => new Date(x.at).getTime() > now) || null;
  const daysTo = next ? Math.ceil((new Date(next.at).getTime() - now) / 86400000) : 0;
  return { stops, current, done, next, daysTo };
});
const days = computed(() => { const l: any[] = (d.value && d.value.perDay) || []; if (!l.length) return null; const top = Math.max(...l.map((x) => x.n)); return { top, list: l.map((x) => ({ ...x, h: top ? Math.max(4, Math.round((x.n / top) * 100)) : 0 })) }; });
const mostEntries = computed(() => Math.max(1, ...((d.value && d.value.wikiParts) || []).map((w: any) => w.entries)));
const joinSteps = computed(() => {
  const x = d.value;
  if (!x || !x.join) return [];
  return [
    { icon: 'brand-wikipedia', title: t('Log in with your Wikimedia account'), note: '', done: !!me.value, link: '' },
    ...(x.signUp && x.signUp.url ? [{ icon: 'list-check', title: x.signUp.campaign ? t('Register for the event on Wikimedia') : x.signUp.onwiki ? t('Sign up on the event page on the wiki') : t('Add your name to the event page on the wiki'), note: '', done: false, link: x.signUp.url }] : []),
    ...(x.join.registrationRequired ? [{ icon: 'user-plus', title: t('Join the event here'), note: x.join.isParticipant ? t('You have joined.') : '', done: !!x.join.isParticipant, link: '' }] : []),
  ];
});

const announceText = ref('');
const posting = ref(false);
async function announce() {
  const text = announceText.value.trim();
  if (!text || posting.value) return;
  posting.value = true;
  try {
    const r = await api(evApi(props.event, 'announce'), { method: 'POST', body: { text } });
    if (r && r.ok) { announceText.value = ''; if (r.success) say('success', t(r.success.text, r.success.params)); await load(); }
  } catch (e) {
    say('error', e instanceof ApiError ? t(e.message) : t('Not saved.'));
  } finally { posting.value = false; }
}
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else-if="d && d.view === 'about'" class="page-body"><div class="container-xl z-sec-gap">
  <EvInviteCard :event="event" />
  <div class="row row-cards">
    <div class="col-lg-8">
        <div v-if="d.announce" class="z-announce mb-3">
            <div v-for="(a, i) in d.announce.items" :key="i" class="z-announce-item"><i class="ti ti-speakerphone"></i><div><div>{{ a.text }}</div><small class="text-secondary">{{ fdt(a.at) }}</small></div></div>
            <form v-if="d.announce.canPost" class="z-announce-form" @submit.prevent="announce">
              <input v-model="announceText" class="form-control" name="text" maxlength="500" required :placeholder="t('Post an announcement (participants get a notification)')">
              <button class="btn btn-primary" type="submit" :disabled="posting"><i class="ti ti-send me-1"></i>{{ t('Post') }}</button>
            </form>
        </div>
        <div v-if="d.myProgress" class="card mb-3 z-myprog"><div class="card-body d-flex flex-wrap align-items-center gap-4">
          <span class="z-create-ico"><i class="ti ti-user-star"></i></span>
          <div><b>{{ fmt(d.myProgress.entries) }}</b><span>{{ t('your entries') }}</span></div>
          <div><b class="text-green">{{ fmt(d.myProgress.accepted) }}</b><span>{{ t('accepted') }}</span></div>
          <div v-if="d.myProgress.words"><b>{{ fmt(d.myProgress.words) }}</b><span>{{ t('words accepted') }}</span></div>
          <div v-if="d.myProgress.rank"><b>#{{ fmt(d.myProgress.rank) }}</b><span>{{ t('your place') }}</span></div>
          <a v-if="d.myProgress.certificate" class="btn ms-auto" :href="`${base}/certificate`"><i class="ti ti-certificate me-1"></i>{{ t('Your certificate') }}</a><span v-else-if="d.myProgress.certNeed > 0 && d.myProgress.accepted < d.myProgress.certNeed" class="ms-auto small text-secondary" :title="t('Accepted entries for a certificate')"><i class="ti ti-certificate me-1"></i>{{ fmt(d.myProgress.accepted) }} / {{ fmt(d.myProgress.certNeed) }}</span>
        </div></div>
      <div class="card mb-3"><div class="card-body">
        <h3 class="card-title mb-2"><i class="ti ti-info-circle me-2 text-primary"></i>{{ t('About this event') }}</h3>
        <div v-if="d.description" class="z-about-text">{{ d.description }}</div>
        <p v-else-if="d.can.editEvent" class="text-secondary mb-0"><a :href="`${base}/config#basics`">{{ t('Add a description') }}</a></p>
        <p v-else class="text-secondary mb-0">{{ t('No description yet.') }}</p>
          <dl v-if="d.facts.length" class="z-facts">
              <div v-for="(f, i) in d.facts" :key="i"><dt><i :class="`ti ti-${f.icon}`"></i>{{ f.label }}</dt><dd><template v-if="Array.isArray(f.value)"><template v-for="(o, j) in f.value" :key="j">{{ j ? ' · ' : '' }}<a :href="o.href">{{ o.name }}</a></template></template><a v-else-if="f.href" :href="f.href" target="_blank" rel="noopener">{{ f.value }} <i class="ti ti-external-link"></i></a><template v-else>{{ f.value }}</template></dd></div>
          </dl>
      </div></div>

        <div v-if="tl.stops.length" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-timeline me-2"></i>{{ t('Timeline') }}</h3></div>
          <div class="card-body">
            <div v-if="tl.next" class="small text-secondary mb-2"><i class="ti ti-hourglass me-1"></i>{{ t('Next') }}: <b>{{ tl.next.labels.map((l) => t(l)).join(', ') }}</b> · {{ tl.daysTo <= 0 ? t('Today') : tn('in {n} day', 'in {n} days', tl.daysTo) }}</div>
            <ol class="z-tl">
                <li v-for="(x, i) in tl.stops" :key="i" :class="i < tl.current ? 'is-done' : i === tl.current ? 'is-now' : ''">
                  <span class="z-tl-dot"></span>
                  <span class="z-tl-day">{{ x.day }}</span>
                  <span class="z-tl-what">{{ x.labels.map((l) => t(l)).join(' · ') }}</span>
                </li>
            </ol>
            <div v-if="tl.done != null" class="z-tl-bar" :title="`${fmt(tl.done)}%`"><i :style="`width: ${tl.done}%`"></i></div>
            <div v-if="days" class="z-days mt-3">
              <div class="small text-secondary mb-1">{{ t('Entries each day') }} · {{ t('busiest {n}', { n: fmt(days.top) }) }}</div>
              <div class="z-days-bars" role="img" :aria-label="t('Entries each day')"><span v-for="x in days.list" :key="x.day" :style="`height: ${x.h}%`" :title="`${fd(x.day)}: ${fmt(x.n)}`" :class="{ 'is-zero': !x.n }"></span></div>
            </div>
          </div>
        </div>

        <div v-if="d.prizeGroups.length || d.topics" class="row g-3 mb-3">
          <div v-if="d.prizeGroups.length" class="col-md-6">
  <div class="card h-100"><div class="card-body">
    <h3 class="card-title mb-3"><i class="ti ti-gift me-2 text-primary"></i>{{ t('Prizes') }}</h3>
    <template v-for="(g, gi) in d.prizeGroups" :key="gi">
      <div v-if="d.prizeGroups.length > 1" :class="`z-prize-group${gi ? ' mt-3' : ''}`"><i :class="`ti ti-${g.icon}`"></i>{{ g.label }}</div>
      <ul class="z-prizes"><li v-for="(p, i) in g.prizes" :key="i" :class="`is-${Number(i) + 1}`"><span class="z-medal">{{ p.place || fmt(Number(i) + 1) }}</span><span>{{ p.prize }}</span></li></ul>
    </template>
  </div></div>
</div>
          <div v-if="d.topics" class="col-md-6"><div class="card h-100"><div class="card-body">
            <h3 class="card-title mb-3"><i class="ti ti-bulb me-2 text-primary"></i>{{ t('Suggested topics') }}</h3>
            <div v-if="d.topics.list.length" class="d-flex flex-wrap gap-1 mb-2"><span v-for="(x, i) in d.topics.list" :key="i" class="badge bg-blue-lt">{{ x }}</span></div>
            <a v-if="d.topics.page" class="small" :href="d.topics.page" target="_blank" rel="noopener">{{ t('The full list') }} <i class="ti ti-external-link"></i></a>
          </div></div></div>
        </div>

        <div v-if="d.eligibility" :class="`alert alert-${d.eligibility.eligible ? 'success' : 'warning'} d-flex gap-2 mb-3`">
          <i :class="`ti ti-${d.eligibility.eligible ? 'circle-check' : 'alert-triangle'} mt-1`"></i>
          <div><b>{{ d.eligibility.eligible ? t('You can take part in this event.') : t('You cannot take part yet') }}</b>
            <ul v-if="!d.eligibility.eligible" class="mb-0 mt-1"><li v-for="(r, i) in d.eligibility.reasons" :key="i">{{ t(r) }}</li></ul></div>
        </div>

      <div class="card mb-3">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-route me-2"></i>{{ t('How to take part') }}</h3></div>
        <div class="card-body">
          <ol class="z-join">
              <li v-for="(st, i) in joinSteps" :key="i" :class="st.done ? 'is-done' : ''">
                <span class="z-join-ico"><i :class="`ti ti-${st.done ? 'check' : st.icon}`"></i><span class="z-join-n">{{ fmt(i + 1) }}</span></span>
                <span class="z-join-text">
                  <b>{{ st.title }}</b>
                  <small>{{ st.note }}<template v-if="st.link"> <a :href="st.link" target="_blank" rel="noopener">{{ t('Open') }} <i class="ti ti-external-link"></i></a></template></small>
                </span>
              </li>
          </ol>
          <a v-if="!me" class="btn btn-primary mt-3" :href="loginHref($route.fullPath)"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Log in with Wikipedia') }}</a>
        </div>
      </div>

    <div v-if="d.wikiParts.length" class="card mb-3">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-world me-2"></i>{{ t('Wikis') }}</h3><div class="card-actions text-secondary small">{{ t('{n} taking part', { n: d.wikiParts.filter((w: any) => w.status !== 'pending').length }) }}</div></div>
      <div class="card-body">
        <div class="row row-cards g-3">
            <div v-for="w in d.wikiParts" :key="w.code" class="col-sm-6 col-lg-4">
              <a class="z-wiki-card" :href="w.href" :style="`--z-proj: ${w.color}`">
                <div class="d-flex align-items-start gap-2">
                  <span class="avatar avatar-sm z-proj-icon"><i :class="`ti ti-${w.icon}`"></i></span>
                  <div class="min-w-0 flex-fill">
                    <div class="z-wiki-name text-truncate">{{ w.name }}</div>
                    <div class="z-wiki-code">/{{ w.code }}<template v-if="w.overridden"> · {{ t('{n} own settings', { n: w.overridden }) }}</template></div>
                  </div>
                  <span :class="`badge bg-${w.badge}-lt`">{{ w.label }}</span>
                </div>
                <div class="z-wiki-bar" :title="t('{n} entries', { n: w.entries })"><span :style="`width: ${Math.round((w.entries / mostEntries) * 100)}%`"></span></div>
                <div class="z-wiki-stats">
                  <span><strong>{{ fmt(w.entries) }}</strong> {{ t('Entries') }}</span>
                  <span><strong>{{ fmt(w.organizers) }}</strong> {{ t('Organizers') }}</span>
                  <span><strong>{{ fmt(w.jury) }}</strong> {{ t('Reviewers') }}</span>
                </div>
              </a>
            </div>
        </div>
      </div>
    </div>

        <div v-if="d.faq.length" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-help-circle me-2"></i>{{ t('Questions and answers') }}</h3></div>
          <div class="list-group list-group-flush">
            <details v-for="(f, i) in d.faq" :key="i" class="list-group-item z-faq"><summary>{{ f.q }}</summary><div class="text-secondary mt-2" style="white-space: pre-line">{{ f.a }}</div></details>
          </div>
        </div>
        <div v-if="d.team.organizers.length || d.team.reviewers.length || d.team.groups.length || d.team.settings" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-users-group me-2"></i>{{ t('Team') }}</h3><div v-if="d.team.settings" class="card-actions"><a class="btn btn-sm btn-icon" :href="d.team.settings" :title="t('People')" :aria-label="t('People')"><i class="ti ti-settings"></i></a></div></div>
          <div class="card-body z-team">
            <div v-if="d.team.groups.length" class="z-team-groups"><a v-for="e in d.team.groups" :key="e.href" class="z-person" :href="e.href"><span class="avatar avatar-xs rounded-circle bg-green-lt"><i class="ti ti-users-group"></i></span><span>{{ e.name }}</span></a></div>
            <template v-for="[label, icon, kind, list] in ([['Organizers', 'crown', 'org', d.team.organizers], ['Reviewers', 'gavel', 'jury', d.team.reviewers]] as [string, string, string, any[]][])" :key="label">
              <section v-if="list.length" :class="`z-team-sec is-${kind}`">
                <h4 class="z-team-h"><i :class="`ti ti-${icon}`"></i>{{ t(label) }}<span class="z-team-n">{{ fmt(list.length) }}</span></h4>
                <div class="z-team-grid">
                  <a v-for="u in list" :key="u.id" class="z-tm" :href="`/users/${encodeURIComponent(u.username).replace(/%20/g, '_')}`">
                    <EvAvatar :u="u" size="lg" />
                    <span class="z-tm-body"><span class="z-tm-name">{{ u.username }}</span></span>
                  </a>
                </div>
              </section>
            </template>
          </div>
        </div>
    </div>
    <div class="col-lg-4">
<div class="card mb-3 z-rules">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-list-check me-2"></i>{{ t('Rules') }}</h3></div>
  <div class="card-body">
    <div class="z-rule-who"><i :class="`ti ti-${d.rules.who[0]}`"></i><span>{{ t('Who can take part') }}:</span><b>{{ d.rules.who[1] }}</b></div>
      <div v-for="g in d.rules.groups" :key="g.title" class="z-rule-group">
        <div class="z-rule-head"><i :class="`ti ti-${g.icon}`"></i>{{ t(g.title) }}</div>
        <ul>
          <li v-for="(it, i) in g.items" :key="i"><i :class="`ti ti-${it[0]}`"></i><span>{{ it[1] }}</span></li>
        </ul>
      </div>
  </div>
</div>
        <div v-if="d.contact" class="card mb-3 z-contact">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-address-book me-2"></i>{{ t('Contact') }}</h3></div>
          <div class="card-body">
            <ul v-if="d.contact.rows.length || d.contact.addPage" class="z-contact-list"><li v-for="(r, i) in d.contact.rows" :key="i"><i :class="`ti ti-${r.icon}`"></i><a v-if="r.ext" :href="r.href" target="_blank" rel="noopener">{{ r.label }}</a><a v-else :href="r.href">{{ r.label }}</a></li>
              <li v-if="d.contact.addPage" class="z-contact-add"><i class="ti ti-plus"></i><a :href="d.contact.addPage">{{ t('Add the event page on the wiki') }}</a></li></ul>
            <template v-if="d.contact.orgs.length">
              <div class="subheader mt-3 mb-2">{{ t('Organizers') }}</div>
              <ul class="z-contact-people">
                <li v-for="u in d.contact.orgs" :key="u.id"><EvAvatar :u="u" size="xs" /><a class="text-truncate" :href="`/users/${encodeURIComponent(u.username).replace(/%20/g, '_')}`">{{ u.username }}</a>
                  <span class="z-p-links ms-auto"><a :href="u.talk" target="_blank" rel="noopener" :title="t('Talk page on the wiki')" :aria-label="t('Talk page on the wiki')"><i class="ti ti-message-circle"></i></a><form v-if="u.chat" method="get" :action="u.chat" class="d-inline" target="_blank"><button type="submit" :title="t('Chat')" :aria-label="t('Chat')"><i class="ti ti-messages"></i></button></form></span></li>
              </ul>
            </template>
          </div>
        </div>
        <div v-if="d.bringWiki" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-world-plus me-2"></i>{{ t('Bring your wiki') }}</h3></div>
          <div class="card-body">
            <form method="post" :action="d.bringWiki.action" class="row g-2">
              <input type="hidden" name="_csrf" :value="shell.csrfToken">
              <div class="col-12"><select class="form-select" name="wiki" data-picker="wiki" :placeholder="t('Search wikis…')" required></select></div>
              <div class="col-12"><button class="btn btn-outline-primary w-100" type="submit">{{ t('Ask to join as organizer') }}</button></div>
            </form>
          </div>
        </div>
    </div>
  </div>
</div>
</div>

  <div v-else-if="d && d.view === 'show'" class="page-body"><div class="container-xl z-sec-gap">
    <EvInviteCard :event="event" />

    <div v-if="d.signUp && d.signUp.url" class="alert alert-info d-flex align-items-center gap-2"><i class="ti ti-list-check"></i><div class="flex-fill">{{ d.signUp.campaign ? t('Register for the event on Wikimedia, then join here.') : d.signUp.onwiki ? t('Sign up on the event page on the wiki, then join here.') : t('Add your name to the participants list on the wiki.') }}</div><a class="btn btn-sm btn-primary" :href="d.signUp.url" target="_blank" rel="noopener"><i class="ti ti-user-plus me-1"></i>{{ t('Open the wiki page') }}</a></div>

    <div v-if="contest.description" class="card mb-3 z-about"><div class="card-body"><p class="mb-0 z-lead" style="white-space: pre-line">{{ contest.description }}</p></div></div>
    <div v-if="d.wikiParts.length" class="card mb-3">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-world me-2"></i>{{ t('Wikis') }}</h3><div class="card-actions text-secondary small">{{ t('{n} taking part', { n: d.wikiParts.filter((w: any) => w.status !== 'pending').length }) }}</div></div>
      <div class="card-body">
        <div class="row row-cards g-3">
            <div v-for="w in d.wikiParts" :key="w.code" class="col-sm-6 col-lg-4">
              <a class="z-wiki-card" :href="w.href" :style="`--z-proj: ${w.color}`">
                <div class="d-flex align-items-start gap-2">
                  <span class="avatar avatar-sm z-proj-icon"><i :class="`ti ti-${w.icon}`"></i></span>
                  <div class="min-w-0 flex-fill">
                    <div class="z-wiki-name text-truncate">{{ w.name }}</div>
                    <div class="z-wiki-code">/{{ w.code }}<template v-if="w.overridden"> · {{ t('{n} own settings', { n: w.overridden }) }}</template></div>
                  </div>
                  <span :class="`badge bg-${w.badge}-lt`">{{ w.label }}</span>
                </div>
                <div class="z-wiki-bar" :title="t('{n} entries', { n: w.entries })"><span :style="`width: ${Math.round((w.entries / mostEntries) * 100)}%`"></span></div>
                <div class="z-wiki-stats">
                  <span><strong>{{ fmt(w.entries) }}</strong> {{ t('Entries') }}</span>
                  <span><strong>{{ fmt(w.organizers) }}</strong> {{ t('Organizers') }}</span>
                  <span><strong>{{ fmt(w.jury) }}</strong> {{ t('Reviewers') }}</span>
                </div>
              </a>
            </div>
        </div>
      </div>
    </div>

    <div class="row row-cards">
      <div :class="d.hasSide ? 'col-lg-8' : 'col-12'">
        <EvStats v-if="d.stats" :event="event" :stats="d.stats" part="tiles" :wide="!d.hasSide" />
        <div v-if="d.jury" id="jury-progress" class="card mb-3">
          <div class="card-header">
            <h3 class="card-title"><i class="ti ti-grid-scan me-2"></i>{{ t("Reviewers' progress") }}</h3>
            <div class="card-actions d-flex gap-2 small">
              <span class="badge bg-yellow-lt">{{ t('Waiting') }} {{ fmt(d.jury.progress.waiting) }}</span>
              <span class="badge bg-green-lt">{{ t('Accepted') }} {{ fmt(d.jury.progress.approved) }}</span>
              <span class="badge bg-red-lt">{{ t('Not accepted') }} {{ fmt(d.jury.progress.rejected) }}</span>
            </div>
          </div>
          <div class="card-body pb-2">
            <div class="d-flex justify-content-between small text-secondary mb-1"><span>{{ t('{a} of {b}', { a: fmt(d.jury.progress.decided), b: fmt(d.jury.progress.waiting + d.jury.progress.decided) }) }}</span><span>{{ fmt(juryPct) }}%</span></div>
            <div class="progress progress-sm"><div class="progress-bar bg-green" :style="`width: ${juryPct}%`"></div></div>
          </div>
          <div v-if="d.jury.activity.length" class="table-responsive">
            <table class="table table-vcenter card-table table-sm">
              <thead><tr><th>{{ t('Reviewer') }}</th><th class="text-end">{{ t('Reviews') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Not accepted') }}</th><template v-if="juryAssigned"><th class="text-end">{{ t('Assigned') }}</th><th class="text-end">{{ t('Remaining') }}</th></template><th class="text-end">{{ t('Agreement') }}</th><th>{{ t('Last active') }}</th></tr></thead>
              <tbody>
                <tr v-for="j in d.jury.activity" :key="j.id">
                  <td :class="['fw-medium', { 'text-primary': me && j.id === me.id }]">{{ j.username }}</td>
                  <td class="text-end">{{ fmt(j.reviews) }}</td>
                  <td class="text-end text-green">{{ fmt(j.accepted) }}</td>
                  <td class="text-end text-red">{{ fmt(j.rejected) }}</td>
                  <template v-if="juryAssigned"><td class="text-end">{{ j.assigned ? fmt(j.assigned) : '—' }}</td><td :class="['text-end', { 'text-orange': j.remaining }]">{{ j.assigned ? fmt(j.remaining) : '—' }}</td></template>
                  <td class="text-end">{{ j.agreement === null ? '—' : fmt(j.agreement) + '%' }}</td>
                  <td class="text-secondary small text-nowrap">{{ j.lastAt ? fd(j.lastAt) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-if="d.myEntries" class="card mb-3 z-my-needs">
          <div class="card-header">
            <div><h3 class="card-title"><i class="ti ti-message-exclamation me-2"></i>{{ t('My entries') }}</h3><div class="text-secondary small">{{ t('Not accepted, with feedback or appealed') }}</div></div>
            <div class="card-actions"><a class="small" :href="`${base}/submissions?view=list&participant=me`"><i class="ti ti-user me-1"></i>{{ t('My entries') }}</a></div>
          </div>
          <div v-if="d.myReasons" class="z-my-rsn"><span class="text-secondary small">{{ t('Most common reasons') }}</span><span v-for="r in d.myReasons" :key="r.reason" class="z-my-rsn-chip">{{ r.reason }}<b>{{ fmt(r.n) }}</b></span></div>
          <div class="list-group list-group-flush">
            <div v-for="e in d.myEntries" :key="e.id" class="list-group-item">
              <div class="d-flex align-items-center gap-2">
                <a class="fw-medium text-truncate" :href="e.url" target="_blank" rel="noopener">{{ e.title }}</a>
                <span v-if="e.words" class="text-secondary small text-nowrap">{{ t('{n} words', { n: fmt(e.words) }) }}</span>
                <span :class="`badge bg-${(SUBMISSION_STATUSES[e.status] || { color: 'secondary' }).color}-lt ms-auto`">{{ t((SUBMISSION_STATUSES[e.status] || { label: e.status }).label) }}</span>
              </div>
              <div v-for="(cm, ci) in e.comments" :key="ci" class="z-review-note small mt-1"><i class="ti ti-message-2 me-1 text-secondary"></i>{{ cm }}</div>
            </div>
          </div>
        </div>
        <div v-if="d.teamPeople" id="people" class="mb-3"><EvPeopleTable :event="event" only="staff" /></div>
      </div>
      <div v-if="d.hasSide" class="col-lg-4">
        <div v-if="d.rules" class="card mb-3">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-list-check me-2"></i>{{ t('Rules') }}</h3></div>

          <div class="list-group list-group-flush">
            <template v-for="(r, i) in d.rules.rows" :key="i">
              <div v-if="r.value !== undefined" class="list-group-item py-2 d-flex justify-content-between"><span>{{ r.text }}</span><span class="text-secondary">{{ r.value }}</span></div>
              <div v-else class="list-group-item py-2">{{ r.text }}</div>
            </template>
          </div>
            <div v-if="d.rules.contact" class="list-group-item py-2 d-flex flex-wrap gap-3 small">
                <span v-for="(x, i) in d.rules.contact" :key="i"><i :class="`ti ti-${x.icon} me-1 text-secondary`"></i><a v-if="x.href" :href="x.href" rel="noopener" :target="x.ext ? '_blank' : undefined">{{ x.text }}</a><template v-else>{{ x.text }}</template></span>
            </div>
            <div v-if="d.rules.enabled.length" class="card-footer"><span v-for="label in d.rules.enabled" :key="label" class="badge bg-green-lt me-1 mb-1"><i class="ti ti-check me-1"></i>{{ label }}</span></div>

        </div>
        <div v-if="d.bringWiki" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-world-plus me-2"></i>{{ t('Bring your wiki') }}</h3></div>
          <div class="card-body">
            <form method="post" :action="d.bringWiki.action" class="row g-2">
              <input type="hidden" name="_csrf" :value="shell.csrfToken">
              <div class="col-12"><select class="form-select" name="wiki" data-picker="wiki" :placeholder="t('Search wikis…')" required></select></div>
              <div class="col-12"><button class="btn btn-outline-primary w-100" type="submit">{{ t('Ask to join as organizer') }}</button></div>
            </form>
          </div>
        </div>
      </div>
    </div>
  </div>
  </div>
</template>
