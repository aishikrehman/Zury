// Certificate tool the form's target decides where it saves; every change
// redraws the preview, and so does the ↻ button. Set up once per form ([data-cert-tool]), whenever one appears.
// The preview is drawn by POST /tools/certificates/preview.
const escH = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export function initCertTool(form: HTMLFormElement): void {
  if (form.dataset.ready) return;
  form.dataset.ready = '1';
  const img = document.querySelector<HTMLImageElement>('[data-ctool-img]');
  const text = document.querySelector<HTMLElement>('[data-ctool-text]');
  const err = document.querySelector<HTMLElement>('[data-ctool-err]');
  const busy = document.querySelector<HTMLElement>('[data-ctool-busy]');
  const open = form.querySelector<HTMLAnchorElement>('[data-ctool-open]');
  const svgBox = form.querySelector<HTMLTextAreaElement>('[data-recog-svg]');
  const wiki = form.querySelector<HTMLTextAreaElement>('[data-ctool-wiki]');
  const forSel = form.querySelector<HTMLSelectElement>('[data-ctool-for]');
  if (!img || !text || !err || !busy || !svgBox || !wiki || !forSel) return;
  const field = (k: string): string => { const f = form.elements.namedItem(k) as HTMLInputElement | null; return (f && f.value) || ''; };
  const type = (): string => (form.querySelector<HTMLInputElement>('[data-ctool-type]:checked') || { value: '' }).value || 'certificate';
  const fail = (msg: string): void => { err.hidden = false; err.textContent = msg; };
  let timer = 0;
  let n = 0;
  const target = (): void => {
    const opt = forSel.selectedOptions[0];
    if (!opt) return;
    form.action = opt.dataset.base || '';
    if (open) open.href = opt.dataset.base || '';
  };
  const mode = (): void => {
    const ty = type();
    form.querySelectorAll<HTMLElement>('[data-ctool-when]').forEach((el) => { el.hidden = el.dataset.ctoolWhen !== ty; });
    svgBox.disabled = ty !== 'certificate';
    wiki.disabled = ty !== 'medal';
  };
  const draw = async (): Promise<void> => {
    const id = ++n;
    const ty = type();
    const fd = new URLSearchParams();
    ['_csrf', 'for', 'audience'].forEach((k) => fd.set(k, field(k)));
    fd.set('type', ty);
    fd.set('body', ty === 'medal' ? wiki.value : svgBox.value);
    busy.hidden = false;
    try {
      const res = await fetch('/api/tools/certificates/preview', { method: 'POST', body: fd, headers: { 'x-csrf-token': fd.get('_csrf') || '' }, credentials: 'same-origin' });
      if (id !== n) return;
      const body = await res.text();
      err.hidden = res.ok;
      if (!res.ok) { err.textContent = body.slice(0, 300); return; }
      img.hidden = ty !== 'certificate';
      text.hidden = ty !== 'medal';
      if (ty === 'medal') text.textContent = body;
      else {
        // A file that does not parse would only show a broken image: say why instead.
        const bad = new DOMParser().parseFromString(body, 'image/svg+xml').querySelector('parsererror');
        if (bad) { fail((err.dataset.broken || 'SVG') + ' — ' + (bad.textContent || '').trim().split(/\n/).slice(0, 2).join(' ').slice(0, 220)); img.hidden = true; return; }
        img.onerror = () => fail(err.dataset.broken || 'SVG');
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(body);
      }
    } catch (e) {
      if (id === n) fail(String((e as Error).message || e));
    } finally {
      if (id === n) busy.hidden = true;
    }
  };
  const soon = (): void => { clearTimeout(timer); timer = window.setTimeout(() => void draw(), 350); };
  form.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.matches('[data-ctool-for]')) target();
    if (t.matches('[data-ctool-type]')) mode();
    if (t.matches('[data-recog-file]')) {
      const file = t.files && t.files[0];
      if (file && file.size > 3 * 1024 * 1024) { fail(err.dataset.big || '3 MB'); return; }
      if (file) void file.text().then((s) => { svgBox.value = s; void draw(); });
      return;
    }
    soon();
  });
  form.addEventListener('input', (e) => { if (e.target === wiki) soon(); });
  // The place: typed into an empty box (the current one shows faintly), picked from Zury's own list.
  const find = form.querySelector<HTMLInputElement>('[data-ctool-find]');
  const list = form.querySelector<HTMLElement>('[data-ctool-list]');
  if (find && list) {
    const all = [...forSel.options].map((o) => ({ value: o.value, label: (o.textContent || '').trim(), group: o.dataset.group || '', icon: o.dataset.icon || 'calendar-event' }));
    type Place = (typeof all)[number];
    let shown: Place[] = []; let at = -1;
    const close = (): void => { list.hidden = true; find.setAttribute('aria-expanded', 'false'); at = -1; };
    const mark = (): void => list.querySelectorAll<HTMLElement>('[role="option"]').forEach((el, i) => { el.classList.toggle('is-at', i === at); el.setAttribute('aria-selected', String(i === at)); if (i === at) el.scrollIntoView({ block: 'nearest' }); });
    const curLabel = (): string => (forSel.selectedOptions[0] && (forSel.selectedOptions[0].textContent || '').trim()) || '';
    const openList = (): void => {
      const q = find.value.trim().toLowerCase();
      shown = (q && q !== curLabel().toLowerCase() ? all.filter((p) => p.label.toLowerCase().includes(q)) : all).slice(0, 60);
      at = shown.length ? 0 : -1;
      list.innerHTML = shown.length
        ? shown.map((p, i) => `<div class="z-ctool-opt${p.value === forSel.value ? ' is-cur' : ''}" role="option" id="ctool-opt-${i}" data-i="${i}"><i class="ti ti-${escH(p.icon)}"></i><span class="text-truncate">${escH(p.label)}</span><small>${escH(p.group)}</small></div>`).join('')
        : `<div class="z-ctool-none">${escH(list.dataset.none || '')}</div>`;
      list.hidden = false;
      find.setAttribute('aria-expanded', 'true');
      mark();
    };
    const pick = (p: Place | undefined): void => {
      if (!p) return;
      const changed = forSel.value !== p.value;
      forSel.value = p.value;
      find.value = p.label;
      find.blur();
      const icon = form.querySelector('[data-ctool-find-icon]'); if (icon) icon.className = 'ti ti-' + p.icon;
      close();
      if (!changed) return;
      target();
      soon();
    };
    find.addEventListener('focus', () => { openList(); setTimeout(() => find.select(), 0); });
    find.addEventListener('mouseup', (e) => { if (find.selectionStart === 0 && find.selectionEnd === find.value.length) e.preventDefault(); });
    find.addEventListener('input', openList);
    find.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) { openList(); return; } if (shown.length) { at = (at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && at >= 0) pick(shown[at]); }
      else if (e.key === 'Escape') { find.blur(); }
    });
    // mousedown: picked before the box loses focus.
    list.addEventListener('mousedown', (e) => { const el = (e.target as Element).closest<HTMLElement>('[data-i]'); if (!el) return; e.preventDefault(); pick(shown[Number(el.dataset.i)]); });
    // Leaving the box: back to the chosen place's name.
    find.addEventListener('blur', () => { find.value = curLabel(); close(); });
  }
  // The SVG code itself, to edit by hand.
  const codeBtn = form.querySelector<HTMLElement>('[data-ctool-code]');
  if (codeBtn) codeBtn.addEventListener('click', () => {
    const show = svgBox.hidden;
    svgBox.hidden = !show;
    codeBtn.setAttribute('aria-pressed', String(show));
    codeBtn.classList.toggle('active', show);
    if (show && !svgBox.value.trim() && img.src.startsWith('data:image/svg+xml')) svgBox.value = decodeURIComponent(img.src.split(',').slice(1).join(','));
    if (show) svgBox.focus();
  });
  svgBox.addEventListener('input', soon);
  // An SVG dropped on the preview.
  const drop = document.querySelector<HTMLElement>('[data-ctool-drop]');
  if (drop) {
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('is-over');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      if (file.size > 3 * 1024 * 1024) { fail(err.dataset.big || '3 MB'); return; }
      const certRadio = form.querySelector<HTMLInputElement>('[data-ctool-type][value="certificate"]');
      if (certRadio && !certRadio.checked) { certRadio.checked = true; mode(); }
      void file.text().then((s) => { svgBox.value = s; void draw(); });
    });
  }
  // The preview as a file: SVG as it is, or PNG drawn at print size (A4 at 300 dpi).
  const fileName = (): string => (field('name').trim() || 'certificate').replace(/[/:*?"<>|]+/g, '-').slice(0, 80);
  const saveAs = (blob: Blob, ext: string): void => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName() + '.' + ext; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  document.querySelectorAll<HTMLElement>('[data-ctool-dl]').forEach((b) => b.addEventListener('click', () => {
    if (type() === 'medal') { saveAs(new Blob([text.textContent || ''], { type: 'text/plain;charset=utf-8' }), 'txt'); return; }
    if (!img.src.startsWith('data:image/svg+xml')) return;
    const svg = decodeURIComponent(img.src.split(',').slice(1).join(','));
    if (b.dataset.ctoolDl === 'svg') { saveAs(new Blob([svg], { type: 'image/svg+xml' }), 'svg'); return; }
    const pic = new Image();
    pic.onload = () => {
      const w = 3508; const h = Math.round(w * (pic.naturalHeight || 210) / (pic.naturalWidth || 297));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d');
      if (!g) return;
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(pic, 0, 0, w, h);
      c.toBlob((bl) => { if (bl) saveAs(bl, 'png'); }, 'image/png');
    };
    pic.src = img.src;
  }));
  // A placeholder goes into the medal text where the cursor is; for a certificate it is copied.
  document.querySelectorAll<HTMLElement>('[data-ctool-ph]').forEach((b) => b.addEventListener('click', (e) => {
    const box = type() === 'medal' ? wiki : (!svgBox.hidden ? svgBox : null);
    if (!box) return;
    e.stopImmediatePropagation();
    const s = box.selectionStart == null ? box.value.length : box.selectionStart;
    box.setRangeText(b.dataset.ctoolPh || '', s, box.selectionEnd == null ? s : box.selectionEnd, 'end');
    box.focus();
    box.dispatchEvent(new Event('input', { bubbles: true }));
    soon();
  }, true));
  // Choosing the same file again still redraws.
  form.querySelectorAll<HTMLInputElement>('[data-recog-file]').forEach((f) => f.addEventListener('click', () => { f.value = ''; }));
  form.addEventListener('submit', (e) => {
    if (type() === 'certificate' && !svgBox.value.trim()) { e.preventDefault(); form.querySelector<HTMLElement>('[data-recog-file]')?.focus(); fail(err.dataset.need || 'SVG'); }
  });
  target();
  mode();
  void draw();
  document.querySelector('[data-ctool-refresh]')?.addEventListener('click', () => void draw());
  // Typing in the medal's wikitext or any field: redraw a moment later.
  form.addEventListener('input', (e) => { const t = e.target as Element; if (t !== wiki && t.matches('input:not([type=file]), textarea')) soon(); });
}
