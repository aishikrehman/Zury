const RASTER = /\.(png|jpe?g|gif|webp|tiff?)$/i;

export function sized(url: string | null | undefined, px: number): string {
  const u = String(url || '');
  const fp = /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/([^?#]+)(?:\?([^#]*))?$/.exec(u);
  if (fp) {
    let name = fp[1];
    try { name = decodeURIComponent(fp[1]); } catch {}
    if (!RASTER.test(name)) return u;
    const q = new URLSearchParams(fp[2] || '');
    q.set('width', String(px));
    return `https://commons.wikimedia.org/wiki/Special:FilePath/${fp[1]}?${q}`;
  }
  const up = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)$/.exec(u);
  if (up && RASTER.test(up[1])) return `https://commons.wikimedia.org/wiki/Special:FilePath/${up[1]}?width=${px}`;
  return u;
}
