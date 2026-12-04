// Web Push: a bell notification also reaches the phone or computer of people who turned it on, even
// with Zury closed. Done with Node's own crypto (RFC 8291 message encryption, RFC 8292 VAPID); no library.
// The server's key pair comes from the app's secret, so it stays the same across restarts and needs no setting.
// Subscriptions are kept with the person's preferences (uiPrefs.push, at most five devices).
const crypto = require('crypto');
const prisma = require('../config/prisma');
const env = require('../config/env');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const MAX_DEVICES = 5;
// Only the browsers' own push services (never an address a person could point at something else).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/, /^android\.googleapis\.com$/];

let keys = null;
function vapid() {
  if (keys) return keys;
  const secret = process.env.CERT_SECRET || env.sessionSecret;
  const d = crypto.createHash('sha256').update('zury-vapid:' + secret).digest();
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  keys = { publicKey: b64u(pub), key };
  return keys;
}
const publicKey = () => vapid().publicKey;

function okEndpoint(url) {
  try { const u = new URL(url); return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname)); } catch { return false; }
}

function jwt(audience, subject) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: vapid().key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

// The message, encrypted for one device (aes128gcm, one record).
function encrypt(sub, payload) {
  const uaPublic = Buffer.from(sub.keys.p256dh, 'base64url');
  const authSecret = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

// Sends to one device: 'ok', 'gone' (forget it) or 'failed'.
async function sendOne(sub, message, site) {
  if (!sub || !okEndpoint(sub.endpoint) || !sub.keys) return 'gone';
  try {
    const aud = new URL(sub.endpoint).origin;
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { TTL: '86400', Urgency: 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: `vapid t=${jwt(aud, site || 'https://zury.toolforge.org')}, k=${publicKey()}` },
      body: encrypt(sub, JSON.stringify(message)),
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 404 || r.status === 410) return 'gone';
    return r.ok ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}

const devicesOf = (prefs) => (Array.isArray(prefs.push) ? prefs.push : []);
const readPrefs = (raw) => { try { return JSON.parse(raw || '{}') || {}; } catch { return {}; } };

async function update(userId, fn) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { uiPrefs: true } });
  if (!u) return;
  const p = readPrefs(u.uiPrefs);
  p.push = fn(devicesOf(p)).slice(-MAX_DEVICES);
  if (!p.push.length) delete p.push;
  await prisma.user.update({ where: { id: userId }, data: { uiPrefs: JSON.stringify(p) } });
}

function subscribe(userId, sub) {
  if (!sub || !okEndpoint(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return Promise.resolve(false);
  const clean = { endpoint: String(sub.endpoint).slice(0, 1000), keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 100) } };
  return update(userId, (list) => [...list.filter((s) => s.endpoint !== clean.endpoint), clean]).then(() => true);
}
const unsubscribe = (userId, endpoint) => update(userId, (list) => list.filter((s) => s.endpoint !== endpoint));

// To these people's devices, each in their own language: { message, params, link } as in the bell.
async function toUsers(userIds, { message, params = {}, link = '' }) {
  const ids = [...new Set([].concat(userIds).filter(Boolean))];
  if (!ids.length) return;
  const users = await prisma.user.findMany({ where: { id: { in: ids }, uiPrefs: { contains: '"push"' } }, select: { id: true, uiPrefs: true, preferredLanguage: true } });
  const { translator } = require('../i18n');
  const site = env.siteUrl || process.env.SITE_URL || '';
  for (const u of users) {
    const devices = devicesOf(readPrefs(u.uiPrefs));
    if (!devices.length) continue;
    const t = translator(u.preferredLanguage || 'en');
    const body = t(message, Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))).replace(/\{(\w+)\}/g, (m, k) => (k in params ? params[k] : m));
    const results = await Promise.all(devices.map((d) => sendOne(d, { title: 'Zury', body: body.slice(0, 300), url: link || '/notifications' }, site)));
    const gone = devices.filter((d, i) => results[i] === 'gone').map((d) => d.endpoint);
    if (gone.length) await update(u.id, (list) => list.filter((s) => !gone.includes(s.endpoint)));
  }
}

module.exports = { publicKey, subscribe, unsubscribe, toUsers, sendOne, okEndpoint, encrypt };
