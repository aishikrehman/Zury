<!-- An activity's sessions: /sessions lists the
     upcoming and past sessions, one's own attendance, and for organizers the add-a-session form and the
     attendance table; /sessions/12 is one session with registering, who came, its status and report.
     /sessions/certificate is the sessions certificate (certificate.vue with ?as=sessions). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter, apiFor } from '@/components/event/orgPost';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const base = props.event.base as string;
const fdt = (x: unknown) => text.value.formatDateTime(x, d.value ? d.value.tz : undefined);

// What follows /sessions: '' (the list), a session's number, or 'certificate'.
const rest = String(props.event.page || route.path.slice(base.length)).split('?')[0].replace(/^\/+|\/+$/g, '').split('/')[1] || '';
const d = ref<any | null>(null);
const gen = ref(0);
const failed = ref('');
// Sessions are an activity's: elsewhere (or a session that is not there) the page is not found, as on the old site.
const missing = ref(false);

const statusColor: Record<string, string> = { planned: 'secondary', open: 'green', held: 'blue', cancelled: 'red' };
const mineLabel: Record<string, [string, string]> = { registered: ['green', "You're registered"], waitlisted: ['yellow', 'On the waiting list'], attended: ['blue', 'You attended'], absent: ['secondary', 'Marked absent'], cancelled: ['secondary', 'Cancelled'] };
const attColor: Record<string, string> = { registered: 'green', waitlisted: 'yellow', attended: 'blue', absent: 'secondary', cancelled: 'secondary' };

// The list.
const upcoming = computed(() => (d.value && d.value.sessions ? d.value.sessions.filter((s: any) => s.status !== 'held' && s.status !== 'cancelled') : []));
const past = computed(() => (d.value && d.value.sessions ? d.value.sessions.filter((s: any) => s.status === 'held' || s.status === 'cancelled') : []));
const groups = computed(() => [['Upcoming', upcoming.value], ['Past', past.value]].filter(([h, list]) => h !== 'Past' || (list as any[]).length) as [string, any[]][]);
const me = computed(() => (d.value && d.value.summary && shell.user ? d.value.summary.find((s: any) => s.userId === shell.user!.id) : null));
const v = (k: string) => (d.value.form[k] == null ? '' : d.value.form[k]);
const err = (k: string) => (d.value.errors && d.value.errors[k]) || '';

// One session.
const active = computed(() => (d.value && d.value.session ? d.value.session.attendances.filter((a: any) => a.status !== 'cancelled') : []));
const canRegister = computed(() => !!d.value && !!d.value.session && ['planned', 'open'].includes(d.value.session.status) && new Date(d.value.session.startsAt) > new Date());

async function load() {
  try {
    d.value = await api(apiFor(props.event as any, rest ? `/org/sessions/${encodeURIComponent(rest)}` : '/org/sessions'));
    gen.value += 1;
    setTitle(d.value.session ? `${d.value.session.title} — ${props.event.contest.title}` : `Sessions — ${props.event.contest.title}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) missing.value = true;
    else failed.value = e instanceof ApiError ? e.message : 'Could not load.';
  }
}
// A new session with problems comes back with the form as sent; anything else reads the page again.
const onSubmit = submitter(() => props.event as any, (r: any) => {
  if (r && r.page) { d.value = r.page; gen.value += 1; return; }
  return load();
});
onMounted(() => {
  if (rest === 'certificate') {
    const q = new URLSearchParams({ as: 'sessions' });
    if (typeof route.query.user === 'string') q.set('user', route.query.user);
    void router.replace(`${base}/certificate?${q}`);
    return;
  }
  void load();
});
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else class="page-body"><div class="container-xl" @submit="onSubmit">
  <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>

  <!-- The list -->
  <div v-if="d && d.sessions" class="row row-cards">
    <div class="col-lg-8">
      <template v-for="[heading, list] in groups" :key="heading">
        <h3 class="mb-2" :class="{ 'mt-4': heading === 'Past' }">{{ t(heading) }}</h3>
        <div v-if="!list.length" class="card"><div class="card-body text-secondary">{{ t('No sessions scheduled yet.') }}</div></div>
        <div class="row row-cards">
          <div v-for="s in list" :key="s.id" class="col-md-6">
            <a :href="`${base}/sessions/${s.id}`" class="card card-link card-link-pop h-100">
              <div class="card-status-top" :class="`bg-${statusColor[s.status]}`"></div>
              <div class="card-body">
                <div class="d-flex align-items-start mb-2">
                  <h3 class="card-title mb-0 flex-fill">{{ s.title }}</h3>
                  <span class="badge ms-2" :class="`bg-${statusColor[s.status]}-lt`">{{ t(d.statuses[s.status]) }}</span>
                </div>
                <div class="text-secondary small mb-1"><i class="ti ti-calendar me-1"></i>{{ fdt(s.startsAt) }}</div>
                <div class="text-secondary small mb-2"><i class="ti me-1" :class="s.mode === 'online' ? 'ti-video' : 'ti-map-pin'"></i>{{ t(d.modes[s.mode]) }}{{ s.location ? ' · ' + s.location : '' }}</div>
                <div class="d-flex flex-wrap gap-1">
                  <span class="badge bg-secondary-lt">{{ s.status === 'held' ? t('{n} attended', { n: s.attended }) : t('{n} registered', { n: s.taken + (s.capacity ? ' / ' + s.capacity : '') }) }}</span>
                  <span v-if="s.waitlisted" class="badge bg-yellow-lt">{{ t('{n} waiting', { n: s.waitlisted }) }}</span>
                  <span v-if="s.wikiName" class="badge bg-azure-lt">{{ s.wikiName }}</span>
                  <span v-if="s.mine && mineLabel[s.mine]" class="badge" :class="`bg-${mineLabel[s.mine][0]}-lt`">{{ t(mineLabel[s.mine][1]) }}</span>
                </div>
              </div>
            </a>
          </div>
        </div>
      </template>
    </div>

    <div class="col-lg-4">
      <div v-if="me" class="card mb-3">
        <div class="card-body">
          <div class="h3 mb-1">{{ tn('You attended {n} session', 'You attended {n} sessions', me.attended) }}</div>
          <a v-if="me.certified" class="btn btn-primary mt-2" :href="`${base}/certificate?as=sessions`"><i class="ti ti-certificate me-1"></i>{{ t('Your certificate') }}</a>
          <div v-else-if="d.certificateAfter" class="text-secondary">{{ t('{n} more for a certificate.', { n: d.certificateAfter - me.attended }) }}</div>
        </div>
      </div>

      <template v-if="d.canManage">
        <form :key="`add-${gen}`" method="post" :action="`${base}/sessions`" class="card mb-3" novalidate>
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-plus me-2"></i>{{ t('Add a session') }}</h3></div>
          <div class="card-body">
            <div class="mb-2"><label class="form-label" for="sTitle">{{ t('Title') }}</label><input class="form-control" :class="{ 'is-invalid': err('title') }" id="sTitle" name="title" :value="v('title')"><div v-if="err('title')" class="invalid-feedback d-block">{{ t(err('title')) }}</div></div>
            <div class="mb-2">
              <label class="form-label" for="sMode">{{ t('Format') }}</label>
              <select class="form-select" id="sMode" name="mode"><option v-for="(l, k) in d.modes" :key="k" :value="k" :selected="v('mode') === k">{{ t(l) }}</option></select>
            </div>
            <div class="row g-2 mb-2">
              <div class="col-6"><label class="form-label" for="sStart">{{ t('Starts') }}</label><input type="datetime-local" class="form-control" :class="{ 'is-invalid': err('startsAt') }" id="sStart" name="startsAt" :value="v('startsAt')"><div v-if="err('startsAt')" class="invalid-feedback d-block">{{ t(err('startsAt')) }}</div></div>
              <div class="col-6"><label class="form-label" for="sEnd">{{ t('Ends') }}</label><input type="datetime-local" class="form-control" :class="{ 'is-invalid': err('endsAt') }" id="sEnd" name="endsAt" :value="v('endsAt')"><div v-if="err('endsAt')" class="invalid-feedback d-block">{{ t(err('endsAt')) }}</div></div>
            </div>
            <div class="mb-2"><label class="form-label" for="sLoc">{{ t('Place') }}</label><input class="form-control" :class="{ 'is-invalid': err('location') }" id="sLoc" name="location" :value="v('location')" :placeholder="t('Address or venue')"><div v-if="err('location')" class="invalid-feedback d-block">{{ t(err('location')) }}</div></div>
            <div class="mb-2"><label class="form-label" for="sUrl">{{ t('Meeting link') }}</label><input class="form-control" :class="{ 'is-invalid': err('meetingUrl') }" id="sUrl" name="meetingUrl" :value="v('meetingUrl')" :placeholder="t('https://meet.jit.si/…')"><div v-if="err('meetingUrl')" class="invalid-feedback d-block">{{ t(err('meetingUrl')) }}</div></div>
            <div class="mb-2"><label class="form-label" for="sCap">{{ t('Places') }}</label><input type="number" min="1" class="form-control" :class="{ 'is-invalid': err('capacity') }" id="sCap" name="capacity" :value="v('capacity')" :placeholder="t('No limit')"><div v-if="err('capacity')" class="invalid-feedback d-block">{{ t(err('capacity')) }}</div></div>
            <div class="mb-0"><label class="form-label" for="sAgenda">{{ t('Agenda') }}</label><textarea class="form-control" id="sAgenda" name="agenda" rows="3" :value="v('agenda')"></textarea></div>
            <div class="form-hint mt-1">{{ t('Times are in {tz}.', { tz: d.tz }) }}</div>
          </div>
          <div class="card-footer text-end"><button class="btn btn-primary" type="submit">{{ t('Add session') }}</button></div>
        </form>

        <div class="card">
          <div class="card-header"><h3 class="card-title">{{ t('Attendance') }}</h3><div v-if="d.certificateAfter" class="card-actions text-secondary small">{{ t('certificate after {n}', { n: d.certificateAfter }) }}</div></div>
          <div class="list-group list-group-flush">
            <div v-if="!d.summary.length" class="list-group-item text-secondary">{{ t('No attendance recorded yet.') }}</div>
            <div v-for="s in d.summary" :key="s.userId" class="list-group-item d-flex justify-content-between">
              <a :href="`/users/${encodeURIComponent(s.username)}`">{{ s.username }}</a>
              <span>{{ s.attended }}<template v-if="s.certified"> <i class="ti ti-certificate text-green" :title="t('Certificate earned')"></i></template></span>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>

  <!-- One session -->
  <div v-else-if="d && d.session" class="row row-cards">
    <div class="col-lg-8">
      <div class="card mb-3">
        <div class="card-header">
          <div>
            <div class="text-secondary small"><a :href="`${base}/sessions`" class="text-reset">{{ t('Sessions') }}</a></div>
            <h3 class="card-title">{{ d.session.title }}</h3>
          </div>
          <div class="card-actions"><span class="badge" :class="`bg-${statusColor[d.session.status]}-lt`">{{ t(d.statuses[d.session.status]) }}</span></div>
        </div>
        <div class="card-body">
          <div class="datagrid mb-3">
            <div class="datagrid-item"><div class="datagrid-title">{{ t('Starts') }}</div><div class="datagrid-content">{{ fdt(d.session.startsAt) }}</div></div>
            <div v-if="d.session.endsAt" class="datagrid-item"><div class="datagrid-title">{{ t('Ends') }}</div><div class="datagrid-content">{{ fdt(d.session.endsAt) }}</div></div>
            <div class="datagrid-item"><div class="datagrid-title">{{ t('Format') }}</div><div class="datagrid-content">{{ t(d.modes[d.session.mode]) }}</div></div>
            <div v-if="d.session.location" class="datagrid-item"><div class="datagrid-title">{{ t('Place') }}</div><div class="datagrid-content">{{ d.session.location }}</div></div>
            <div class="datagrid-item"><div class="datagrid-title">{{ t('Places') }}</div><div class="datagrid-content">{{ d.session.capacity || t('No limit') }}</div></div>
            <div v-if="d.session.wiki" class="datagrid-item"><div class="datagrid-title">{{ t('Wiki') }}</div><div class="datagrid-content"><span :title="d.session.wiki">{{ d.session.wikiName || d.session.wiki }}</span></div></div>
          </div>
          <p v-if="d.session.meetingUrl && (d.mine === 'registered' || d.mine === 'attended' || d.canManage)"><a :href="d.session.meetingUrl" class="btn btn-outline-primary" rel="noopener" target="_blank"><i class="ti ti-video me-1"></i>{{ t('Join the meeting') }}</a></p>
          <template v-if="d.session.agenda"><h4>{{ t('Agenda') }}</h4><p style="white-space: pre-line">{{ d.session.agenda }}</p></template>
          <template v-if="d.session.report"><h4>{{ t('Report') }}</h4><p class="mb-0" style="white-space: pre-line">{{ d.session.report }}</p></template>
        </div>
        <div v-if="d.signedIn" class="card-footer d-flex align-items-center gap-2">
          <template v-if="d.mine === 'registered' || d.mine === 'waitlisted'">
            <span class="flex-fill" :class="d.mine === 'registered' ? 'text-success' : 'text-warning'">{{ d.mine === 'registered' ? t("You're registered.") : t("You're on the waiting list.") }}</span>
            <form v-if="canRegister" method="post" :action="`${base}/sessions/${d.session.id}/cancel`">
              <input type="hidden" name="_csrf" :value="shell.csrfToken">
              <button class="btn btn-outline-secondary" type="submit">{{ t('Cancel my place') }}</button>
            </form>
          </template>
          <span v-else-if="d.mine === 'attended'" class="text-primary">{{ t('You attended this session.') }}</span>
          <form v-else-if="canRegister" method="post" :action="`${base}/sessions/${d.session.id}/register`" class="ms-auto">
            <input type="hidden" name="_csrf" :value="shell.csrfToken">
            <button class="btn btn-primary" type="submit"><i class="ti ti-user-check me-1"></i>{{ t('Register') }}</button>
          </form>
          <span v-else class="text-secondary">{{ t('Registration is closed.') }}</span>
        </div>
        <div v-else-if="canRegister" class="card-footer"><a class="btn btn-primary" href="/login">{{ t('Log in to register') }}</a></div>
      </div>
    </div>

    <div class="col-lg-4">
      <template v-if="d.canManage">
        <form :key="`came-${gen}`" method="post" :action="`${base}/sessions/${d.session.id}/attendance`" class="card mb-3">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <div class="card-header"><h3 class="card-title">{{ t('Who came') }}</h3><div class="card-actions text-secondary small">{{ t('{n} signed up', { n: active.length }) }}</div></div>
          <div class="list-group list-group-flush">
            <div v-if="!active.length" class="list-group-item text-secondary">{{ t('Nobody has registered yet.') }}</div>
            <label v-for="a in active" :key="a.userId" class="list-group-item d-flex align-items-center">
              <input v-if="a.status !== 'waitlisted'" class="form-check-input me-2 mt-0" type="checkbox" name="present" :value="a.userId" :checked="a.status === 'attended'">
              <span class="flex-fill">{{ a.user.username }}</span>
              <span class="badge" :class="`bg-${attColor[a.status]}-lt`">{{ t(d.attendanceLabels[a.status]) }}</span>
            </label>
          </div>
          <div v-if="active.some((a: any) => a.status !== 'waitlisted')" class="card-footer text-end"><button class="btn btn-primary" type="submit">{{ t('Save attendance') }}</button></div>
        </form>

        <form :key="`report-${gen}`" method="post" :action="`${base}/sessions/${d.session.id}/update`" class="card">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <div class="card-header"><h3 class="card-title">{{ t('Status and report') }}</h3></div>
          <div class="card-body">
            <div class="mb-2">
              <label class="form-label" for="sStatus">{{ t('Status') }}</label>
              <select class="form-select" id="sStatus" name="status"><option v-for="(l, k) in d.statuses" :key="k" :value="k" :selected="d.session.status === k">{{ t(l) }}</option></select>
            </div>
            <label class="form-label" for="sReport">{{ t('Report') }}</label>
            <textarea class="form-control" id="sReport" name="report" rows="5" :placeholder="t('What was covered, outcomes, photos uploaded…')" :value="d.session.report || ''"></textarea>
          </div>
          <div class="card-footer text-end"><button class="btn btn-primary" type="submit">{{ t('Save') }}</button></div>
        </form>
      </template>
    </div>
  </div>
  </div></div>
</template>
