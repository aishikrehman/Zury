<!-- Certificate tool (beta): make a certificate or wiki-medal design for
     an event, an edition or a series one runs, see it drawn with sample details as it changes, and save it there.
     The form's own behaviour (the place finder, the live preview, files, downloads) is lib/certTool.ts, set up
     when the form appears ([data-cert-tool]); saving goes to the chosen place's designs in the API. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import NotFound from '@/pages/NotFound.vue';
import SpotArt from '@/components/SpotArt.vue';

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const num = (n: number) => text.value.formatNumber(n);
const router = useRouter();

const AUD: Record<string, string> = { participant: 'Participants', winner: 'Winners', reviewer: 'Reviewers', organizer: 'Organizers' };
const GROUP_NAME: Record<string, string> = { event: 'Events', edition: 'Editions', series: 'Series' };
const GROUP_ICON: Record<string, string> = { event: 'calendar-event', edition: 'stack-2', series: 'stack-3' };
const G_ICON: Record<string, string> = { person: 'user', event: 'calendar-event', results: 'chart-bar', certificate: 'certificate' };
const G_NAME: Record<string, string> = { person: 'The person', event: 'The event', results: 'Results', certificate: 'The certificate' };
const EXAMPLES = ['{{NAME|upper}}', '{{RANK|ordinal}}', '{{RANK_ORDINAL}}', '{{ACCEPTED_WORDS|digits:latin}}', '{{START_DATE|date:full:bn:indian}}', '{{ISSUE_DATE|date:long:en}}', '{{NAME_EN|initials}}', '{{RANK|roman}}', '{{CERT_ID|match:/\\w+$/}}', '{{USERNAME|replace:/\\s+/_/g}}', '{{EDITION|default:—}}', '{{ACCEPTED_ARTICLES|plural:# article:# articles}}'];
const CONDS = ['{{#if RANK}}…{{/if}}', '{{#if RANK <= 3}}…{{else}}…{{/if}}', '{{#unless EDITION}}…{{/unless}}', '{{#if WIKI == bnwiki}}…{{/if}}', '{{#if NAME ~ /^[A-Z]/}}…{{/if}}'];
const ph = (p: string) => '{' + '{' + p + '}' + '}';
const PICS = ['<rect id="avatar" x="20" y="20" width="40" height="40" rx="20"/>', '<circle id="avatar" cx="40" cy="40" r="20"/>', '<rect id="logo" x="20" y="20" width="40" height="40"/>', '<rect id="banner" x="0" y="0" width="297" height="40"/>', '<rect id="qr" x="249" y="160" width="26" height="26"/>'];

const d = ref<any>(null);
const missing = ref(false);
const saving = ref(false);
const formEl = ref<HTMLFormElement | null>(null);
const cur = computed(() => (d.value ? d.value.places.find((p: any) => p.value === d.value.pick) || d.value.places[0] : null));
const groupsWith = computed(() => ['event', 'edition', 'series'].map((g) => [g, (d.value ? d.value.places : []).filter((p: any) => p.group === g)] as [string, any[]]).filter(([, items]) => items.length));
const made = computed(() => (d.value ? d.value.places.filter((p: any) => p.certificates || p.medals).sort((a: any, b: any) => (b.certificates + b.medals) - (a.certificates + a.medals)) : []));

onMounted(async () => {
  setTitle('Certificate tool');
  const q = new URLSearchParams(location.search).get('for');
  try {
    d.value = await api(`/api/tools/certificates${q ? '?for=' + encodeURIComponent(q) : ''}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.assign('/login'); return; }
    if (e instanceof ApiError && e.status === 404) { missing.value = true; return; }
    throw e;
  }
});

async function save(): Promise<void> {
  const form = formEl.value;
  if (!form || saving.value) return;
  const type = (form.querySelector<HTMLInputElement>('[data-ctool-type]:checked') || { value: 'certificate' }).value;
  const svg = form.querySelector<HTMLTextAreaElement>('[data-recog-svg]');
  if (type === 'certificate' && svg && !svg.value.trim()) return;
  const opt = form.querySelector<HTMLSelectElement>('[data-ctool-for]')?.selectedOptions[0];
  if (!opt || !opt.dataset.api) return;
  const body: Record<string, string> = {};
  for (const [k, v] of new FormData(form).entries()) if (typeof v === 'string' && k !== '_csrf' && k !== 'for') body[k] = v;
  saving.value = true;
  try {
    const r = await api(opt.dataset.api, { method: 'POST', body });
    if (r.ok === false) { say('error', r.danger ? t(r.danger.text, r.danger.params || {}) : t('Something Went Wrong')); return; }
    if (r.success) say('success', t(r.success.text, r.success.params || {}));
    await router.push(opt.dataset.base || r.go || '/tools/certificates');
  } catch (e) {
    say('error', e instanceof ApiError ? t(e.message) : String(e));
  } finally {
    saving.value = false;
  }
}
function follow(e: MouseEvent): void {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/"]:not([target])');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  void router.push(a.getAttribute('href') || '/');
}
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="d" class="page-body" @click="follow">
  <div class="container-xl z-ctool">
    <div class="d-flex align-items-center gap-2 mb-3">
      <h2 class="m-0"><i class="ti ti-certificate me-2 text-yellow"></i>{{ t('Certificate tool') }}</h2>
      <span class="badge bg-purple-lt">{{ t('Beta') }}</span>
    </div>

    <div v-if="!d.places.length" class="empty py-5">
      <div class="empty-img"><SpotArt kind="medal" /></div>
      <p class="empty-title">{{ t('Nothing to make designs for') }}</p>
      <p class="empty-subtitle text-secondary">{{ t('You can make designs for events, editions and series you organize.') }}</p>
    </div>
    <template v-else>
    <div class="row g-3">
      <div class="col-lg-5">
        <form ref="formEl" method="post" :action="cur.base" class="card z-recog-form" data-recog-form data-cert-tool data-no-busy @submit.prevent="save">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <div class="card-body d-grid gap-2">
            <div class="input-icon z-ctool-pick">
              <span class="input-icon-addon"><i class="ti" :class="'ti-' + GROUP_ICON[cur.group]" data-ctool-find-icon></i></span>
              <input class="form-control" :value="cur.label" :placeholder="t('Find an event, edition or series')" :aria-label="t('Find an event, edition or series')" :title="t('Find an event, edition or series')" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="ctool-list" data-ctool-find>
              <div id="ctool-list" class="z-ctool-list" role="listbox" hidden data-ctool-list :data-none="t('Nothing found')"></div>
            </div>
            <select class="form-select" name="for" data-ctool-for :aria-label="t('For')" required hidden>
              <optgroup v-for="[g, items] in groupsWith" :key="g" :label="t(GROUP_NAME[g])">
                <option v-for="p in items" :key="p.value" :value="p.value" :data-base="p.base" :data-api="p.api" :data-icon="GROUP_ICON[p.group]" :data-group="t(GROUP_NAME[p.group])" :selected="cur.value === p.value">{{ p.label }}</option>
              </optgroup>
            </select>
            <div class="btn-group w-100" role="group">
              <input id="ct-cert" type="radio" class="btn-check" name="type" value="certificate" checked data-ctool-type>
              <label class="btn" for="ct-cert"><i class="ti ti-certificate me-1"></i>{{ t('Certificate') }}</label>
              <input id="ct-medal" type="radio" class="btn-check" name="type" value="medal" data-ctool-type>
              <label class="btn" for="ct-medal"><i class="ti ti-medal me-1"></i>{{ t('Wiki medal') }}</label>
            </div>
            <div class="row g-2">
              <div class="col-7"><input class="form-control" name="name" maxlength="200" required :placeholder="t('Name, e.g. Winner')" :aria-label="t('Name')"></div>
              <div class="col-5">
                <select class="form-select" name="audience" data-recog-aud :aria-label="t('For')">
                  <option v-for="(l, k) in AUD" :key="k" :value="k">{{ t(l) }}</option>
                </select>
              </div>
              <div class="col-4" data-recog-when="participant,winner"><input class="form-control" type="number" min="0" name="minAccepted" value="0" :title="t('Accepted entries at least (0: the event’s minimum)')" :aria-label="t('Accepted entries at least')"></div>
              <div class="col-4" data-recog-when="winner"><input class="form-control" type="number" min="1" name="maxRank" value="3" :title="t('Places 1 to this')" :aria-label="t('Places 1 to this')"></div>
              <div class="col-4" data-recog-when="reviewer"><input class="form-control" type="number" min="1" name="minReviews" value="1" :title="t('Reviews at least')" :aria-label="t('Reviews at least')"></div>
              <div class="col-4"><input class="form-control" type="number" name="sort" value="0" :title="t('Order (smaller first)')" :aria-label="t('Order')"></div>
            </div>
            <div data-ctool-when="certificate">
              <div class="input-group">
                <input class="form-control" type="file" accept=".svg,image/svg+xml" data-recog-file aria-label="SVG">
                <button class="btn" type="button" data-ctool-code :title="t('Edit the SVG code')" :aria-label="t('Edit the SVG code')" aria-pressed="false"><i class="ti ti-code"></i></button>
              </div>
              <textarea class="form-control font-monospace mt-2 z-ctool-code" name="body" rows="8" hidden data-recog-svg spellcheck="false" placeholder="<svg …>"></textarea>
              <div class="form-hint">{{ t('No file: the built-in design is shown. You can also drop an SVG on the preview.') }}</div>
            </div>
            <div data-ctool-when="medal" hidden>
              <textarea class="form-control font-monospace" name="body" rows="6" disabled data-ctool-wiki placeholder="{{subst:Barnstar|1={{NAME}}, {{ACCEPTED_ARTICLES}} … {{EVENT}}}}"></textarea>
              <div class="form-hint"><i class="ti ti-send me-1"></i>{{ t('Save it, then post the medals from the event’s Recognition page once the certificates are published. Each goes to the person’s talk page from your account.') }}</div>
            </div>
            <div class="d-flex gap-2 align-items-center">
              <button class="btn btn-primary" :class="{ 'btn-loading': saving }" type="submit" data-ctool-save><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
              <a class="btn btn-ghost-secondary ms-auto" :href="cur.base" data-ctool-open><i class="ti ti-award me-1"></i>{{ t('Recognition') }}<i class="ti ti-arrow-right ms-1"></i></a>
            </div>
          </div>
        </form>
      </div>
      <div class="col-lg-7">
        <div class="card z-ctool-preview">
          <div class="card-header py-2"><i class="ti ti-eye me-2 text-secondary"></i><span class="text-secondary small">{{ t('Preview, with your name and sample numbers') }}</span><span class="spinner-border spinner-border-sm ms-auto" hidden data-ctool-busy></span><span class="ms-2 d-flex gap-1"><button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" data-ctool-dl="svg" :title="t('Download as SVG')" :aria-label="t('Download as SVG')"><i class="ti ti-file-vector"></i></button><button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" data-ctool-dl="png" :title="t('Download as PNG')" :aria-label="t('Download as PNG')"><i class="ti ti-photo-down"></i></button></span><button type="button" class="btn btn-sm btn-icon btn-ghost-secondary ms-1" data-ctool-refresh :title="t('Refresh')" :aria-label="t('Refresh')"><i class="ti ti-refresh"></i></button></div>
          <div class="card-body p-2 z-ctool-drop" data-ctool-drop :data-drop-text="t('Drop the SVG here')">
            <img class="z-ctool-img" :alt="t('Preview')" data-ctool-img>
            <pre class="z-ctool-wiki" hidden data-ctool-text></pre>
            <div class="z-ctool-wikihtml z-mass-preview" hidden data-ctool-html></div>
            <div class="alert alert-danger m-0" hidden data-ctool-err :data-need="t('Choose an SVG file.')" :data-broken="t('This SVG could not be read')" :data-big="t('The file is too large (at most 3 MB).')"></div>
          </div>
        </div>
      </div>
    </div>

    <template v-if="made.length">
    <h3 class="mt-4 mb-2">{{ t('With designs') }} <span class="text-secondary fw-normal">{{ num(made.length) }}</span></h3>
    <div class="z-ctool-places">
      <a v-for="p in made" :key="p.value" class="z-ctool-place" :href="p.base">
        <i class="ti text-secondary" :class="'ti-' + GROUP_ICON[p.group]"></i>
        <span class="text-truncate">{{ p.label }}</span>
        <span class="ms-auto d-flex gap-2 text-secondary small flex-shrink-0">
          <span :title="t('Certificate')"><i class="ti ti-certificate"></i> {{ num(p.certificates) }}</span>
          <span :title="t('Wiki medal')"><i class="ti ti-medal"></i> {{ num(p.medals) }}</span>
        </span>
      </a>
    </div>
    </template>
    <div class="mt-4 z-ctool-ph">
      <div v-for="(keys, g) in d.groups" :key="g" class="z-ctool-phrow"><i class="ti" :class="'ti-' + G_ICON[g]" :title="t(G_NAME[g])" :aria-label="t(G_NAME[g])"></i><button v-for="p in keys" :key="p" type="button" class="badge bg-secondary-lt border-0" :data-copy="ph(p)" :data-ctool-ph="ph(p)" :title="t('Copy')" v-text="ph(p)"></button></div>
      <details class="z-ctool-help">
        <summary><i class="ti ti-wand me-1"></i>{{ t('Filters, conditions and pictures') }}</summary>
        <div class="z-ctool-phrow"><i class="ti ti-filter" :title="t('Filters')"></i><button v-for="f in d.filters" :key="f" type="button" class="badge bg-secondary-lt border-0" :data-copy="'|' + f" :data-ctool-ph="'|' + f" :title="t('Copy')">{{ '|' + f }}</button></div>
        <div class="z-ctool-phrow"><i class="ti ti-sparkles" :title="t('Examples')"></i><button v-for="f in EXAMPLES" :key="f" type="button" class="badge bg-secondary-lt border-0" :data-copy="f" :data-ctool-ph="f" :title="t('Copy')">{{ f }}</button></div>
        <div class="z-ctool-phrow"><i class="ti ti-git-branch" :title="t('Conditions')"></i><button v-for="f in CONDS" :key="f" type="button" class="badge bg-secondary-lt border-0" :data-copy="f" :data-ctool-ph="f" :title="t('Copy')">{{ f }}</button></div>
        <div class="z-ctool-phrow"><i class="ti ti-photo" :title="t('Pictures')"></i><button v-for="f in PICS" :key="f" type="button" class="badge bg-secondary-lt border-0" :data-copy="f" :data-ctool-ph="f" :title="t('A shape with this id becomes the picture')">{{ f }}</button></div>
      </details>
    </div>
    </template>
  </div>
</div>
</template>
