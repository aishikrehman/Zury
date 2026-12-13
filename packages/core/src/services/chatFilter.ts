export type Blocked = { reason: 'abuse' | 'phone' | 'email' | 'shortlink'; message: string };

const ABUSE = [
  'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bitch', 'bastard', 'asshole', 'cunt', 'slut', 'whore', 'dickhead',
  'chutiya', 'madarchod', 'behenchod', 'bhenchod', 'bhosdike', 'randi', 'gandu', 'harami',
  'চুদ', 'চুদি', 'চোদা', 'চুদা', 'খানকি', 'মাগি', 'মাগী', 'বেশ্যা', 'হারামজাদা', 'হারামি', 'শুয়োরের', 'কুত্তার', 'বাইনচোদ', 'মাদারচোদ', 'গান্ডু', 'বালের',
  'चूतिया', 'मादरचोद', 'बहनचोद', 'भोसड़ी', 'रंडी', 'हरामी', 'गांडू',
];
const STEMS = ['fuck', 'চুদ', 'চোদ', 'मादरचोद', 'बहनचोद'];
const SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rebrand.ly', 'ow.ly', 'shorturl.at', 'tiny.cc', 'rb.gy', 's.id', 'v.gd', 'buff.ly', 'adf.ly', 'shorte.st', 'bl.ink', 'lnkd.in', 'tiny.one', 'clck.ru', 'qr.ae', 'u.to'];

const latinDigits = (s: string) => s.replace(/\p{Nd}/gu, (d) => {
  const c = d.codePointAt(0)!;
  for (const z of [0x30, 0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x1c50, 0xff10]) if (c >= z && c <= z + 9) return String(c - z);
  return d;
});

export function screen(text: string): Blocked | null {
  const plain = latinDigits(String(text || '')).normalize('NFC');
  const lower = plain.toLowerCase();
  const words = lower.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if (words.some((w) => ABUSE.includes(w) || STEMS.some((s) => w.startsWith(s)))) return { reason: 'abuse', message: 'Please keep the chat polite: that message has a rude word.' };
  if (/[\w.+-]+@[\w-]+\.[\w.-]{2,}/.test(lower)) return { reason: 'email', message: 'Do not share email addresses in the chat. Use Special:EmailUser on the wiki instead.' };
  const runs = plain.match(/\+?\d[\d\s().-]{8,}\d/g) || [];
  if (runs.some((r) => r.replace(/\D/g, '').length >= 10 && r.replace(/\D/g, '').length <= 15 && !/^\d{4}[-–]\d{2}[-–]\d{2}/.test(r.trim()))) return { reason: 'phone', message: 'Do not share phone numbers in the chat.' };
  const hosts = [...lower.matchAll(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[/\s?#]|$)/g)].map((m) => m[1]);
  if (hosts.some((h) => SHORTENERS.includes(h))) return { reason: 'shortlink', message: 'Short links hide where they go: paste the full address instead.' };
  return null;
}
