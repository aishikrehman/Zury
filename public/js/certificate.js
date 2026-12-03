// Certificate downloads, made in the browser: the certificate (an SVG) is drawn at print quality
// and saved as a PDF (A4, one page) or a PNG. Drawing it in the browser keeps Bangla and other
// scripts exactly as they look on screen. No library: a one-page PDF with one JPEG is short to write.
(function () {
  const img = document.querySelector('[data-cert-img]');
  if (!img) return;
  const WIDTH = 3508; // A4 at 300 dpi

  function draw() {
    return new Promise((ok, fail) => {
      const go = () => {
        const w = img.naturalWidth || 1123;
        const h = img.naturalHeight || 794;
        const c = document.createElement('canvas');
        c.width = WIDTH;
        c.height = Math.round((WIDTH * h) / w);
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        try {
          g.drawImage(img, 0, 0, c.width, c.height);
          ok(c);
        } catch (e) {
          fail(e);
        }
      };
      if (img.complete && img.naturalWidth) go();
      else {
        img.addEventListener('load', go, { once: true });
        img.addEventListener('error', fail, { once: true });
      }
    });
  }

  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // A PDF with one page the size of the certificate (A4 wide side 842 pt) showing one JPEG.
  function pdf(jpeg, pxW, pxH) {
    const W = 842;
    const H = Math.round((W * pxH) / pxW * 100) / 100;
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let len = 0;
    const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offsets[n] = len; add(`${n} 0 obj\n`); body(); add('\nendobj\n'); };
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
    return new Blob(parts, { type: 'application/pdf' });
  }

  async function run(btn, kind) {
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.insertAdjacentHTML('afterbegin', '<span class="spinner-border spinner-border-sm me-1"></span>');
    try {
      const c = await draw();
      const name = btn.dataset.name || 'certificate';
      if (kind === 'png') {
        c.toBlob((b) => save(b, name + '.png'), 'image/png');
      } else {
        const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
        const jpeg = new Uint8Array(await blob.arrayBuffer());
        save(pdf(jpeg, c.width, c.height), name + '.pdf');
      }
    } catch (e) {
      // The browser would not draw it (very old ones): fall back to its own print to PDF.
      window.print();
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }

  document.addEventListener('click', (e) => {
    const p = e.target.closest('[data-cert-pdf]');
    if (p) return run(p, 'pdf');
    const g = e.target.closest('[data-cert-png]');
    if (g) return run(g, 'png');
  });
})();
