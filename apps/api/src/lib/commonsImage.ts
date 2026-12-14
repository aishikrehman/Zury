const safe = (u: string) => u.replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');

export function commonsImage(input: unknown): string | null | false {
  const s = String(input || '').trim();
  if (!s) return null;
  if (/["<>\\\n\r\t]/.test(s)) return false;
  const fp = (name: string) => {
    let n = name;
    try { n = decodeURIComponent(name); } catch { n = name; }
    return safe('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(n.replace(/^(File|Image|চিত্র):/i, '').trim().replace(/ /g, '_')));
  };
  if (/^https:\/\/upload\.wikimedia\.org\/\S+$/.test(s)) return safe(s).slice(0, 1000);
  const page = /^https?:\/\/commons\.(?:m\.)?wikimedia\.org\/(?:wiki\/|w\/index\.php\?title=)(?:Special:FilePath\/|File:)([^?#&]+)/i.exec(s);
  if (page) return fp(page[1]);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return false;
  if (/\.(svg|png|jpe?g|gif|webp|tiff?)$/i.test(s)) return fp(s);
  return false;
}
