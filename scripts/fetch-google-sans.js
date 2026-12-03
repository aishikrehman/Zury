// Downloads Google Sans (OFL, google/fonts) once, as woff2 files kept in the repo, so pages never
// call Google. Run again only to update the font: node scripts/fetch-google-sans.js
// Writes public/fonts/google-sans/*.woff2 and src/styles/google-sans.css (read by build-assets).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public/fonts/google-sans');
// A current browser's agent, so Google Fonts answers with woff2 split by script.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const API = 'https://fonts.googleapis.com/css2?family=Google+Sans:ital,wght@0,400..700;1,400..700&display=swap';

async function main() {
  const css = await (await fetch(API, { headers: { 'User-Agent': UA } })).text();
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.woff2')) fs.unlinkSync(path.join(OUT, f));
  let out = '';
  let n = 0;
  // Each block: /* subset */ @font-face { ... src: url(...) ... }
  for (const m of css.matchAll(/\/\* ([\w-]+) \*\/\s*@font-face\s*\{([^}]*)\}/g)) {
    const [, subset, body] = m;
    const url = (body.match(/url\(([^)]+)\)/) || [])[1];
    if (!url) continue;
    const italic = /font-style:\s*italic/.test(body);
    const name = `${subset}${italic ? '-italic' : ''}.woff2`;
    const buf = Buffer.from(await (await fetch(url, { headers: { 'User-Agent': UA } })).arrayBuffer());
    fs.writeFileSync(path.join(OUT, name), buf);
    out += `/* ${subset} */\n@font-face {${body.replace(url, `/fonts/google-sans/${name}`)}}\n`;
    n++;
  }
  if (!n) throw new Error('No font faces found in the Google Fonts answer');
  fs.writeFileSync(path.join(ROOT, 'src/styles/google-sans.css'),
    `/*! Google Sans, SIL Open Font License 1.1, (c) The Google Sans Project Authors. Fetched by scripts/fetch-google-sans.js. */\n${out}`);
  console.log(`google-sans: ${n} files`);
}

main().catch((err) => { console.error(err); process.exit(1); });
