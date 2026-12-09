<!-- Recognition: certificate and wiki-medal designs for an event, an edition
     or a series; for an event, also publishing the certificates, posting the medals and every certificate at
     once. One component for every level: api is the level's address in the API (/api/events/12/certificates,
     /api/series/wam/certificates, /api/series/wam/2026/certificates), q an event's wiki part (?scope=bn). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted, nextTick, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api as call, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import ErrorPage from '@/pages/admin/ErrorPage.vue';
import RecogEdit from './RecogEdit.vue';
import { certBulkInit } from './certBulk';

const props = defineProps<{ api: string; q?: string }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const num = (n: number) => text.value.formatNumber(n);
const date = (d: string) => text.value.formatDate(d);
const router = useRouter();

const AUD_ICON: Record<string, string> = { participant: 'award', winner: 'trophy', reviewer: 'gavel', organizer: 'flag' };
const AUD_NAME: Record<string, string> = { participant: 'Participants', winner: 'Winners', reviewer: 'Reviewers', organizer: 'Organizers' };
const LEVEL_NAME: Record<string, string> = { event: 'Event', edition: 'Edition', series: 'Series' };
const ph = (p: string) => '{' + '{' + p + '}' + '}';

const d = ref<any>(null);
const failed = ref<{ status: number; message: string } | null>(null);
const busy = ref('');
const q = computed(() => props.q || '');
const certs = computed(() => (d.value ? d.value.templates.filter((x: any) => x.type !== 'medal') : []));
const medals = computed(() => (d.value ? d.value.templates.filter((x: any) => x.type === 'medal') : []));
const fromAbove = computed(() => !!d.value && d.value.above.some((a: any) => a.count));
const S = computed(() => (d.value ? d.value.status : null));
const bulkName = computed(() => String((d.value && d.value.sc.title) || 'certificates').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-'));
const preview = (x: any) => `${props.api}/${x.id}/preview${q.value}`;
const crit = (x: any) => (x.audience === 'winner' ? t('Places 1–{n}', { n: num(x.maxRank) }) : x.audience === 'reviewer' ? t('{n}+ reviews', { n: num(x.minReviews) }) : x.audience === 'participant' && x.minAccepted ? t('{n}+ accepted', { n: num(x.minAccepted) }) : '');
const msgOf = (m: any) => (typeof m === 'string' ? t(m) : t(m.text, m.params || {}));

async function load(): Promise<void> {
  try {
    d.value = await call(props.api + q.value);
    failed.value = null;
    setTitle('Recognition');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.assign('/login'); return; }
    if (e instanceof ApiError) { failed.value = { status: e.status, message: e.message }; return; }
    throw e;
  }
}
onMounted(async () => {
  certBulkInit();
  await load();
  if (location.hash === '#medals') { await nextTick(); document.getElementById('medals')?.scrollIntoView(); }
});
watch(() => props.api + (props.q || ''), () => { d.value = null; void load(); });

// Publishing and posting the medals: sent in place, then the page's figures again.
async function act(e: SubmitEvent, what: 'publish' | 'medals'): Promise<void> {
  if (busy.value) return;
  const body: Record<string, string> = {};
  for (const [k, v] of new FormData(e.target as HTMLFormElement).entries()) if (typeof v === 'string') body[k] = v;
  busy.value = what;
  try {
    const r = await call(`${props.api}/${what}${q.value}`, { method: 'POST', body });
    if (r.success) say('success', msgOf(r.success));
    if (r.warning) say('warn', msgOf(r.warning));
    if (r.danger) say('error', msgOf(r.danger));
    await load();
  } catch (err) {
    say('error', err instanceof ApiError ? t(err.message) : String(err));
  } finally {
    busy.value = '';
  }
}
// Links inside the page stay in the page's frame (previews open in a new tab).
function follow(e: MouseEvent): void {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/"]:not([target])');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  void router.push(a.getAttribute('href') || '/');
}
</script>

<template>
<ErrorPage v-if="failed" :status="failed.status" :message="failed.message" />
<div v-else-if="d" class="page-body" @click="follow">
  <div class="container-xl z-recog">
    <div class="d-flex align-items-center gap-2 mb-3">
      <a class="btn btn-icon btn-ghost-secondary" :href="d.sc.back" :title="t('Back')" :aria-label="t('Back')"><i class="ti ti-arrow-left"></i></a>
      <div class="min-w-0">
        <h2 class="m-0"><i class="ti ti-award me-2 text-yellow"></i>{{ t('Recognition') }}</h2>
        <div class="text-secondary small text-truncate"><span class="badge bg-secondary-lt me-1">{{ t(LEVEL_NAME[d.sc.level]) }}</span>{{ d.sc.title }}</div>
      </div>
    </div>

    <!-- Publishing: nothing goes out before; once out, certificates stay. -->
    <div v-if="S" class="card mb-3 z-recog-pub" :class="{ 'is-out': S.publishedAt }">
      <div class="card-body">
        <div class="z-recog-pub-row">
          <span class="z-recog-pub-ic"><i class="ti" :class="S.publishedAt ? 'ti-rosette-discount-check' : 'ti-lock'"></i></span>
          <div class="min-w-0 flex-fill">
            <div class="fw-bold">{{ S.publishedAt ? t('Certificates published') : t('Certificates not published yet') }}<template v-if="S.publishedAt"> <span class="text-secondary fw-normal small">· {{ date(S.publishedAt) }}</span></template></div>
            <div class="z-recog-counts">
              <span :title="t('Participants')"><i class="ti ti-award"></i>{{ num(S.given.p) }}<small v-if="!S.publishedAt || S.qualify.p > S.given.p">/{{ num(S.qualify.p) }}</small></span>
              <span :title="t('Reviewers')"><i class="ti ti-gavel"></i>{{ num(S.given.j) }}<small v-if="!S.publishedAt || S.qualify.j > S.given.j">/{{ num(S.qualify.j) }}</small></span>
              <span :title="t('Organizers')"><i class="ti ti-flag"></i>{{ num(S.given.o) }}<small v-if="!S.publishedAt || S.qualify.o > S.given.o">/{{ num(S.qualify.o) }}</small></span>
              <span v-if="S.qualify.s || S.given.s" :title="t('Sessions')"><i class="ti ti-school"></i>{{ num(S.given.s) }}<small>/{{ num(S.qualify.s) }}</small></span>
              <span class="text-secondary" :title="t('Accepted entries for a certificate')"><i class="ti ti-certificate"></i>{{ S.certificateMin ? num(S.certificateMin) : t('Off') }}</span>
            </div>
          </div>
        </div>
        <template v-if="!S.publishedAt || S.waiting">
        <form method="post" :action="`${d.sc.base}/publish`" class="z-recog-pub-form" data-no-busy :data-confirm="S.publishedAt ? t('Give certificates to the {n} who qualify since?', { n: S.waiting }) : t('Publish the certificates? Once out, they stay.')" @submit.prevent="act($event, 'publish')">
          <select class="form-select" name="method" :aria-label="t('Also tell them')" :title="t('Also tell them')">
            <option value="">{{ t('Bell only') }}</option>
            <option value="email">{{ t('Bell and email') }}</option>
            <option value="talk">{{ t('Bell and talk page') }}</option>
          </select>
          <button class="btn btn-success" :class="{ 'btn-loading': busy === 'publish' }" type="submit" :disabled="!S.waiting || !!busy"><i class="ti ti-speakerphone me-1"></i>{{ S.publishedAt ? t('Give to {n} more', { n: num(S.waiting) }) : t('Publish to {n}', { n: num(S.waiting) }) }}</button>
        </form>
        <div class="form-hint mt-2">{{ t('Each person’s figures are kept as they are when published.') }}</div>
        </template>
        <!-- Every certificate given out, at once (made in the browser: certBulk.ts). -->
        <div v-if="S.given.all" class="dropdown mt-3 d-flex align-items-center gap-2" data-cert-bulk :data-src="`${api}/issued`" :data-name="bulkName" :data-none="t('No certificates given out yet.')" :data-fail="t('Could not make the files. Try again.')">
          <button class="btn dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-download me-1"></i>{{ t('All certificates') }} <span class="badge bg-secondary-lt ms-1">{{ num(S.given.all) }}</span></button>
          <div class="dropdown-menu">
            <button type="button" class="dropdown-item" data-cert-bulk-as="pdf"><i class="ti ti-file-type-pdf me-2"></i>{{ t('One PDF') }}</button>
            <button type="button" class="dropdown-item" data-cert-bulk-as="pdfs"><i class="ti ti-files me-2"></i>{{ t('A PDF each (zip)') }}</button>
            <button type="button" class="dropdown-item" data-cert-bulk-as="svg"><i class="ti ti-vector me-2"></i>{{ t('SVG each (zip)') }}</button>
            <button type="button" class="dropdown-item" data-cert-bulk-as="png"><i class="ti ti-photo me-2"></i>{{ t('PNG each (zip)') }}</button>
          </div>
          <span class="small text-secondary" data-cert-bulk-state hidden></span>
        </div>
      </div>
    </div>

    <div class="row row-cards">
      <!-- Certificate designs -->
      <div class="col-lg-6">
        <div class="card h-100">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-certificate me-2 text-yellow"></i>{{ t('Certificate designs') }}</h3><span class="badge bg-yellow-lt ms-auto">{{ num(certs.length) }}</span></div>
          <div class="list-group list-group-flush">
            <div v-if="!certs.length" class="list-group-item text-secondary small"><i class="ti ti-info-circle me-1"></i>{{ fromAbove ? t('None here: the designs above are used.') : t('None: the built-in certificate is used.') }}</div>
            <div v-for="x in certs" :key="x.id" class="list-group-item z-recog-row">
              <a class="z-recog-thumb" :href="preview(x)" target="_blank" rel="noopener" :title="t('Preview')"><img :src="preview(x)" alt="" loading="lazy"></a>
              <div class="min-w-0 flex-fill">
                <div class="fw-medium text-truncate">{{ x.name }}</div>
                <div class="small text-secondary"><i class="ti" :class="'ti-' + AUD_ICON[x.audience]"></i> {{ t(AUD_NAME[x.audience]) }}<template v-if="crit(x)"> · {{ crit(x) }}</template></div>
              </div>
              <RecogEdit :x="x" :api="api" :q="q" @saved="load" />
            </div>
          </div>
          <div class="card-footer"><RecogEdit :x="null" type="certificate" :api="api" :q="q" @saved="load" /></div>
        </div>
      </div>

      <!-- Wiki medal designs -->
      <div id="medals" class="col-lg-6">
        <div class="card h-100">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-medal me-2 text-orange"></i>{{ t('Wiki medals') }}</h3><span class="badge bg-orange-lt ms-auto">{{ num(medals.length) }}</span></div>
          <div class="list-group list-group-flush">
            <div v-if="!medals.length" class="list-group-item text-secondary small"><i class="ti ti-info-circle me-1"></i>{{ fromAbove ? t('None here: the designs above are used.') : t('A medal is wikitext posted on the talk page, e.g. a barnstar template.') }}</div>
            <div v-for="x in medals" :key="x.id" class="list-group-item z-recog-row">
              <span class="z-recog-thumb is-medal"><i class="ti ti-medal"></i></span>
              <div class="min-w-0 flex-fill">
                <div class="fw-medium text-truncate">{{ x.name }}</div>
                <div class="small text-secondary"><i class="ti" :class="'ti-' + AUD_ICON[x.audience]"></i> {{ t(AUD_NAME[x.audience]) }}<template v-if="crit(x)"> · {{ crit(x) }}</template> · <a :href="preview(x)" target="_blank" rel="noopener">{{ t('Preview') }}</a></div>
              </div>
              <RecogEdit :x="x" :api="api" :q="q" @saved="load" />
            </div>
          </div>
          <div class="card-footer d-flex flex-wrap gap-2 align-items-center">
            <RecogEdit :x="null" type="medal" :api="api" :q="q" @saved="load" />
            <form v-if="S && S.publishedAt" method="post" :action="`${d.sc.base}/medals`" class="ms-auto" data-no-busy :data-confirm="t('Post the medals on talk pages with your account?')" @submit.prevent="act($event, 'medals')">
              <button class="btn btn-warning" :class="{ 'btn-loading': busy === 'medals' }" type="submit" :disabled="!(S.canPost && S.given.all > S.medals) || !!busy" :title="S.canPost ? '' : t('Log in with your Wikimedia account to send messages.')"><i class="ti ti-send me-1"></i>{{ t('Post medals') }} <span class="badge bg-white text-warning ms-1">{{ num(S.medals) }}/{{ num(S.given.all) }}</span></button>
            </form>
          </div>
          <div v-if="S && S.medalFails.length" class="card-body border-top small"><div class="text-danger mb-1"><i class="ti ti-alert-triangle me-1"></i>{{ t('Not sent') }}</div><div v-for="f in S.medalFails" :key="f.username" class="text-truncate"><span class="fw-medium">{{ f.username }}</span> <span class="text-secondary">— {{ f.error }}</span></div></div>
        </div>
      </div>
    </div>

    <!-- Where the designs come from, and the placeholders. -->
    <div class="row row-cards mt-1">
      <div v-if="d.above.length" class="col-md-5">
        <div class="card">
          <div class="card-body small">
            <div class="fw-medium mb-2"><i class="ti ti-arrow-down-circle me-1"></i>{{ t('Used in this order') }}</div>
            <ol class="z-recog-order mb-0">
              <li>{{ t(LEVEL_NAME[d.sc.level]) }} <span class="text-secondary">· {{ num(d.templates.length) }}</span></li>
              <li v-for="a in d.above" :key="a.level">{{ t(LEVEL_NAME[a.level]) }}: {{ a.title }} <span class="text-secondary">· {{ num(a.count) }}</span></li>
              <li class="text-secondary">{{ t('Built-in certificate') }}</li>
            </ol>
          </div>
        </div>
      </div>
      <div class="col">
        <div class="card">
          <div class="card-body small">
            <div class="fw-medium mb-2"><i class="ti ti-braces me-1"></i>{{ t('Placeholders') }} <span class="text-secondary fw-normal">{{ t('In the SVG text or the medal text') }}</span></div>
            <div class="z-recog-ph"><code v-for="p in d.placeholders" :key="p" :data-copy="ph(p)" :title="t('Copy')" v-text="ph(p)"></code><code :title="t('A rectangle with id=&quot;qr&quot; becomes the QR code')">id="qr"</code><code data-copy='id="avatar"' :title="t('A shape with this id becomes the picture')">id="avatar"</code><code data-copy='id="logo"' :title="t('A shape with this id becomes the picture')">id="logo"</code></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>
</template>
