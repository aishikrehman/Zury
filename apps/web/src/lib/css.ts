export const CSS_PARTS = ['event', 'review', 'home', 'tools', 'admin'];

const versions: Record<string, string> = (() => {
  try { return JSON.parse(document.querySelector('meta[name="zury-css"]')?.getAttribute('content') || '{}'); } catch { return {}; }
})();
const loading = new Map<string, Promise<void>>();

const settled = (l: HTMLLinkElement): Promise<void> => new Promise((ok) => {
  l.addEventListener('load', () => ok(), { once: true });
  l.addEventListener('error', () => ok(), { once: true });
});

export function needCss(name: string): Promise<void> {
  let p = loading.get(name);
  if (p) return p;
  const have = document.getElementById(`css-${name}`) as HTMLLinkElement | null;
  if (have) p = have.sheet ? Promise.resolve() : settled(have);
  else {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.id = `css-${name}`;
    l.href = `/css/${name}.css${versions[name] ? `?v=${versions[name]}` : ''}`;
    p = settled(l);
    document.head.appendChild(l);
  }
  loading.set(name, p);
  return p;
}

export const withCss = <T>(name: string, load: () => Promise<T>) => (): Promise<T> => Promise.all([load(), needCss(name)]).then(([m]) => m);
