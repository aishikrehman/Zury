// @ts-nocheck -- kept as plain JavaScript.
// Every certificate of an event at once, made in the browser (Bangla and other scripts drawn as on
// screen): one PDF with a page each, or a zip of PDFs, SVGs or PNGs. No library: the PDF and the
// zip (stored, not compressed: the pictures are compressed already) are short to write.
// Set up once (certBulkInit): a click on [data-cert-bulk-as] inside [data-cert-bulk data-src=<list address>] makes the files.
export function certBulkInit(): void {
  const WIDTH = 2480; // A4 wide side at 210 dpi: sharp in print, still light for many pages
  const enc = new TextEncoder();

  function picture(svgText) {
    return new Promise((ok, fail) => {
      const img = new Image();
      // A data: address (the site's rules allow those for pictures, not blob: ones).
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = WIDTH;
        c.height = Math.round((WIDTH * (img.naturalHeight || 794)) / (img.naturalWidth || 1123));
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        
        ok(c);
      };
      img.onerror = () => {  fail(new Error('svg')); };
      img.src = url;
    });
  }
  const blobOf = (c, type, q) => new Promise((ok) => c.toBlob(ok, type, q));
  const bytes = async (b) => new Uint8Array(await b.arrayBuffer());

  // A PDF with one page per JPEG (each page the certificate's shape, 842 pt wide).
  function pdf(pages) {
    const parts = []; const offsets = []; let len = 0;
    const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offsets[n] = len; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
    const n = pages.length;
    add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => add(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${n} >>`));
    pages.forEach((p, i) => {
      const o = 3 + i * 3; const W = 842; const H = Math.round(((W * p.h) / p.w) * 100) / 100;
      obj(o, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${o + 1} 0 R >> >> /Contents ${o + 2} 0 R >>`));
      obj(o + 1, () => { add(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`); add(p.jpeg); add('\nendstream'); });
      const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      obj(o + 2, () => add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    });
    const size = 3 + n * 3; const xref = len;
    add(`xref\n0 ${size}\n0000000000 65535 f \n`);
    for (let k = 1; k < size; k += 1) add(String(offsets[k]).padStart(10, '0') + ' 00000 n \n');
    add(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  // A zip of files, stored as they are.
  const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i += 1) { let c = i; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files) {
    const parts = []; const central = []; let off = 0;
    const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
    const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    const d = new Date(); const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1); const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name); const crc = crc32(f.data); const n = f.data.length;
      const head = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(time), ...u16(date), ...u32(crc), ...u32(n), ...u32(n), ...u16(name.length), ...u16(0)];
      parts.push(new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...head]), name, f.data);
      central.push(new Uint8Array([0x50, 0x4b, 0x01, 0x02, ...u16(20), ...head, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
      off += 30 + name.length + n;
    }
    const size = central.reduce((s, b) => s + b.length, 0);
    return new Blob([...parts, ...central, new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(off), 0, 0])], { type: 'application/zip' });
  }

  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  async function run(btn, how) {
    const box = btn.closest('[data-cert-bulk]');
    const state = box.querySelector('[data-cert-bulk-state]');
    const toggle = box.querySelector('.dropdown-toggle');
    if (box.dataset.busy) return;
    box.dataset.busy = '1'; toggle.disabled = true;
    const say = (s) => { state.hidden = false; state.textContent = s; };
    try {
      const list = await (await fetch(box.dataset.src, { credentials: 'same-origin' })).json();
      if (!list.length) { say(box.dataset.none || '0'); return; }
      const NUM = new Intl.NumberFormat(document.documentElement.dataset.locale || document.documentElement.lang || undefined);
      const pages = []; const files = [];
      for (let i = 0; i < list.length; i += 1) {
        const c = list[i];
        say(`${NUM.format(i + 1)} / ${NUM.format(list.length)}`);
        const svg = await (await fetch(`${box.dataset.src}/${c.id}.svg`, { credentials: 'same-origin' })).text();
        const name = (c.file || `certificate-${c.id}`).slice(0, 80);
        if (how === 'svg') { files.push({ name: `${name}.svg`, data: enc.encode(svg) }); continue; }
        const canvas = await picture(svg);
        if (how === 'png') { files.push({ name: `${name}.png`, data: await bytes(await blobOf(canvas, 'image/png')) }); continue; }
        const page = { w: canvas.width, h: canvas.height, jpeg: await bytes(await blobOf(canvas, 'image/jpeg', 0.9)) };
        if (how === 'pdf') pages.push(page);
        else files.push({ name: `${name}.pdf`, data: await bytes(pdf([page])) });
      }
      const base = box.dataset.name || 'certificates';
      if (how === 'pdf') save(pdf(pages), `${base}.pdf`);
      else save(zip(files), `${base}-${how === 'pdfs' ? 'pdf' : how}.zip`);
      say('✓ ' + NUM.format(list.length));
    } catch (e) {
      say(box.dataset.fail || '×');
    } finally {
      delete box.dataset.busy; toggle.disabled = false;
    }
  }

  if (window.zuryCertBulk) return;
  window.zuryCertBulk = true;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-cert-bulk-as]');
    if (b) run(b, b.dataset.certBulkAs);
  });
}
