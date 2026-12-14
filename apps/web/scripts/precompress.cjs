const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DIST = path.join(__dirname, '..', 'dist');
const WANT = /\.(js|css|svg|json|webmanifest|txt)$/;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (WANT.test(e.name) && fs.statSync(p).size >= 1024) out.push(p);
  }
  return out;
}

function stale(file, packed) {
  try { return fs.statSync(packed).mtimeMs < fs.statSync(file).mtimeMs; } catch { return true; }
}

function precompress(files) {
  let n = 0;
  for (const file of files || (fs.existsSync(DIST) ? walk(DIST) : [])) {
    if (!fs.existsSync(file)) continue;
    const br = file + '.br';
    const gz = file + '.gz';
    if (!stale(file, br) && !stale(file, gz)) continue;
    const body = fs.readFileSync(file);
    fs.writeFileSync(br, zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }));
    fs.writeFileSync(gz, zlib.gzipSync(body, { level: 9 }));
    n += 1;
  }
  return n;
}

module.exports = { precompress, DIST };
if (require.main === module) console.log(`precompressed: ${precompress()} files`);
