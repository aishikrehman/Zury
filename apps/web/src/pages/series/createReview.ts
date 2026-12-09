// The new-event form's last step: everything filled in, step by step, with a link back to each step
//. The steps themselves are orgFormScripts' initWizard.
import { text } from '@/lib/shell';

const zt = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);

// The field's label: the nearest column that has one (pickers move the label's "for").
function fieldLabel(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  const col = el.closest('[class*="col-"]:has(> .form-label)');
  const label = col?.querySelector(':scope > .form-label') || el.closest('.z-set-row')?.querySelector('.z-set-label') || el.closest('.z-feat')?.querySelector('.z-feat-txt b');
  return (label ? [...label.childNodes].find((n) => (n.textContent || '').trim())?.textContent || el.name : el.name).trim();
}
function dateText(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString(text.value.lang.locale, { dateStyle: 'medium', timeStyle: 'short' });
}

export function buildReview(root: ParentNode): void {
  const wizard = root.querySelector<HTMLElement>('[data-wizard]');
  const review = wizard?.querySelector<HTMLElement>('[data-review]');
  if (!wizard || !review) return;
  const panes = [...wizard.querySelectorAll<HTMLElement>('.wizard-pane')];
  const sections = panes.slice(0, -1).map((pane, index) => {
    const rows: { key: string; label: string; value: string }[] = [];
    const seen = new Set<string>();
    pane.querySelectorAll<HTMLInputElement>('input[name], select[name], textarea[name]').forEach((el) => {
      if (el.type === 'hidden' || el.disabled || el.closest('fieldset[disabled]')) return;
      if (el.type === 'checkbox' || el.type === 'radio') {
        if (!el.checked) return;
        // The option's own words, without its description.
        const label = el.closest('label');
        const part = label && (label.querySelector('strong') || label.querySelector('.form-check-label, .form-selectgroup-label'));
        const name = ((part?.childNodes[0]?.textContent) || label?.textContent || el.value).trim();
        if (el.type === 'radio' || el.classList.contains('form-selectgroup-input')) {
          const prev = rows.find((r) => r.key === el.name);
          if (prev) { prev.value += `, ${name}`; return; }
          rows.push({ key: el.name, label: fieldLabel(el), value: name });
          return;
        }
        rows.push({ key: el.name, label: name, value: zt('Yes') });
        return;
      }
      if (seen.has(el.name)) return;
      seen.add(el.name);
      const value = el.tagName === 'SELECT'
        ? [...(el as unknown as HTMLSelectElement).selectedOptions].map((o) => (o.textContent || '').trim()).filter(Boolean).join(', ')
        : el.type === 'datetime-local' && el.value ? dateText(el.value) : el.value.trim();
      if (value) rows.push({ key: el.name, label: fieldLabel(el), value });
    });
    const title = pane.querySelector('h3')?.textContent || wizard.querySelector(`[data-step-link="${index}"] .z-step-label`)?.textContent || '';
    return { title, rows, index };
  });
  review.replaceChildren(...sections.map(({ title, rows, index }) => {
    const card = document.createElement('div');
    card.className = 'mb-4';
    const head = document.createElement('div');
    head.className = 'd-flex align-items-center mb-2';
    const h = document.createElement('h4');
    h.className = 'm-0';
    h.textContent = title;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn btn-sm btn-ghost-primary ms-auto';
    edit.textContent = zt('Edit');
    edit.addEventListener('click', () => wizard.querySelector<HTMLElement>(`[data-step-link="${index}"]`)?.click());
    head.append(h, edit);
    const grid = document.createElement('div');
    grid.className = 'datagrid';
    if (!rows.length) {
      const none = document.createElement('div');
      none.className = 'text-secondary';
      none.textContent = zt('Nothing set.');
      grid.append(none);
    }
    for (const r of rows) {
      const item = document.createElement('div');
      item.className = 'datagrid-item';
      const a = document.createElement('div');
      a.className = 'datagrid-title';
      a.textContent = r.label;
      const b = document.createElement('div');
      b.className = 'datagrid-content';
      b.style.whiteSpace = 'pre-line';
      b.textContent = r.value;
      item.append(a, b);
      grid.append(item);
    }
    card.append(head, grid);
    return card;
  }));
}
