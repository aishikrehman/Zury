// A calendar feed (.ics) of one person's deadlines in the events they take part in, review or organize
//. Calendar apps fetch it without a login, so its
// address carries a signed key instead (it shows only event titles and dates, which are public anyway).
import crypto from 'crypto';
import { prisma } from '@zury/db';
import { env } from '../../config';

const secret = () => process.env.CERT_SECRET || env.sessionSecret;
const keyOf = (userId: number) => crypto.createHmac('sha256', secret()).update('zury-ics:' + userId).digest('base64url').slice(0, 20);
export const feedPath = (userId: number) => `/calendar/${userId}-${keyOf(userId)}.ics`;

/** The person a feed token ("12-abc…", without .ics) belongs to, or null. */
export function check(token: string): number | null {
  const m = /^(\d+)-([A-Za-z0-9_-]{20})$/.exec(String(token || ''));
  if (!m) return null;
  const id = Number(m[1]);
  return crypto.timingSafeEqual(Buffer.from(keyOf(id)), Buffer.from(m[2])) ? id : null;
}

const esc = (s: unknown) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 octets fold (RFC 5545).
function fold(line: string): string {
  const out: string[] = [];
  let buf = Buffer.from(line, 'utf8');
  while (buf.length > 74) {
    let cut = 74;
    while (cut > 0 && (buf[cut] & 0xc0) === 0x80) cut -= 1;
    out.push(buf.subarray(0, cut).toString('utf8'));
    buf = buf.subarray(cut);
  }
  out.push(buf.toString('utf8'));
  return out.join('\r\n ');
}

const DATES: Record<string, [string, string][]> = {
  participant: [['registrationClosesAt', 'Registration closes'], ['submissionDeadline', 'Submission deadline'], ['endDate', 'Event ends'], ['appealDeadline', 'Appeal deadline']],
  jury: [['reviewOpensAt', 'Review opens'], ['reviewDeadline', 'Review deadline']],
  organizer: [['startDate', 'Event starts'], ['endDate', 'Event ends'], ['reviewDeadline', 'Review deadline']],
};

export async function feed(userId: number, { site, t = (s: string) => s }: { site: string; t?: (s: string) => string }): Promise<string> {
  const since = new Date(Date.now() - 60 * 86400000);
  const rows = await prisma.contestMembership.findMany({
    where: { userId, status: 'active', role: { in: Object.keys(DATES) }, contest: { deletedAt: null, status: { notIn: ['draft', 'cancelled'] } } },
    select: { role: true, contest: { select: { id: true, title: true, path: true, startDate: true, endDate: true, registrationClosesAt: true, submissionDeadline: true, reviewOpensAt: true, reviewDeadline: true, appealDeadline: true } } },
  });
  const seen = new Set<string>();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zury//Deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(t('Zury deadlines'))}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  const now = stamp(new Date());
  for (const { role, contest } of rows) {
    const c = contest as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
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
