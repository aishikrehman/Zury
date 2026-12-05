// A logo box shows the logo as it is typed: an image link, or a Commons file ("File:Logo.svg").
document.querySelectorAll('[data-logo-preview]').forEach((box) => {
  const input = box.parentElement.querySelector('input');
  if (!input) return;
  const src = (v) => {
    v = v.trim();
    const page = v.match(/^https:\/\/commons\.wikimedia\.org\/wiki\/(?:File|ফাইল):(.+)$/i);
    if (page) v = decodeURIComponent(page[1]); else if (/^https:\/\//.test(v)) return v;
    v = v.replace(/^(File|ফাইল|Image):/i, '').replace(/ /g, '_');
    return /\.(svg|png|jpe?g|gif|webp)$/i.test(v) ? 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(v) + '?width=160' : '';
  };
  let t;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => {
    const s = src(input.value);
    box.innerHTML = s ? '<img alt="">' : '<i class="ti ti-photo"></i>';
    if (s) box.firstChild.src = s;
  }, 400); });
});
