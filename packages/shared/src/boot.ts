
export interface Boot {
  shell: { lang: { code: string; dir: string; locale: string }; uiClasses: string } & Record<string, unknown>;
  event: { path: string; data: Record<string, unknown> | null } | null;
  pre?: Record<string, unknown>;
}

export const BOOT_ID = 'zury-boot';

const attr = (s: string) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const inline = (v: unknown) => JSON.stringify(v).replace(/</g, '\\' + 'u003c');

export function injectBoot(html: string, boot: Boot, head = ''): string {
  const { lang, uiClasses } = boot.shell;
  const cls = String(uiClasses || '').trim();
  return html
    .replace(/<html[^>]*>/, () => `<html lang="${attr(lang.code)}" dir="${attr(lang.dir)}" data-locale="${attr(lang.locale)}"${cls ? ` class="${attr(cls)}"` : ''}>`)
    .replace('</head>', () => `${head}<script type="application/json" id="${BOOT_ID}">${inline(boot)}</script>\n</head>`);
}
