export const SWITCHES: Record<string, { cls: string; label: string; icon: string }> = {
  wide: { cls: 'zury-wide', label: 'Wide pages', icon: 'arrows-horizontal' },
  textLarge: { cls: 'zury-text-lg', label: 'Larger text', icon: 'text-size' },
  textXl: { cls: 'zury-text-xl', label: 'Even larger text', icon: 'text-increase' },
  contrast: { cls: 'zury-contrast', label: 'High contrast', icon: 'contrast' },
  underline: { cls: 'zury-underline', label: 'Underline links', icon: 'underline' },
  spacing: { cls: 'zury-spacing', label: 'Easier reading (more spacing)', icon: 'line-height' },
  targets: { cls: 'zury-targets', label: 'Bigger buttons and links', icon: 'hand-click' },
  motion: { cls: 'zury-still', label: 'Reduce motion', icon: 'player-pause' },
  chatInPage: { cls: 'zury-chat-page', label: 'Chat inside the page, not full screen', icon: 'layout-navbar' },
};
export const THEMES = ['auto', 'light', 'dark'];
export const PALETTES = ['multi', 'soft', 'mono'];
export const REVIEW_MODES = ['full', 'both', 'normal'];
export const REVIEW_MODE_LOOK: Record<string, { label: string; icon: string }> = {
  full: { label: 'Full screen', icon: 'arrows-maximize' },
  both: { label: 'Both modes', icon: 'switch-horizontal' },
  normal: { label: 'Normal only', icon: 'layout-navbar' },
};

export type Ui = { theme: string; palette: string; reviewMode: string } & Record<string, string | boolean>;

export function read(source: Record<string, unknown> = {}): Ui {
  const ui: Ui = { theme: THEMES.includes(source.theme as string) ? (source.theme as string) : 'auto', palette: PALETTES.includes(source.palette as string) ? (source.palette as string) : 'multi', reviewMode: REVIEW_MODES.includes(source.reviewMode as string) ? (source.reviewMode as string) : 'full' };
  for (const key of Object.keys(SWITCHES)) ui[key] = Boolean(source[key]);
  return ui;
}

export const classes = (ui: Ui): string => [...Object.entries(SWITCHES).filter(([k]) => ui[k]).map(([, o]) => o.cls), ui.theme !== 'auto' && `z-theme-${ui.theme}`, ui.palette !== 'multi' && `z-pal-${ui.palette}`, ui.palette === 'mono' && 'z-mono', ui.reviewMode !== 'full' && `z-rv-${ui.reviewMode}`].filter(Boolean).join(' ');
