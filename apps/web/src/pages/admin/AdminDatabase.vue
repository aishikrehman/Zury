<!-- Administration › Database and maintenance: the tables down the side
     (with the size and a backup at the bottom); the open table, or with none open the clean-up and server cards.
     Tables, pages and clean-ups change in place; the backup downloads as a file. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { setTitle } from '@/lib/title';
import { shell } from '@/lib/shell';
import { say } from '@/lib/toast';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, tn, fmt, fd, fdt, digits, submitter } from './kit';

const { data: d, error, load, onClick } = useAdmin((route) => `/api/admin/database?${new URLSearchParams(route.query as Record<string, string>).toString()}`);
setTitle('Database');
const mb = (b: number) => (b / 1048576).toFixed(1);
const up = (sec: number) => (sec >= 86400 ? t('{n} days', { n: Math.floor(sec / 86400) }) : sec >= 3600 ? t('{n} hours', { n: Math.floor(sec / 3600) }) : t('{n} minutes', { n: Math.floor(sec / 60) }));
const rowId = (r: any[]) => r[d.value.view.columns.indexOf(d.value.idField)];
const onSubmit = submitter(async () => { await load(); });
const JOB_STATES: [string, string, string][] = [['waiting', 'clock', 'Waiting'], ['active', 'player-play', 'Running'], ['delayed', 'clock-pause', 'Later'], ['failed', 'alert-circle', 'Failed'], ['completed', 'circle-check', 'Done']];

async function backup(e: Event) {
  e.preventDefault();
  e.stopPropagation();
  const btn = (e.target as HTMLFormElement).querySelector('button');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/admin/maintenance/backup', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: shell.csrfToken || '' }).toString() });
    if (!res.ok) throw new Error(String(res.status));
    const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'zury-backup.json.gz';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch {
    say('error', t('An unexpected error occurred.'));
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('btn-loading'); }
  }
}
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<div class="z-admin-page">
    <div class="row g-3 g-sm-4">
      <aside class="col-lg-3">
        <div class="card z-db-side">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-database me-2"></i>{{ t('Tables') }}</h3><div v-if="d.status" class="card-actions text-secondary small">{{ t('{n} MB', { n: digits(mb(d.status.dbBytes)) }) }}</div></div>
          <div class="list-group list-group-flush">
            <a href="/admin/database" :class="`list-group-item list-group-item-action d-flex align-items-center${d.view ? '' : ' active'}`"><i class="ti ti-tool me-2"></i><span>{{ t('Maintenance') }}</span></a>
            <a v-for="tb in d.tables" :key="tb.name" :href="`/admin/database?table=${tb.name}`" :class="`list-group-item list-group-item-action d-flex align-items-center${d.view && d.view.name === tb.name ? ' active' : ''}`"><span class="text-truncate">{{ tb.name }}</span><span class="ms-auto text-secondary small">{{ fmt(tb.rows) }}</span></a>
          </div>
          <div v-if="d.status" class="card-footer">
            <form method="post" action="/admin/maintenance/backup" class="d-flex flex-column gap-2" @submit="backup">
              <button class="btn btn-primary w-100" type="submit"><i class="ti ti-download me-1"></i>{{ t('Download a backup') }}</button>
            </form>
            <div class="small text-secondary mt-2"><i class="ti ti-clock-shield me-1"></i>{{ d.autoBackupAt ? t('Hourly backup: last at {time}', { time: fdt(d.autoBackupAt) }) : t('Hourly backups start soon after the server starts.') }}</div>
          </div>
        </div>
      </aside>
      <div class="col-lg-9">
        <template v-if="!d.view">
          <div v-if="d.status" class="row row-cards">
            <div class="col-xl-7">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-brush me-2"></i>{{ t('Clean up') }}</h3></div>
          <div class="list-group list-group-flush">
            <div class="list-group-item d-flex align-items-center gap-2">
              <div class="flex-fill"><div>{{ t('Expired sign-in sessions') }}</div><div class="text-secondary small">{{ fmt(d.status.expiredSessions) }}</div></div>
              <form method="post" action="/admin/maintenance/clean/sessions"><button class="btn btn-sm" type="submit" :disabled="!d.status.expiredSessions">{{ t('Remove') }}</button></form>
            </div>
            <div class="list-group-item d-flex align-items-center gap-2">
              <div class="flex-fill"><div>{{ t('Activity log older than a year') }}</div><div class="text-secondary small">{{ d.status.oldestLog ? t('Oldest: {date}', { date: fd(d.status.oldestLog) }) : '—' }}</div></div>
              <form method="post" action="/admin/maintenance/clean/activity" :data-confirm="t('Remove activity log rows older than a year?')"><button class="btn btn-sm" type="submit">{{ t('Remove') }}</button></form>
            </div>
            <div class="list-group-item d-flex align-items-center gap-2">
              <div class="flex-fill min-w-0"><div>{{ t('Word counts of every entered article') }}</div><div class="text-secondary small text-truncate"><template v-if="d.wordsRecount && d.wordsRecount.running"><i class="ti ti-loader-2 me-1"></i>{{ t('Updating: {done} of {n} events', { done: fmt(d.wordsRecount.done), n: fmt(d.wordsRecount.events) }) }}</template><template v-else-if="d.wordsRecount && d.wordsRecount.finishedAt">{{ t('Last done {date}: {n} word counts changed', { date: fdt(d.wordsRecount.finishedAt), n: fmt(d.wordsRecount.words) }) }}</template><template v-else>{{ t('Every 30 minutes by each event’s setting') }}</template></div></div>
              <form method="post" action="/admin/maintenance/words"><button class="btn btn-sm" type="submit" :disabled="!!(d.wordsRecount && d.wordsRecount.running)" :title="t('Update now')"><i class="ti ti-refresh me-1"></i>{{ t('Update now') }}</button></form>
            </div>
            <div v-if="d.wikiList" class="list-group-item d-flex align-items-center gap-2">
              <div class="flex-fill min-w-0"><div>{{ t('Wiki list') }}</div><div class="text-secondary small text-truncate"><template v-if="d.wikiList.running"><i class="ti ti-loader-2 me-1"></i>{{ t('Updating…') }}</template><template v-else>{{ t('{n} wikis', { n: fmt(d.wikiList.count) }) }}<template v-if="d.wikiList.fetchedAt"> · {{ fdt(d.wikiList.fetchedAt) }}</template><template v-if="d.wikiList.error"> · <span class="text-danger">{{ d.wikiList.error }}</span></template></template></div></div>
              <form method="post" action="/admin/maintenance/wikis"><button class="btn btn-sm" type="submit" :disabled="!!d.wikiList.running" :title="t('Update now')"><i class="ti ti-refresh me-1"></i>{{ t('Update now') }}</button></form>
            </div>
            <div v-if="d.health" class="list-group-item d-flex align-items-center gap-2">
              <div class="flex-fill"><div>{{ t('Read notifications older than {n} days', { n: fmt(d.health.notes.days) }) }}</div><div class="text-secondary small">{{ fmt(d.health.notes.old) }} · {{ t('{n} unread', { n: fmt(d.health.notes.unread) }) }}</div></div>
              <form method="post" action="/admin/maintenance/upkeep/notes"><button class="btn btn-sm" type="submit" :disabled="!d.health.notes.old">{{ t('Remove') }}</button></form>
            </div>
            <div v-if="d.chatCount !== null && d.chatCount !== undefined" class="list-group-item d-flex align-items-center gap-2">
              <div class="flex-fill"><div>{{ t('All chat messages') }}</div><div class="text-secondary small">{{ fmt(d.chatCount) }}</div></div>
              <form method="post" action="/admin/chat/clear" :data-confirm="t('Delete every chat message on Zury? This cannot be undone.')"><input type="hidden" name="all" value="1"><button class="btn btn-sm btn-ghost-danger" type="submit" :disabled="!d.chatCount">{{ t('Remove') }}</button></form>
            </div>
          </div>
        </div>
        <div v-if="d.health" class="card mt-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-player-track-next me-2"></i>{{ t('Background jobs') }}</h3>
            <form v-if="d.health.jobs" method="post" action="/admin/maintenance/upkeep/intake" class="ms-auto"><button class="btn btn-sm btn-primary" type="submit"><i class="ti ti-photo-down me-1"></i>{{ t('Bring in Commons photos now') }}</button></form>
          </div>
          <div v-if="!d.health.jobs" class="card-body text-secondary small"><i class="ti ti-alert-triangle text-warning me-1"></i>{{ t('Redis cannot be reached: background jobs are not running.') }}</div>
          <template v-else>
            <div class="z-jobs">
              <div v-for="[k, icon, label] in JOB_STATES" :key="k" :class="`z-job is-${k}`"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(d.health.jobs[k] || 0) }}</b><span>{{ t(label) }}</span></div>
            </div>
            <div v-if="d.health.jobs.failed" class="list-group list-group-flush border-top">
              <div v-for="j in d.health.jobs.failedList" :key="j.id" class="list-group-item small d-flex gap-2"><i class="ti ti-alert-circle text-danger"></i><span class="min-w-0 flex-fill text-truncate" :title="j.reason">{{ j.reason || j.name }}</span><span class="text-secondary text-nowrap">{{ j.at ? fdt(j.at) : '' }}</span></div>
              <div class="list-group-item d-flex gap-2 justify-content-end">
                <form method="post" action="/admin/maintenance/upkeep/retry"><button class="btn btn-sm" type="submit"><i class="ti ti-reload me-1"></i>{{ t('Try again') }}</button></form>
                <form method="post" action="/admin/maintenance/upkeep/clear-failed" :data-confirm="t('Clear the failed jobs?')"><button class="btn btn-sm btn-ghost-danger" type="submit"><i class="ti ti-trash me-1"></i>{{ t('Clear') }}</button></form>
              </div>
            </div>
          </template>
        </div>
            </div>
            <div class="col-xl-5">
        <div v-if="d.health" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-heart-rate-monitor me-2"></i>{{ t('Health') }}</h3></div>
          <div class="list-group list-group-flush">
            <div class="list-group-item d-flex align-items-center gap-2"><span :class="`z-dot is-${d.health.db.ms == null ? 'bad' : d.health.db.ms > 200 ? 'slow' : 'ok'}`"></span><span class="flex-fill">{{ t('Database') }}</span><span class="text-secondary small">{{ d.health.db.ms == null ? t('Not reachable') : t('{n} ms', { n: fmt(d.health.db.ms) }) }}</span></div>
            <div class="list-group-item d-flex align-items-center gap-2"><span :class="`z-dot is-${!d.health.redis || d.health.redis.ms == null ? 'bad' : d.health.redis.ms > 200 ? 'slow' : 'ok'}`"></span><span class="flex-fill">Redis</span><span class="text-secondary small">{{ !d.health.redis || d.health.redis.ms == null ? t('Not reachable') : t('{n} ms', { n: fmt(d.health.redis.ms) }) }}<template v-if="d.health.redis && d.health.redis.used"> · {{ d.health.redis.used }}</template></span></div>
            <div v-if="d.health.redis && d.health.redis.policy" class="list-group-item d-flex align-items-center gap-2"><span :class="`z-dot is-${d.health.redis.policy === 'noeviction' ? 'ok' : 'slow'}`"></span><span class="flex-fill">{{ t('Redis when full') }}</span><code class="small">{{ d.health.redis.policy }}</code></div>
            <div v-if="d.health.redis && d.health.redis.policy && d.health.redis.policy !== 'noeviction'" class="list-group-item small text-secondary">{{ t('Redis may drop keys when it is full; a job can then be lost. Zury notices and starts the next run by itself.') }}</div>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-server me-2"></i>{{ t('Server') }}</h3></div>
          <div class="card-body">
            <dl class="z-facts-list">
              <dt>{{ t('Zury') }}</dt><dd>{{ d.status.version }}</dd>
              <dt>Node.js</dt><dd>{{ d.status.node }}</dd>
              <dt>{{ t('Memory') }}</dt><dd>{{ t('{n} MB', { n: fmt(d.status.memoryMB) }) }}</dd>
              <dt>{{ t('Running for') }}</dt><dd>{{ up(d.status.uptimeSeconds) }}</dd>
            </dl>
          </div>
        </div>
            </div>
          </div>
          <div v-else class="card"><div class="card-body text-secondary">{{ t('Choose a table.') }}</div></div>
        </template>
        <div v-else class="card">
          <div class="card-header">
            <h2 class="card-title">{{ d.view.name }}</h2>
            <span class="ms-auto text-secondary small">{{ tn('{n} row', '{n} rows', d.view.total) }}</span>
          </div>
          <div class="table-responsive">
            <table class="table table-sm table-vcenter card-table z-db-table">
              <thead><tr><th v-for="c in d.view.columns" :key="c">{{ c }}</th><th v-if="d.canRemove"></th></tr></thead>
              <tbody>
                <tr v-if="!d.view.rows.length"><td :colspan="d.view.columns.length" class="text-secondary">{{ t('No rows.') }}</td></tr>
                <tr v-for="(r, i) in d.view.rows" :key="i"><td v-for="(v, j) in r" :key="j" :class="v === null ? 'text-secondary' : undefined">{{ v === null ? '—' : v }}</td><td v-if="d.canRemove" class="text-end"><form method="post" :action="`/admin/database/${d.view.name}/${encodeURIComponent(rowId(r))}/remove`" :data-confirm="t('Remove this row for good? Records that belong to it go too.')"><input type="hidden" name="page" :value="d.view.page"><button class="btn btn-sm btn-ghost-danger btn-icon" type="submit" :title="t('Remove')" :aria-label="t('Remove')"><i class="ti ti-trash"></i></button></form></td></tr>
              </tbody>
            </table>
          </div>
          <div v-if="d.view.pages > 1" class="card-footer d-flex align-items-center">
            <span class="text-secondary small">{{ t('Page {page} of {pages}', { page: fmt(d.view.page), pages: fmt(d.view.pages) }) }}</span>
            <div class="btn-list ms-auto">
              <a :class="`btn btn-sm${d.view.page === 1 ? ' disabled' : ''}`" :href="`/admin/database?table=${d.view.name}&page=${d.view.page - 1}`"><i class="ti ti-chevron-left"></i></a>
              <a :class="`btn btn-sm${d.view.page === d.view.pages ? ' disabled' : ''}`" :href="`/admin/database?table=${d.view.name}&page=${d.view.page + 1}`"><i class="ti ti-chevron-right"></i></a>
            </div>
          </div>
        </div>
      </div>
    </div>
</div>
</div>
</template>
