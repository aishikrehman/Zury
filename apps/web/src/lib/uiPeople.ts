// Entries "by participant": each person's row folds their entries, which
// are fetched the first time they open (data-rows-src); the people sort by any heading; every other person is
// shaded; words / articles / both; the reader's last choices come back on this device.
import { appear, closestTo, load, store, zt, REFRESHED } from './uiBase';

// Every other person (and their entries) gets the second shade, and each person's last entry is marked, so
// where one block ends and the next starts is clear. Runs again after a sort or a redraw, since the order changes.
export function zuryStripe(): void {
  document.querySelectorAll('.z-subs-table.is-people tbody').forEach((body) => {
    let k = 0;
    body.querySelectorAll<HTMLElement>('tr.z-group-row[data-group-toggle]').forEach((row) => {
      const alt = k++ % 2 === 1;
      row.classList.toggle('is-alt', alt);
      const only = row.dataset.only || '';
      const all = [...body.querySelectorAll<HTMLElement>(`tr[data-group="${row.dataset.groupToggle}"]`)];
      all.forEach((r) => r.classList.toggle('is-off', !!only && r.dataset.st !== only));
      const rows = all.filter((r) => !r.classList.contains('is-off'));
      rows.forEach((r, i) => { r.classList.toggle('is-alt', alt); r.classList.toggle('is-last', i === rows.length - 1); r.style.setProperty('--z-i', String(Math.min(i, 12))); });
    });
  });
}

// The page comes with the people only; a person's entries are fetched the first time they are opened
// (ids: those people; null: everyone not loaded yet, in one request).
const rowsCache = new Map<string, Promise<string>>();
function rowsFetch(src: string, which: string): Promise<string> {
  const k = src + '|' + which;
  if (!rowsCache.has(k)) {
    rowsCache.set(k, fetch(src + (src.includes('?') ? '&' : '?') + 'rows=' + encodeURIComponent(which), { credentials: 'same-origin' })
      .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.text(); })
      .catch((err) => { rowsCache.delete(k); throw err; }));
  }
  return rowsCache.get(k)!;
}

export async function zuryPeopleRows(table: HTMLElement | null, ids: string[] | null): Promise<void> {
  if (!table || !table.dataset.rowsSrc) return;
  const heads = [...table.querySelectorAll<HTMLElement>('tr.z-group-row[data-lazy="1"]')].filter((x) => !ids || ids.includes(x.dataset.groupToggle || ''));
  if (!heads.length) return;
  heads.forEach((x) => { x.dataset.lazy = 'busy'; x.setAttribute('aria-busy', 'true'); });
  const src = table.dataset.rowsSrc;
  const which = heads.length === 1 ? heads[0].dataset.groupToggle || '' : 'all';
  try {
    const doc = new DOMParser().parseFromString(await rowsFetch(src, which), 'text/html');
    const tick = !!table.querySelector('thead .z-c-tick');
    const byGroup = new Map<string, Element[]>();
    doc.querySelectorAll<HTMLElement>('.z-subs-table tbody tr[data-group]').forEach((r) => {
      // The tick column only when this table has one.
      const cell = r.querySelector('td.z-c-tick');
      if (cell && !tick) r.removeChild(cell);
      if (!cell && tick) { const td = document.createElement('td'); td.className = 'z-c-tick'; r.prepend(td); }
      const id = r.dataset.group || '';
      if (!byGroup.has(id)) byGroup.set(id, []);
      byGroup.get(id)!.push(document.importNode(r, true));
    });
    heads.forEach((x) => {
      let at: Element = x;
      (byGroup.get(x.dataset.groupToggle || '') || []).forEach((r) => { (r as HTMLElement).hidden = x.classList.contains('is-folded'); at.after(r); at = r; });
      x.dataset.lazy = '0';
      x.removeAttribute('aria-busy');
    });
    zuryStripe();
  } catch {
    heads.forEach((x) => { x.dataset.lazy = '1'; x.removeAttribute('aria-busy'); });
  }
}

export function installPeople(): void {
  appear('.z-subs-table.is-people tbody', zuryStripe, true);
  document.addEventListener(REFRESHED, zuryStripe);

  // Open or fold everyone's entries at once.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-pexpand]');
    if (!b) return;
    const open = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(open));
    const ic = b.querySelector('.ti'); if (ic) ic.className = 'ti ' + (open ? 'ti-chevrons-up' : 'ti-chevrons-down');
    const lb = b.querySelector('[data-pexpand-label]'); if (lb) lb.textContent = zt(open ? 'Close all' : 'Open all');
    const body = document.querySelector('.z-subs-table.is-people tbody');
    if (!body) return;
    body.querySelectorAll<HTMLElement>('tr.z-group-row[data-group-toggle]').forEach((row) => {
      row.classList.toggle('is-folded', !open);
      body.querySelectorAll<HTMLElement>(`tr[data-group="${row.dataset.groupToggle}"]`).forEach((r) => { r.hidden = !open; });
    });
    if (open) void zuryPeopleRows(body.closest('table'), null);
    if (e.isTrusted) store('zury.popen', open ? '1' : '0');
  });

  // A finger or pointer on a closed person starts fetching their entries, so the tap opens them at once.
  (['pointerenter', 'touchstart', 'focusin'] as const).forEach((ev) => document.addEventListener(ev, (e) => {
    const head = closestTo(e, 'tr.z-group-row[data-lazy="1"]');
    const table = head && head.closest<HTMLElement>('.z-subs-table[data-rows-src]');
    if (table && head) rowsFetch(table.dataset.rowsSrc || '', head.dataset.groupToggle || '').catch(() => {});
  }, { capture: true, passive: true }));

  // After a redraw the list comes back without entries: load those of the people left open.
  document.addEventListener(REFRESHED, () => {
    rowsCache.clear();
    document.querySelectorAll<HTMLElement>('.z-subs-table[data-rows-src]').forEach((table) => {
      const open = [...table.querySelectorAll<HTMLElement>('tr.z-group-row[data-lazy="1"]:not(.is-folded)')].map((x) => x.dataset.groupToggle || '');
      if (open.length) void zuryPeopleRows(table, open);
    });
  });

  // The reader's last choices (everyone open, the order) come back on this device.
  // refreshed: a redraw, which keeps each person open or closed as the reader left them (only the order is set again).
  const apply = (refreshed?: boolean): void => {
    const table = document.querySelector('.z-subs-table.is-people');
    if (!table) return;
    const open = load('zury.popen');
    let sort: { i: number; dir: string } | null = null;
    try { sort = JSON.parse(load('zury.psort') || 'null'); } catch { sort = null; }
    const ex = document.querySelector<HTMLElement>('[data-pexpand]');
    if (ex && open === '1' && refreshed !== true && ex.getAttribute('aria-pressed') !== 'true') ex.click();
    const b = sort && table.querySelector<HTMLElement>(`.z-group-head .z-psort[data-psort="${Number(sort.i)}"]`);
    if (b && sort && b.getAttribute('aria-sort') !== sort.dir) { b.setAttribute('aria-sort', sort.dir === 'descending' ? 'ascending' : 'descending'); b.click(); }
    // With no order of the reader's own, people stand by rank (first place on top).
    const byRank = !b && table.querySelector<HTMLElement>('.z-group-head .z-psort[data-psort="1"]');
    if (byRank && !byRank.hasAttribute('aria-sort')) byRank.click();
  };
  appear('.z-subs-table.is-people', () => apply());
  document.addEventListener(REFRESHED, () => apply(true));

  // A click on a person's row folds or unfolds their entries.
  document.addEventListener('click', (e) => {
    const head = closestTo(e, '[data-group-toggle]');
    const t = e.target as Element;
    if (!head || t.closest('a, button:not(.z-ptab-all), input, select, label')) return;
    const id = head.dataset.groupToggle || '';
    const rowsOf = (): NodeListOf<HTMLElement> => document.querySelectorAll<HTMLElement>(`tr[data-group="${id}"]`);
    const unfold = (): void => {
      if (!head.classList.contains('is-folded')) return;
      head.classList.remove('is-folded');
      rowsOf().forEach((r) => { r.hidden = false; });
      if (head.dataset.lazy === '1') void zuryPeopleRows(head.closest('table'), [id]);
    };
    // A tap on one of the person's status cells (accepted, not accepted, pending) shows only those entries;
    // the same cell again shows them all. Closing the person lets go of it.
    // The total (সব) does the same as the All tab: with a filter on, it shows all the entries again; with none, it folds or unfolds as the rest of the row.
    const allCell = t.closest('.z-pcell:not(.is-ok):not(.is-bad):not(.is-wait)');
    if (t.closest('.z-ptab-all') || (allCell && head.dataset.only)) {
      delete head.dataset.only;
      unfold();
      zuryStripe();
      return;
    }
    const cell = t.closest<HTMLElement>('.z-pcell:is(.is-ok, .is-bad, .is-wait)');
    if (cell && cell.dataset.n !== '0') {
      const st = ['is-ok', 'is-bad', 'is-wait'].find((c) => cell.classList.contains(c)) || '';
      if (head.dataset.only === st && !head.classList.contains('is-folded')) delete head.dataset.only; else head.dataset.only = st;
      unfold();
      zuryStripe();
      return;
    }
    const open = !head.classList.toggle('is-folded');
    if (!open && head.dataset.only) { delete head.dataset.only; zuryStripe(); }
    rowsOf().forEach((r) => { r.hidden = !open; });
    if (open && head.dataset.lazy === '1') void zuryPeopleRows(head.closest('table'), [id]);
  });

  // A click on a heading sorts the people (each keeps their entries under them).
  document.addEventListener('click', (e) => {
    const btn = closestTo(e, '.z-psort');
    if (!btn) return;
    const head = btn.closest('tr');
    const body = head && head.parentNode as HTMLElement | null;
    if (!head || !body) return;
    const i = Number(btn.dataset.psort);
    const desc = btn.dataset.kind === 'num' && i !== 1 ? btn.getAttribute('aria-sort') !== 'descending' : btn.getAttribute('aria-sort') === 'ascending';
    head.querySelectorAll('.z-psort').forEach((b) => { b.removeAttribute('aria-sort'); const ic = b.querySelector('.ti'); if (ic) ic.className = 'ti ti-selector'; });
    btn.setAttribute('aria-sort', desc ? 'descending' : 'ascending');
    const ico = btn.querySelector('.ti'); if (ico) ico.className = 'ti ' + (desc ? 'ti-arrow-down' : 'ti-arrow-up');
    // The sorted figure stands out in every row (phones show it as a tinted chip).
    const tbl = btn.closest<HTMLElement>('table'); if (tbl) tbl.dataset.psorted = String(i);
    if (e.isTrusted) store('zury.psort', JSON.stringify({ i, dir: desc ? 'descending' : 'ascending' }));
    const groups = [...body.querySelectorAll<HTMLElement>('tr.z-group-row')].map((row) => ({ row, rows: [...body.querySelectorAll<HTMLElement>(`tr[data-group="${row.dataset.groupToggle}"]`)] }));
    const key = btn.dataset.key;
    const seen = (r: Element): boolean => { const b = r.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; };
    const keep = e.isTrusted && [...body.querySelectorAll<HTMLElement>('tr.z-group-row:not(.is-folded)')].find(seen);
    // The person's cells in heading order (name, rank, all, accepted, not accepted, pending); the row also holds
    // phone-only pieces, so cells are found by kind, not by place.
    const cellsOf = (row: Element): HTMLElement[] => [...row.querySelectorAll<HTMLElement>('.z-pgrid > :is(.z-pg-name, [data-v], .z-pcell)')];
    const val = (g: { row: Element }): string | number => {
      const cell = cellsOf(g.row)[i];
      if (!cell) return btn.dataset.kind === 'num' ? 0 : '';
      if (btn.dataset.kind !== 'num') { const n = cell.querySelector('a, span:not(.z-pg-sub)') || cell; return (n.textContent || '').trim().toLowerCase(); }
      return Number((key ? cell.dataset[key] : cell.dataset.v) || 0);
    };
    groups.sort((a, b) => { const x = val(a); const y = val(b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)); return desc ? -c : c; });
    groups.forEach((g) => { body.appendChild(g.row); g.rows.forEach((r) => body.appendChild(r)); });
    zuryStripe();
    if (keep && !seen(keep)) { keep.scrollIntoView({ block: 'center', behavior: 'smooth' }); keep.classList.remove('is-flash'); void keep.offsetWidth; keep.classList.add('is-flash'); }
  });

  // Show words, articles, or both (remembered on this device); the column headings sort by what is shown.
  // The table and buttons are looked up each time, so this still works after a redraw of the list.
  const set = (v: string, resort: boolean): void => {
    const table = document.querySelector<HTMLElement>('.z-subs-table[data-show]');
    if (!table) return;
    table.dataset.show = v;
    document.querySelectorAll<HTMLElement>('[data-pshow]').forEach((b) => { const on = b.dataset.pshow === v; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    let active: HTMLElement | null = null;
    table.querySelectorAll<HTMLElement>('.z-psort[data-key]').forEach((b) => { b.dataset.key = v === 'w' ? 'w' : 'n'; if (b.hasAttribute('aria-sort')) active = b; });
    const act = active as HTMLElement | null;
    if (resort && act) { const dir = act.getAttribute('aria-sort'); act.setAttribute('aria-sort', dir === 'descending' ? 'ascending' : 'descending'); act.click(); }
  };
  const saved = (): string | null => { const s = load('zury.pshow'); return s && ['w', 'n', 'b'].includes(s) ? s : null; };
  const init = (): void => { const table = document.querySelector<HTMLElement>('.z-subs-table[data-show]'); if (table && document.querySelector('[data-pshow]')) set(saved() || table.dataset.show || 'b', false); };
  appear('.z-subs-table[data-show]', init);
  document.addEventListener(REFRESHED, init);
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-pshow]');
    if (!b) return;
    set(b.dataset.pshow || '', true);
    store('zury.pshow', b.dataset.pshow || '');
  });
}
