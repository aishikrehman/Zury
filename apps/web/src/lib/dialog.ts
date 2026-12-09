// One popup for every question and warning, instead of the browser's own alert, confirm and prompt boxes
//: zDialog.confirm(text) and zDialog.prompt(text, { min }) give a
// Promise; zDialog.alert(text) shows a note.
import { zt } from './uiBase';

type Kind = 'confirm' | 'prompt' | 'alert';
export interface DialogOptions { danger?: boolean; min?: number }

let dlg: HTMLDialogElement | null = null;

function build(): HTMLDialogElement {
  const d = document.createElement('dialog');
  d.className = 'z-dlg';
  d.innerHTML = '<form method="dialog"><div class="z-dlg-body"><span class="z-dlg-ico"><i class="ti"></i></span><div class="z-dlg-text"></div></div><textarea class="form-control z-dlg-input" rows="3"></textarea><div class="z-dlg-foot"><button type="button" class="btn z-dlg-no"></button><button type="submit" class="btn z-dlg-yes"></button></div></form>';
  document.body.appendChild(d);
  return d;
}

// Resolves with true/false (confirm), the text typed or null (prompt), or nothing (alert).
function open(kind: Kind, text: string, o: DialogOptions = {}): Promise<unknown> {
  return new Promise((resolve) => {
    if (!dlg || !dlg.isConnected) dlg = build();
    const d = dlg;
    const danger = !!o.danger;
    d.classList.toggle('is-danger', danger);
    d.querySelector('.z-dlg-ico .ti')!.className = 'ti ti-' + (kind === 'prompt' ? 'pencil' : kind === 'alert' ? 'info-circle' : danger ? 'alert-triangle' : 'help-circle');
    d.querySelector('.z-dlg-text')!.textContent = text || '';
    const input = d.querySelector<HTMLTextAreaElement>('.z-dlg-input')!;
    input.hidden = kind !== 'prompt'; input.value = ''; input.minLength = o.min || 0; input.required = kind === 'prompt';
    const yes = d.querySelector<HTMLButtonElement>('.z-dlg-yes')!;
    const no = d.querySelector<HTMLButtonElement>('.z-dlg-no')!;
    yes.textContent = kind === 'alert' ? zt('Close') : zt('Continue');
    yes.className = 'btn z-dlg-yes ' + (danger ? 'btn-danger' : 'btn-primary');
    no.textContent = zt('Cancel'); no.hidden = kind === 'alert';
    let done = false;
    const finish = (v: unknown): void => { if (done) return; done = true; d.close(); resolve(v); };
    const away = (): unknown => (kind === 'prompt' ? null : kind === 'alert' ? undefined : false);
    no.onclick = () => finish(kind === 'prompt' ? null : false);
    d.onsubmit = (e) => {
      e.preventDefault();
      if (kind === 'prompt' && input.value.trim().length < (o.min || 1)) { input.classList.add('is-invalid'); input.focus(); return; }
      finish(kind === 'prompt' ? input.value.trim() : true);
    };
    d.oncancel = (e) => { e.preventDefault(); finish(away()); };
    d.onclick = (e) => { if (e.target === d) finish(away()); };
    input.oninput = () => input.classList.remove('is-invalid');
    d.showModal();
    (kind === 'prompt' ? input : yes).focus();
  });
}

// A form or button that removes or deletes something gets a red button.
const looksDanger = (el: Element | null | undefined): boolean => !!(el && (el.matches('.btn-danger, .btn-ghost-danger, .is-danger, .text-danger') || el.querySelector('.ti-trash, .ti-x')));

export const zDialog = {
  confirm: (t: string, o?: DialogOptions) => open('confirm', t, o) as Promise<boolean>,
  prompt: (t: string, o?: DialogOptions) => open('prompt', t, o) as Promise<string | null>,
  alert: (t: string, o?: DialogOptions) => open('alert', t, o) as Promise<void>,
  looksDanger,
};
