// Draws the app icons (PNG) from the logo's shapes: two thick rounded strokes and a dot, black on white.
// node scripts/make-app-icons.js  →  public/images/app-192.png, app-512.png, app-maskable-512.png, apple-touch.png
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// The logo in its 64×64 box.
const SEGS = [[12, 52, 49, 15, 6.5], [42, 53, 52, 43, 6.5]];
const DOT = [15, 15, 8];

function distSeg(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1; const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Coverage of the mark at a point in logo units (0..1), anti-aliased over one pixel (unit = pixel size).
function cover(x, y, unit) {
  let d = Math.hypot(x - DOT[0], y - DOT[1]) - DOT[2];
  for (const s of SEGS) d = Math.min(d, distSeg(x, y, s) - s[4]);
  return Math.max(0, Math.min(1, 0.5 - d / unit));
}

function crc32(buf) {
  let c; const table = crc32.t || (crc32.t = Array.from({ length: 256 }, (_, n) => { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// size: pixels; pad: share of the side left empty around the mark (maskable icons need ~20%).
function draw(size, pad) {
  const inner = size * (1 - 2 * pad);
  const unit = 64 / inner;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 3 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      // 4 samples per pixel for smoother edges.
      let a = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const x = ((px + ox - size * pad) / inner) * 64;
        const y = ((py + oy - size * pad) / inner) * 64;
        a += cover(x, y, unit * 2);
      }
      const v = Math.round(255 * (1 - a / 4));
      const o = py * (size * 3 + 1) + 1 + px * 3;
      raw[o] = v; raw[o + 1] = v; raw[o + 2] = v;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const out = path.join(__dirname, '..', 'public', 'images');
for (const [name, size, pad] of [['app-192.png', 192, 0.14], ['app-512.png', 512, 0.14], ['app-maskable-512.png', 512, 0.24], ['apple-touch.png', 180, 0.16]]) {
  fs.writeFileSync(path.join(out, name), draw(size, pad));
  console.log(name);
}
