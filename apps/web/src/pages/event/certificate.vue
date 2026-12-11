<!-- One's own certificate in an event: the certificate as an image (its SVG from /api/events/:id/certificate.svg),
     Download as a PDF made in the browser (A4, print quality, so Bangla shows exactly as on screen), PNG,
     SVG, Print and Check, the person's other certificates in the event, and Back. With no certificate
     yet the event page says why. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);

const contest = computed(() => props.event.contest as Any);
const base = computed(() => props.event.base as string);
const d = ref<Any | null>(null);
const img = ref<HTMLImageElement | null>(null);

const kindName: Record<string, string> = { p: 'Participant', j: 'Reviewer', o: 'Organizer', s: 'Sessions' };
const kindIcon: Record<string, string> = { p: 'award', j: 'gavel', o: 'flag', s: 'school' };
function linkFor(k: string): string {
  const uq = d.value && d.value.forUser ? 'user=' + encodeURIComponent(d.value.forUser) : '';
  const q = [({ j: 'as=reviewer', o: 'as=organizer' } as Record<string, string>)[k], uq].filter(Boolean).join('&');
  return (k === 's' ? '/sessions/certificate' : '/certificate') + (q ? '?' + q : '');
}
const svgHref = computed(() => (d.value ? `${d.value.src}${d.value.src.includes('?') ? '&' : '?'}download=1` : ''));

// ---- Downloads, drawn in the browser: the SVG at print quality, saved as a PDF (A4, one page) or a PNG.
const WIDTH = 3508; // A4 at 300 dpi
function draw(): Promise<HTMLCanvasElement> {
  return new Promise((ok, fail) => {
    const el = img.value;
    if (!el) { fail(new Error('no image')); return; }
    const go = () => {
      const w = el.naturalWidth || 1123;
      const h = el.naturalHeight || 794;
      const c = document.createElement('canvas');
      c.width = WIDTH;
      c.height = Math.round((WIDTH * h) / w);
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      try { g.drawImage(el, 0, 0, c.width, c.height); ok(c); } catch (e) { fail(e); }
    };
    if (el.complete && el.naturalWidth) go();
    else { el.addEventListener('load', go, { once: true }); el.addEventListener('error', fail, { once: true }); }
  });
}
function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// A PDF with one page the size of the certificate (A4 wide side 842 pt) showing one JPEG.
function pdf(jpeg: Uint8Array, pxW: number, pxH: number): Blob {
  const W = 842;
  const H = Math.round(((W * pxH) / pxW) * 100) / 100;
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const add = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n: number, body: () => void) => { offsets[n] = len; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { add(`<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); add(jpeg); add('\nendstream'); });
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(5, () => add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len;
  add(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => String(offsets[n]).padStart(10, '0') + ' 00000 n \n').join('')}`);
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}
const busy = ref('');
async function run(kind: 'pdf' | 'png') {
  if (busy.value) return;
  busy.value = kind;
  try {
    const c = await draw();
    const name = `certificate-${d.value.certId}`;
    if (kind === 'png') {
      await new Promise<void>((ok) => c.toBlob((b) => { if (b) save(b, name + '.png'); ok(); }, 'image/png'));
    } else {
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
      const jpeg = new Uint8Array(await blob!.arrayBuffer());
      save(pdf(jpeg, c.width, c.height), name + '.pdf');
    }
  } catch {
    // The browser would not draw it (very old ones): fall back to its own print to PDF.
    window.print();
  } finally {
    busy.value = '';
  }
}

const msg = (m: Any) => (typeof m === 'string' ? t(m) : m ? t(m.text, m.params || {}) : '');
onMounted(async () => {
  setTitle(`Certificate — ${contest.value.title}`);
  const q = new URLSearchParams();
  for (const k of ['as', 'user']) if (typeof route.query[k] === 'string') q.set(k, route.query[k] as string);
  if (props.event.wikiScope) q.set('scope', props.event.wikiScope.code);
  q.set('back', route.fullPath);
  let data: Any;
  try {
    data = await api(`/api/events/${contest.value.id}/certificate?${q}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { window.location.href = '/login'; return; }
    say('error', e instanceof ApiError ? t(e.message) : t('Could not load.'));
    return;
  }
  if (data.redirect) {
    if (data.warning) say('warn', msg(data.warning));
    router.replace(data.redirect);
    return;
  }
  d.value = data;
});
</script>

<template>
  <template v-if="d">
  <div class="cert-wrap">
    <img ref="img" class="cert-img" :src="d.src" :alt="`${t('Certificate')} — ${d.person.username} — ${contest.title}`" data-cert-img>
  </div>
  <div class="cert-bar d-print-none">
    <button class="btn btn-primary" type="button" data-cert-pdf :disabled="!!busy" @click="run('pdf')"><span v-if="busy === 'pdf'" class="spinner-border spinner-border-sm me-1"></span><i class="ti ti-file-type-pdf me-1"></i>{{ t('Download') }}</button>
    <div class="dropdown">
      <button class="btn btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots"></i></button>
      <div class="dropdown-menu">
        <button type="button" class="dropdown-item" data-cert-png :disabled="!!busy" @click="run('png')"><i class="ti ti-photo me-2"></i>PNG</button>
        <a class="dropdown-item" :href="svgHref"><i class="ti ti-vector me-2"></i>SVG</a>
        <button type="button" class="dropdown-item" data-print><i class="ti ti-printer me-2"></i>{{ t('Print') }}</button>
        <a class="dropdown-item" :href="d.verify" target="_blank" rel="noopener"><i class="ti ti-rosette-discount-check me-2"></i>{{ t('Check a certificate') }}</a>
      </div>
    </div>
      <RouterLink v-for="k in d.others" :key="k" class="btn" :to="base + linkFor(k)" :title="t(kindName[k])"><i :class="`ti ti-${kindIcon[k]} me-1`"></i>{{ t(kindName[k]) }}</RouterLink>
    <RouterLink class="btn btn-ghost-secondary" :to="base + (d.kind === 's' ? '/sessions' : '')" :title="t('Back')" :aria-label="t('Back')"><i class="ti ti-arrow-left"></i></RouterLink>
    <span class="cert-id w-100 text-center"><i class="ti ti-qrcode me-1"></i><code>{{ d.certId }}</code></span>
  </div>
  </template>
</template>

<style>
.cert-wrap { max-width: 1100px; margin: 1.5rem auto 1rem; padding: 0 1rem; }
.cert-img { display: block; width: 100%; height: auto; background: #fff; border-radius: 6px; box-shadow: 0 10px 40px -12px rgba(28, 28, 28, .35); }
.cert-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .5rem; margin: 1.25rem auto 2rem; padding: 0 1rem; }
.cert-id { font-size: .8rem; color: var(--zury-secondary); }
@page { size: A4 landscape; margin: 0; }
/* Printed: the certificate alone (the site's frame around it stays off the page). */
@media print {
  body:has(.cert-wrap) { background: #fff; }
  body:has(.cert-wrap) * { visibility: hidden; }
  .cert-wrap, .cert-wrap * { visibility: visible; }
  .cert-wrap { position: absolute; top: 0; left: 0; max-width: none; margin: 0; padding: 0; }
  .cert-img { box-shadow: none; border-radius: 0; width: 100vw; }
}
</style>
