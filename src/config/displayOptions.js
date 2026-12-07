// Display and accessibility options. Each is a class on <html> when on; "theme" picks
// light, dark or the system's choice. Saved on the account, or in the session for visitors.
const SWITCHES = {
  wide: { cls: 'zury-wide', label: 'Wide pages', icon: 'arrows-horizontal' },
  textLarge: { cls: 'zury-text-lg', label: 'Larger text', icon: 'text-size' },
  textXl: { cls: 'zury-text-xl', label: 'Even larger text', icon: 'text-increase' },
  contrast: { cls: 'zury-contrast', label: 'High contrast', icon: 'contrast' },
  underline: { cls: 'zury-underline', label: 'Underline links', icon: 'underline' },
  spacing: { cls: 'zury-spacing', label: 'Easier reading (more spacing)', icon: 'line-height' },
  targets: { cls: 'zury-targets', label: 'Bigger buttons and links', icon: 'hand-click' },
  motion: { cls: 'zury-still', label: 'Reduce motion', icon: 'player-pause' },
  reviewFull: { cls: 'zury-review-full', label: 'Always review in full screen', icon: 'arrows-maximize' },
  // Chat fills the whole window unless this is on (then it sits in the page, under the site's bar).
  chatInPage: { cls: 'zury-chat-page', label: 'Chat inside the page, not full screen', icon: 'layout-navbar' },
};
const THEMES = ['auto', 'light', 'dark'];
// Colours for statuses and figures: full colour, softer colours, or one colour.
const PALETTES = ['multi', 'soft', 'mono'];

function read(source = {}) {
  const ui = { theme: THEMES.includes(source.theme) ? source.theme : 'auto', palette: PALETTES.includes(source.palette) ? source.palette : 'multi' };
  for (const key of Object.keys(SWITCHES)) ui[key] = Boolean(source[key]);
  return ui;
}

const classes = (ui) => [...Object.entries(SWITCHES).filter(([k]) => ui[k]).map(([, o]) => o.cls), ui.theme !== 'auto' && `z-theme-${ui.theme}`, ui.palette !== 'multi' && `z-pal-${ui.palette}`, ui.palette === 'mono' && 'z-mono'].filter(Boolean).join(' ');

module.exports = { SWITCHES, THEMES, PALETTES, read, classes };
