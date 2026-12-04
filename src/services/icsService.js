// A calendar feed (.ics) of one person's deadlines in the events they take part in, review or
// organize. Calendar apps fetch it without a login, so its address carries a signed key instead
// (it shows only event titles and dates, which are public anyway).
const crypto = require('crypto');
const prisma = require('../config/prisma');
const env = require('../config/env');

const secret = () => process.env.CERT_SECRET || env.sessionSecret;
const keyOf = (userId) => crypto.createHmac('sha256', secret()).update('zury-ics:' + userId).digest('base64url').slice(0, 20);
const feedPath = (userId) => `/calendar/${userId}-${keyOf(userId)}.ics`;

function check(token) {
  const m = /^(\d+)-([A-Za-z0-9_-]{20})$/.exec(String(token || ''));
  if (!m) return null;
  const id = Number(m[1]);
  const want = keyOf(id);
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2])) ? id : null;
}

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 octets fold (RFC 5545).
function fold(line) {
  const out = [];
  let buf = Buffer.from(line, 'utf8');
  while (buf.length > 74) {
    let cut = 74;
    while (cut > 0 && (buf[cut] & 0xc0) === 0x80) cut -= 1; // never split a character
    out.push(buf.slice(0, cut).toString('utf8'));
    buf = buf.slice(cut);
  }
  out.push(buf.toString('utf8'));
  return out.join('\r\n ');
}

// Which dates matter to which role.
const DATES = {
  participant: [['registrationClosesAt', 'Registration closes'], ['submissionDeadline', 'Submission deadline'], ['endDate', 'Event ends'], ['appealDeadline', 'Appeal deadline']],
  jury: [['reviewOpensAt', 'Review opens'], ['reviewDeadline', 'Review deadline']],
  organizer: [['startDate', 'Event starts'], ['endDate', 'Event ends'], ['reviewDeadline', 'Review deadline']],
};

async function feed(userId, { site, t = (s) => s }) {
  const since = new Date(Date.now() - 60 * 86400000);
  const rows = await prisma.contestMembership.findMany({
    where: { userId, status: 'active', role: { in: Object.keys(DATES) }, contest: { deletedAt: null, status: { notIn: ['draft', 'cancelled'] } } },
    select: { role: true, contest: { select: { id: true, title: true, path: true, startDate: true, endDate: true, registrationClosesAt: true, submissionDeadline: true, reviewOpensAt: true, reviewDeadline: true, appealDeadline: true } } },
  });
  const seen = new Set();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zury//Deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(t('Zury deadlines'))}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  const now = stamp(new Date());
  for (const { role, contest: c } of rows) {
    for (const [key, label] of DATES[role]) {
      const at = c[key];
      if (!at || new Date(at) < since) continue;
      const uid = `${c.id}-${key}@zury`;
      if (seen.has(uid)) continue;
      seen.add(uid);
      const end = new Date(at);
      const start = new Date(end.getTime() - 30 * 60000);
      const url = `${site}${c.path || `/contest/${c.id}`}`;
      lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${now}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
        fold(`SUMMARY:${esc(`${t(label)}: ${c.title}`)}`), fold(`URL:${url}`), fold(`DESCRIPTION:${esc(url)}`),
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', fold(`DESCRIPTION:${esc(`${t(label)}: ${c.title}`)}`), 'END:VALARM',
        'END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

const EVENT_DATES = [['registrationClosesAt', 'Registration closes'], ['submissionDeadline', 'Submission deadline'], ['reviewDeadline', 'Review deadline'], ['appealDeadline', 'Appeal deadline']];

function eventFile(c, { site, t = (s) => s }) {
  const url = `${site}${c.path || `/contest/${c.id}`}`;
  const now = stamp(new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zury//Event//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const add = (uid, start, end, summary, alarm) => {
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${now}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, fold(`SUMMARY:${esc(summary)}`), fold(`URL:${url}`), fold(`DESCRIPTION:${esc(url)}`));
    if (alarm) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', fold(`DESCRIPTION:${esc(summary)}`), 'END:VALARM');
    lines.push('END:VEVENT');
  };
  if (c.startDate && c.endDate) add(`${c.id}-event@zury`, c.startDate, c.endDate, c.title, false);
  for (const [key, label] of EVENT_DATES) {
    if (!c[key]) continue;
    const end = new Date(c[key]);
    add(`${c.id}-${key}@zury`, new Date(end.getTime() - 30 * 60000), end, `${t(label)}: ${c.title}`, true);
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

// Links that open the event in Google's or Outlook's "new event" page (the reader's own account).
function addLinks(c, site) {
  if (!c.startDate || !c.endDate) return null;
  const url = `${site}${c.path || ''}`;
  const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return {
    google: `https://calendar.google.com/calendar/render?${q({ action: 'TEMPLATE', text: c.title, dates: `${stamp(c.startDate)}/${stamp(c.endDate)}`, details: url })}`,
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${q({ path: '/calendar/action/compose', rru: 'addevent', subject: c.title, startdt: new Date(c.startDate).toISOString(), enddt: new Date(c.endDate).toISOString(), body: url })}`,
  };
}

module.exports = { feedPath, check, feed, eventFile, addLinks };
