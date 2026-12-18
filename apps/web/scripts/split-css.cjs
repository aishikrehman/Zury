const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const REPO = path.join(ROOT, '..', '..');

function walk(dir, exts) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

const files = walk(SRC, ['.vue', '.ts']);
const code = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));

function resolve(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = path.join(path.dirname(from), spec);
  else return null;
  for (const c of [base, base + '.ts', base + '.vue', path.join(base, 'index.ts')]) if (code.has(c)) return c;
  return null;
}

const statics = new Map();
const dynamics = new Map();
for (const [f, s] of code) {
  const st = new Set();
  for (const m of s.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) {
    if (/^\s*(?:import|export)\s+type\s/.test(m[0].replace(/^[;\n]/, ''))) continue;
    const r = resolve(f, m[1]); if (r) st.add(r);
  }
  for (const m of s.matchAll(/import\.meta\.glob[^(]*\(\s*['"]([^'"]+)['"][^)]*eager:\s*true/g)) {
    const rx = new RegExp('^' + m[1].replace(/^\.\//, '').replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$');
    for (const g of files) if (rx.test(path.relative(path.dirname(f), g).split(path.sep).join('/'))) st.add(g);
  }
  statics.set(f, st);
  const dy = new Set();
  for (const m of s.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) { const r = resolve(f, m[1]); if (r) dy.add(r); }
  for (const m of s.matchAll(/import\.meta\.glob(?:<[^>]*>)?\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const rx = new RegExp('^' + m[1].replace(/^\.\//, '').replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$');
    for (const g of files) if (rx.test(path.relative(path.dirname(f), g).split(path.sep).join('/'))) dy.add(g);
  }
  dynamics.set(f, dy);
}

function reach(entries) {
  const seen = new Set();
  const stack = [...entries];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const n of statics.get(f) || []) stack.push(n);
  }
  return seen;
}

const allDynamic = new Set([...dynamics.values()].flatMap((s) => [...s]));
const rel = (f) => path.relative(SRC, f).split(path.sep).join('/');

const AREAS = {};
for (const f of files) {
  const m = rel(f).match(/^pages\/([a-z]+)\/routes\.ts$/);
  if (m) AREAS[m[1]] = new Set(dynamics.get(f));
}
const EVENT_PAGE = path.join(SRC, 'pages/EventPage.vue');
const REVIEW = path.join(SRC, 'pages/ReviewWindow.vue');
AREAS.event = new Set([EVENT_PAGE, ...[...reach([EVENT_PAGE])].flatMap((x) => [...(dynamics.get(x) || [])]).filter((x) => x !== REVIEW)]);
AREAS.review = new Set([REVIEW]);
AREAS.chat = new Set([path.join(SRC, 'pages/chat/ChatPage.vue'), path.join(SRC, 'components/chat/ChatDock.vue')]);
for (const [k, v] of Object.entries(AREAS)) for (const [k2, v2] of Object.entries(AREAS)) if (k !== k2) for (const x of v) if (v2.has(x)) { v.delete(x); v2.delete(x); }

const areaEntries = new Set(Object.values(AREAS).flatMap((s) => [...s]));
const otherEntries = [...allDynamic].filter((f) => !areaEntries.has(f));
const mainReach = reach([path.join(SRC, 'main.ts'), ...otherEntries]);
const areaReach = Object.fromEntries(Object.entries(AREAS).map(([k, s]) => [k, reach(s)]));
const onlyFiles = {};
for (const [k, r] of Object.entries(areaReach)) {
  onlyFiles[k] = [...r].filter((f) => !mainReach.has(f) && Object.entries(areaReach).every(([k2, r2]) => k2 === k || !r2.has(f)));
}

const wordsOf = (s) => new Set(s.match(/[A-Za-z0-9_-]+/g) || []);
const areaFiles = new Set(Object.values(onlyFiles).flat());
const elsewhere = [...files.filter((f) => !areaFiles.has(f)).map((f) => code.get(f)),
  ...['apps/api/src', 'packages/core/src', 'packages/shared/src'].flatMap((d) => walk(path.join(REPO, d), ['.ts', '.js', '.vue'])).map((f) => fs.readFileSync(f, 'utf8')),
  fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')].join('\n');
const mainWords = wordsOf(elsewhere);
const mainPrefixes = [...new Set([...elsewhere.matchAll(/([a-z][a-z0-9-]*-)(?:<%[=-]|\$\{|'\s*\+|"\s*\+)/g)].map((m) => m[1]))];
const areaWords = Object.fromEntries(Object.entries(onlyFiles).map(([k, fs2]) => [k, wordsOf(fs2.map((f) => code.get(f)).join('\n'))]));
const prefixesOf = (t) => [...new Set([...t.matchAll(/([a-z][a-z0-9-]*-)(?:<%[=-]|\$\{|'\s*\+|"\s*\+)/g)].map((m) => m[1]))];
const areaPrefixes = Object.fromEntries(Object.entries(onlyFiles).map(([k, fs2]) => [k, prefixesOf(fs2.map((f) => code.get(f)).join('\n'))]));
const allWords = new Set([...mainWords, ...Object.values(areaWords).flatMap((w) => [...w])]);
const fits = (cls, p) => cls.startsWith(p) && (!/^(z-|is-|zury-)/.test(p) || allWords.has(cls.slice(p.length)) || /^\d+$/.test(cls.slice(p.length)));
const ownerOf = (cls) => {
  if (mainWords.has(cls) || mainPrefixes.some((p) => fits(cls, p))) return null;
  const owners = Object.keys(areaWords).filter((k) => areaWords[k].has(cls) || areaPrefixes[k].some((p) => fits(cls, p)));
  return owners.length === 1 ? owners[0] : null;
};

const classesIn = (sel) => [...sel.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => m[1].replace(/\\/g, ''));
const plain = (sel) => sel.replace(/:(not|where|is|has)\((?:[^()]|\([^()]*\))*\)/g, '');

const PARTS = ['event', 'review', 'home', 'tools', 'admin'];

const fileWords = files.map((f) => { const w = wordsOf(code.get(f)); for (const d of statics.get(f) || []) if (d.endsWith('.vue')) for (const x of wordsOf(code.get(d))) w.add(x); return w; });
const filesOf = new Map();
const filesWith = (word) => {
  if (!filesOf.has(word)) { const set = new Set(); fileWords.forEach((w, i) => { if (w.has(word)) set.add(i); }); filesOf.set(word, set); }
  return filesOf.get(word);
};
const inFiles = (cls) => { let common = null; for (const c of cls) { const fs2 = filesWith(c); common = common ? new Set([...common].filter((i) => fs2.has(i))) : new Set(fs2); if (!common.size) return false; } return true; };

const compName = (f) => path.basename(f, '.vue');
const kebab = (n) => n.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const tagsOf = (src) => [...(src.match(/<template>[^]*<\/template>/) || [''])[0].matchAll(/<([A-Za-z][\w-]*)((?:\s+[^\s=>\/]+(?:=(?:"[^"]*"|'[^']*'))?)*)\s*\/?>/g)]
  .map((m) => ({ tag: m[1], cls: [...m[2].matchAll(/(?:^|\s)(?::class|v-bind:class|class)=("[^"]*"|'[^']*')/g)].flatMap((x) => x[1].match(/[A-Za-z0-9_-]+/g) || []) }));
const roots = new Map();
for (const f of files) if (f.endsWith('.vue')) { const t = tagsOf(code.get(f)); if (t.length) roots.set(compName(f), t[0].cls); }
const elems = [];
for (const f of files) if (f.endsWith('.vue')) for (const { tag, cls } of tagsOf(code.get(f))) {
  const name = /[A-Z]/.test(tag[0]) ? tag : [...roots.keys()].find((n) => kebab(n) === tag);
  elems.push(new Set([...cls, ...((name && roots.get(name)) || [])]));
}
const inAttr = new Set(elems.flatMap((e) => [...e]));
const together = (k, mk) => {
  const a = k.subj; const b = mk.subj;
  if (!a.length || !b.length) return true;
  const all = [...new Set([...a, ...b])];
  if (!k.own || !mk.own || all.some((c) => !inAttr.has(c))) return inFiles(all);
  return elems.some((e) => all.every((c) => e.has(c)));
};
const RANK = { main: 0, review: 2 };
const rankOf = (area) => RANK[area] ?? 1;

function specificity(sel) {
  const p = sel.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '').replace(/::?[a-z-]+\((?:[^()]|\([^()]*\))*\)/g, (m) => (m.startsWith('::') ? ' x' : ' .x')).replace(/::[a-z-]+/g, ' x');
  const ids = (p.match(/#[\w-]+/g) || []).length;
  const cls = (p.match(/\.[\w-]+|\[[^\]]*\]|:[a-z-]+/g) || []).length;
  const els = (p.replace(/\.[\w-]+|\[[^\]]*\]|:[a-z-]+|#[\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
  return ids * 10000 + cls * 100 + els;
}
const subjectOf = (sel) => { const parts = plain(sel).trim().split(/\s*[\s>+~]\s*/); const own = classesIn(parts[parts.length - 1] || ''); return own.length ? { own: true, subj: own } : { own: false, subj: classesIn(plain(sel)) }; };

function split(css) {
  const postcss = require(require.resolve('postcss', { paths: [ROOT] }));
  const root = postcss.parse(css);
  const outs = Object.fromEntries(PARTS.map((k) => [k, postcss.root()]));
  const moved = Object.fromEntries(PARTS.map((k) => [k, 0]));
  const rules = [];
  root.walkRules((rule) => {
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) if (p.type === 'atrule' && /keyframes|font-face/.test(p.name)) return;
    let area = null;
    for (const sel of rule.selectors) {
      const owners = new Set(classesIn(plain(sel)).map(ownerOf).filter(Boolean));
      if (owners.size !== 1) { area = null; break; }
      const a = [...owners][0];
      if (area && area !== a) { area = null; break; }
      area = a;
    }
    if (area && !PARTS.includes(area)) area = null;
    const props = new Set(); rule.walkDecls((d) => { const p = d.prop.toLowerCase(); props.add((p.startsWith('--') ? p : p.replace(/^-(webkit|moz|ms)-/, '').split('-')[0]) + (d.important ? '!' : '')); });
    rules.push({ rule, area: area || 'main', props, keys: rule.selectors.map((sel) => ({ spec: specificity(sel), ...subjectOf(sel) })) });
  });
  const index = new Map();
  rules.forEach((r, i) => { r.i = i; for (const k of r.keys) for (const p of r.props) { const key = p + '|' + k.spec; if (!index.has(key)) index.set(key, []); index.get(key).push(r); } });
  for (let changed = true; changed;) {
    changed = false;
    for (const r of rules) {
      if (r.area === 'main') continue;
      const clash = r.keys.some((k) => [...r.props].some((p) => (index.get(p + '|' + k.spec) || []).some((m) => m.i > r.i && rankOf(m.area) < rankOf(r.area) && m.keys.some((mk) => mk.spec === k.spec && together(k, mk)))));
      if (clash) { r.area = 'main'; changed = true; }
    }
  }
  for (const r of rules) {
    if (r.area === 'main') continue;
    const chain = [];
    for (let p = r.rule.parent; p && p.type !== 'root'; p = p.parent) chain.unshift(p);
    let target = outs[r.area];
    for (const at of chain) {
      const last = target.last;
      if (last && last.type === 'atrule' && last.name === at.name && last.params === at.params) target = last;
      else { const n = postcss.atRule({ name: at.name, params: at.params }); target.append(n); target = n; }
    }
    target.append(r.rule.clone());
    r.rule.remove();
    moved[r.area] += 1;
  }
  root.walkAtRules((at) => { if (!/keyframes|font-face|import|charset|layer/.test(at.name) && at.nodes && !at.nodes.length) at.remove(); });
  const flat = (r) => r.toString().replace(/\s*\n\s*/g, '').replace(/;\}/g, '}');
  return { main: flat(root), areas: Object.fromEntries(Object.entries(outs).map(([k, r]) => [k, flat(r)])), moved, onlyFiles: Object.fromEntries(Object.entries(onlyFiles).map(([k, v]) => [k, v.map(rel)])) };
}

module.exports = { split, PARTS };
