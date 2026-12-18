const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const pkg = (p) => path.join(path.dirname(require.resolve(p.split('/').slice(0, 2).join('/') + '/package.json', { paths: [ROOT] })), p.split('/').slice(2).join('/'));
const read = (p) => fs.readFileSync(p.startsWith('node_modules/') ? pkg(p.slice(13)) : path.isAbsolute(p) ? p : path.join(ROOT, p), 'utf8');

function sourceFiles(dir, exts) {
  const out = [];
  for (const e of fs.readdirSync(path.isAbsolute(dir) ? dir : path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(rel, exts));
    else if (exts.some((x) => e.name.endsWith(x))) out.push(rel);
  }
  return out;
}
const SOURCES = ['src', path.join(REPO, 'apps/api/src'), path.join(REPO, 'packages/core/src'), path.join(REPO, 'packages/shared/src')].flatMap((d) => sourceFiles(d, ['.vue', '.ts', '.js'])).concat('index.html');
const text = SOURCES.map(read).join('\n');
const words = new Set(text.match(/[A-Za-z0-9_-]+/g));
const dynamicPrefixes = [...new Set([...text.matchAll(/([a-z][a-z0-9-]*-)(?:<%[=-]|\$\{|'\s*\+|"\s*\+)/g)].map((m) => m[1]))];
const RUNTIME = ['show', 'showing', 'hiding', 'collapsing', 'collapse', 'fade', 'active', 'disabled', 'dropdown-menu-end', 'dropdown-menu-start', 'dropstart', 'dropend', 'dropup',
  'modal', 'modal-open', 'modal-backdrop', 'modal-static', 'offcanvas', 'offcanvas-backdrop', 'tooltip', 'tooltip-inner', 'tooltip-arrow', 'bs-tooltip-auto', 'popover', 'is-invalid', 'is-valid', 'was-validated',
  'focus', 'form-select', 'form-control', 'tab-pane', 'nav-link'];
const runtimePrefixes = ['bs-', 'apexcharts', 'tooltip', 'popover', 'offcanvas', 'modal'];
const used = (cls) => (/^bg-(pattern|gradient)/.test(cls) ? words.has(cls) : true) && usedAny(cls);
const STRICT = /^(z-|is-|zury-)/;
const fits = (cls, p) => cls.startsWith(p) && (!STRICT.test(p) || words.has(cls.slice(p.length)) || /^\d+$/.test(cls.slice(p.length)));
const usedAny = (cls) => words.has(cls) || RUNTIME.includes(cls) || dynamicPrefixes.some((p) => fits(cls, p)) || runtimePrefixes.some((p) => cls.startsWith(p));

function parse(css) {
  let i = 0;
  const skipComment = () => {
    if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
      return true;
    }
    return false;
  };
  function block() {
    const nodes = [];
    let buf = '';
    while (i < css.length) {
      if (skipComment()) continue;
      const c = css[i];
      if (c === '"' || c === "'") {
        const q = c;
        let j = i + 1;
        while (j < css.length && css[j] !== q) j += css[j] === '\\' ? 2 : 1;
        buf += css.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (c === '{') {
        i += 1;
        const head = buf.trim();
        buf = '';
        if (/^@(media|supports|layer|container|document)\b/.test(head)) nodes.push({ type: 'group', head, children: block() });
        else {
          let depth = 1;
          const start = i;
          while (i < css.length && depth) {
            if (skipComment()) continue;
            if (css[i] === '{') depth += 1;
            else if (css[i] === '}') depth -= 1;
            i += 1;
          }
          nodes.push({ type: head.startsWith('@') ? 'at' : 'rule', head, body: css.slice(start, i - 1) });
        }
        continue;
      }
      if (c === '}') {
        i += 1;
        return nodes;
      }
      if (c === ';' && buf.trim().startsWith('@')) {
        nodes.push({ type: 'statement', head: buf.trim() });
        buf = '';
        i += 1;
        continue;
      }
      buf += c;
      i += 1;
    }
    return nodes;
  }
  return block();
}

function splitSelectors(sel) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of sel) {
    if (ch === '(' || ch === '[') depth += 1;
    if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const classesIn = (sel) => [...sel.replace(/:(not|where|is|has)\([^)]*\)/g, '').matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => m[1].replace(/\\/g, ''));

function trim(nodes, stats) {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'statement') out += `${n.head};`;
    else if (n.type === 'at') out += `${n.head}{${n.body}}`;
    else if (n.type === 'group') {
      const inner = trim(n.children, stats);
      if (inner) out += `${n.head}{${inner}}`;
    } else {
      const sels = splitSelectors(n.head).filter((s) => classesIn(s).every(used));
      if (sels.length) {
        stats.kept += 1;
        out += `${sels.join(',')}{${n.body.trim()}}`;
      } else stats.dropped += 1;
    }
  }
  return out;
}

const squeeze = (css) => css
  .replace(/\/\*[^]*?\*\//g, '')
  .replace(/\s*\n\s*/g, ' ')
  .replace(/;\s*}/g, '}')
  .replace(/\s*([{};,>])\s*/g, '$1')
  .trim();

function build(file, label) {
  const source = read(file);
  const stats = { kept: 0, dropped: 0 };
  const out = squeeze(trim(parse(source), stats));
  console.log(`${label}: ${Math.round(source.length / 1024)} KB → ${Math.round(out.length / 1024)} KB (${stats.kept} rules kept, ${stats.dropped} dropped)`);
  return out;
}

function fonts() {
  return [['noto-bengali', 'noto-serif-bengali', 'wght.css']]
    .map(([at, pkg, file]) => squeeze(read(`node_modules/@fontsource-variable/${pkg}/${file}`).replace(/url\(\.\/files\//g, `url(/vendor/${at}/files/`))
      .replace(/\/\* (cyrillic|greek|vietnamese)[^*]*\*\/\s*@font-face\s*\{[^}]*\}/g, ''))
    .join('') + squeeze(read('src/styles/google-sans.css'));
}

async function icons() {
  const subsetFont = require('subset-font');
  const dist = path.join(ROOT, 'vendor/icons');
  const css = fs.readFileSync(path.join(dist, 'zury-icons.min.css'), 'utf8');
  const all = [...css.matchAll(/\.ti-([a-z0-9-]+):before\{content:"\\([0-9a-f]+)"\}/g)].map((m) => ({ name: m[1], code: m[2] }));
  const keep = all.filter((i) => words.has(i.name) || words.has(`ti-${i.name}`));
  const font = await subsetFont(fs.readFileSync(path.join(dist, 'zury-icons.woff2')), keep.map((i) => String.fromCodePoint(parseInt(i.code, 16))).join(''), { targetFormat: 'woff2' });
  fs.mkdirSync(path.join(ROOT, 'public/icons'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'public/icons/zury-icons.woff2'), font);
  console.log(`icons: ${all.length} → ${keep.length} (${Math.round(font.length / 1024)} KB font)`);
  const base = css.slice(css.indexOf('.ti{'), css.indexOf('}', css.indexOf('.ti{')) + 1);
  return '@font-face{font-family:"zury-icons";font-style:normal;font-weight:400;font-display:block;src:url("/icons/zury-icons.woff2?v=' + require('crypto').createHash('md5').update(font).digest('hex').slice(0, 8) + '") format("woff2")}'
    + base + keep.map((i) => `.ti-${i.name}:before{content:"\\${i.code}"}`).join('');
}

async function main() {
  const banner = '/*! Built from src/styles/zury.css by apps/web/scripts/build-assets.cjs; edit that, not this. Contains MIT-licensed code and OFL-licensed fonts. */\n';
  const style = banner + fonts() + build('vendor/zury-base.css', 'base') + build('src/styles/zury.css', 'zury');
  fs.writeFileSync(path.join(ROOT, 'public/icons/icons.css'), `/*! Zury icons. Built by apps/web/scripts/build-assets.cjs. */\n${await icons()}`);
  const parts = require('./split-css.cjs').split(dropOverridden(dropUnusedVars(style)));
  fs.writeFileSync(path.join(ROOT, 'public/css/style.css'), parts.main);
  const kept = ['css/style.css', 'icons/icons.css'];
  for (const [name, css] of Object.entries(parts.areas)) {
    fs.writeFileSync(path.join(ROOT, `public/css/${name}.css`), css);
    kept.push(`css/${name}.css`);
    console.log(`${name}.css: ${Math.round(css.length / 1024)} KB (${parts.moved[name]} rules)`);
  }
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    for (const rel of [...kept, 'icons/zury-icons.woff2']) {
      fs.mkdirSync(path.dirname(path.join(dist, rel)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'public', rel), path.join(dist, rel));
    }
    require('./precompress.cjs').precompress(kept.map((rel) => path.join(dist, rel)));
  }
  console.log(`style.css: ${Math.round(parts.main.length / 1024)} KB`);
}

const VENDOR_READ = ['--bs-position'];
function dropUnusedVars(css) {
  for (;;) {
    const read = new Set([...VENDOR_READ, ...[...css.matchAll(/var\(\s*(--[\w-]+)/g), ...text.matchAll(/(--[\w-]+)/g)].map((m) => m[1])]);
    const next = css.replace(/(?<=[{;])\s*(--[\w-]+)\s*:[^;{}]*(?:;|(?=}))/g, (d, name) => (read.has(name) ? d : '')).replace(/[^{}@]+\{\s*\}/g, '');
    if (next === css) return css;
    css = next;
  }
}

function dropOverridden(css) {
  const postcss = require(require.resolve('postcss', { paths: [ROOT] }));
  const root = postcss.parse(css);
  const where = (n) => { const a = []; for (let p = n.parent; p && p.type !== 'root'; p = p.parent) if (p.type === 'atrule') a.unshift(`@${p.name} ${p.params}`); return a.join('|'); };
  const decls = [];
  root.walkDecls((d) => {
    if (d.parent.type !== 'rule' || /@(font-face|keyframes|-webkit-keyframes|page)/.test(where(d))) return;
    decls.push([`${where(d)}||${d.parent.selector.replace(/\s+/g, ' ').trim()}||${d.prop.toLowerCase()}`, d]);
  });
  const later = new Map();
  for (let i = decls.length - 1; i >= 0; i -= 1) {
    const [key, d] = decls[i];
    const seen = later.get(key);
    if (seen && (seen.important || !d.important) && seen.rule !== d.parent && !/^--/.test(d.prop) && !/^-[a-z]+-/.test(String(d.value))) d.remove();
    else if (!seen || (d.important && !seen.important)) later.set(key, { important: d.important || !!(seen && seen.important), rule: d.parent });
  }
  root.walkRules((r) => { if (!r.nodes.length) r.remove(); });
  return root.toString();
}

module.exports = { words, used };

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
