// A map of photos (Wikimedia Maps tiles, web Mercator): fits the pins,
// wheel or buttons zoom, drag moves; a pin shows the photo with links to open it or see it large.
// Set up once per [data-map] element (data-points: [{ a: lat, o: lon, t: title, u: page, v: large, th: thumb, s }]).
interface Point { a: number; o: number; t?: string; u?: string; v?: string; th?: string; s?: string }

const esc = (s: unknown): string => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export function initPhotoMap(el: HTMLElement): void {
  let pts: Point[] = []; try { pts = JSON.parse(el.dataset.points || '[]'); } catch { pts = []; }
  const T = 256;
  const px = (lat: number, lon: number, z: number): [number, number] => { const n = T * 2 ** z; const s = Math.sin(lat * Math.PI / 180); return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
  const tiles = document.createElement('div'); tiles.className = 'z-map-tiles';
  const pins = document.createElement('div'); pins.className = 'z-map-pins';
  const card = document.createElement('div'); card.className = 'z-map-card'; card.hidden = true;
  const zoomBox = document.createElement('div'); zoomBox.className = 'z-map-zoom';
  zoomBox.innerHTML = '<button type="button" data-z="1" aria-label="+">+</button><button type="button" data-z="-1" aria-label="−">−</button>';
  el.append(tiles, pins, card, zoomBox);
  let z = 2; let cx = 0; let cy = 0; // the map's centre, in pixels at zoom z
  const fit = (): void => {
    const w = el.clientWidth; const h = el.clientHeight;
    if (!pts.length) { z = 2; [cx, cy] = px(23.7, 90.4, z); return; }
    for (z = 17; z > 1; z -= 1) {
      const xy = pts.map((p) => px(p.a, p.o, z));
      const xs = xy.map((q) => q[0]); const ys = xy.map((q) => q[1]);
      if (Math.max(...xs) - Math.min(...xs) < w - 80 && Math.max(...ys) - Math.min(...ys) < h - 80) { cx = (Math.max(...xs) + Math.min(...xs)) / 2; cy = (Math.max(...ys) + Math.min(...ys)) / 2; return; }
    }
    const xy = pts.map((p) => px(p.a, p.o, z)); cx = xy.reduce((a, q) => a + q[0], 0) / xy.length; cy = xy.reduce((a, q) => a + q[1], 0) / xy.length;
  };
  const draw = (): void => {
    const w = el.clientWidth; const h = el.clientHeight; const n = 2 ** z;
    const x0 = cx - w / 2; const y0 = cy - h / 2;
    const html: string[] = [];
    for (let ty = Math.floor(y0 / T); ty <= Math.floor((y0 + h) / T); ty += 1) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(x0 / T); tx <= Math.floor((x0 + w) / T); tx += 1) {
        const wx = ((tx % n) + n) % n;
        html.push('<img alt="" draggable="false" src="https://maps.wikimedia.org/osm-intl/' + z + '/' + wx + '/' + ty + '.png" style="left:' + (tx * T - x0) + 'px;top:' + (ty * T - y0) + 'px">');
      }
    }
    tiles.innerHTML = html.join('');
    pins.innerHTML = '';
    pts.forEach((p, i) => {
      const [x, y] = px(p.a, p.o, z);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'z-map-pin is-' + (p.s || ''); b.dataset.i = String(i); b.title = p.t || '';
      b.style.left = (x - x0) + 'px'; b.style.top = (y - y0) + 'px';
      if (p.th) b.style.backgroundImage = 'url("' + p.th + '")';
      pins.appendChild(b);
    });
  };
  const zoomAt = (d: number, mx?: number, my?: number): void => {
    const z2 = Math.max(1, Math.min(18, z + d)); if (z2 === z) return;
    const w = el.clientWidth; const h = el.clientHeight;
    const ox = (mx == null ? w / 2 : mx) - w / 2; const oy = (my == null ? h / 2 : my) - h / 2;
    const k = 2 ** (z2 - z);
    cx = (cx + ox) * k - ox; cy = (cy + oy) * k - oy; z = z2;
    card.hidden = true; draw();
  };
  el.addEventListener('wheel', (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  zoomBox.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-z]'); if (b) zoomAt(Number(b.dataset.z)); });
  let drag: { x: number; y: number; cx: number; cy: number } | null = null; let moved = false;
  el.addEventListener('pointerdown', (e) => { if ((e.target as Element).closest('.z-map-card, .z-map-zoom')) return; drag = { x: e.clientX, y: e.clientY, cx, cy }; moved = false; });
  window.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x; const dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; cx = drag.cx - dx; cy = drag.cy - dy; if (moved) { el.classList.add('is-drag'); draw(); } });
  window.addEventListener('pointerup', () => { drag = null; el.classList.remove('is-drag'); });
  el.addEventListener('click', (e) => {
    if (moved) { moved = false; return; }
    const t = e.target as Element;
    const pin = t.closest<HTMLElement>('.z-map-pin');
    if (!pin) { if (!t.closest('.z-map-card, .z-map-zoom')) card.hidden = true; return; }
    const p = pts[Number(pin.dataset.i)];
    card.innerHTML = '<div data-view="' + esc(p.v) + '" data-view-title="' + esc(p.t) + '">' + (p.th ? '<img src="' + esc(p.th) + '" alt="" referrerpolicy="no-referrer">' : '') + '<div class="z-map-card-t">' + esc(p.t) + '</div><div class="z-map-card-a"><a href="' + esc(p.u) + '">' + esc(el.dataset.open) + '</a>' + (p.v ? '<button type="button" data-view-open>' + esc(el.dataset.viewLabel) + '</button>' : '') + '</div></div>';
    card.style.left = pin.style.left; card.style.top = pin.style.top;
    // Near the top edge the card opens below the pin, so it is not cut off.
    card.classList.toggle('is-below', parseFloat(pin.style.top) < 250);
    card.hidden = false;
  });
  window.addEventListener('resize', () => { if (el.isConnected) draw(); });
  fit(); draw();
}
