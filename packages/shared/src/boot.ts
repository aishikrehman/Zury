// The page's first answer carries what the app needs before it can draw anything (the frame's data and, at
// an event's address, the event), so the browser does not have to ask for them after the script has loaded;
// and the <html> tag already has the reader's language, direction and display classes, so the first paint
// is in the right theme and font. Used by the server that sends index.html (the API in production, Vite's
// dev server while developing).

export interface Boot {
  shell: { lang: { code: string; dir: string; locale: string }; uiClasses: string } & Record<string, unknown>;
  /** At an address that is no section of the site: the event there, or null when there is none. */
  event: { path: string; data: Record<string, unknown> | null } | null;
}

/** The id of the element that holds the boot data in the page. */
export const BOOT_ID = 'zury-boot';

const attr = (s: string) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
// Inside a <script> element: nothing here may end the element or start a comment.
const inline = (v: unknown) => JSON.stringify(v).replace(/</g, '\\' + 'u003c');

/** index.html with the boot data in it. `head` is extra markup for the <head> (preloads). */
export function injectBoot(html: string, boot: Boot, head = ''): string {
  const { lang, uiClasses } = boot.shell;
  const cls = String(uiClasses || '').trim();
  return html
    .replace(/<html[^>]*>/, () => `<html lang="${attr(lang.code)}" dir="${attr(lang.dir)}" data-locale="${attr(lang.locale)}"${cls ? ` class="${attr(cls)}"` : ''}>`)
    // A data block, not a script that runs: the site's content policy allows no inline script.
    // A function, so a "$" in the data (an event's title) is never read as a replacement pattern.
    .replace('</head>', () => `${head}<script type="application/json" id="${BOOT_ID}">${inline(boot)}</script>\n</head>`);
}
