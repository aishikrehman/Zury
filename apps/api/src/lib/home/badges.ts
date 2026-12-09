// Badges and levels across all events: milestones in accepted articles,
// accepted words, reviews, events taken part in and events organized. Each track has steps; one's level is the
// number of steps reached, plus one. A reached badge also comes as wikitext (a small medal box) for one's user page.

export const TRACKS = [
  { key: 'accepted', icon: 'circle-check', color: 'green', label: 'Accepted articles', steps: [1, 10, 50, 100, 250, 500, 1000] },
  { key: 'words', icon: 'letter-case', color: 'purple', label: 'Accepted words', steps: [1000, 10000, 50000, 100000, 250000, 500000, 1000000] },
  { key: 'reviews', icon: 'grid-scan', color: 'orange', label: 'Reviews', steps: [10, 100, 500, 1000, 2500, 5000, 10000] },
  { key: 'events', icon: 'calendar-event', color: 'blue', label: 'Events taken part in', steps: [1, 3, 5, 10, 25, 50] },
  { key: 'organized', icon: 'briefcase', color: 'teal', label: 'Events organized', steps: [1, 3, 5, 10, 25] },
];

export type Badge = (typeof TRACKS)[number] & { n: number; step: number; of: number; at: number; next: number | null; pct: number };

/** numbers: { accepted, words, reviews, events, organized } */
export function of(numbers: Record<string, number>) {
  const badges: Badge[] = TRACKS.map((tr) => {
    const n = Number(numbers[tr.key]) || 0;
    const reached = tr.steps.filter((s) => n >= s);
    const next = tr.steps.find((s) => n < s) || null;
    const prev = reached.length ? reached[reached.length - 1] : 0;
    return { ...tr, n, step: reached.length, of: tr.steps.length, at: prev, next, pct: next ? Math.max(0, Math.min(100, Math.round(((n - prev) / (next - prev)) * 100))) : 100 };
  });
  const steps = badges.reduce((a, b) => a + b.step, 0);
  const all = TRACKS.reduce((a, t) => a + t.steps.length, 0);
  // The badge nearest to its next step, as a gentle "next goal".
  const goal = badges.filter((b) => b.next).sort((a, b) => b.pct - a.pct)[0] || null;
  return { level: steps + 1, steps, all, badges, goal };
}

/** A medal box in plain wikitext (no local templates needed), for one's own user page. */
export function wikitext(badge: Badge, { username, t = (s: string) => s, fmt = (n: number) => String(n), site = 'https://zury.toolforge.org' }: { username: string; t?: (s: string, v?: Record<string, unknown>) => string; fmt?: (n: number) => string; site?: string }) {
  const line = t('{n} {what}', { n: fmt(badge.at), what: t(badge.label).toLowerCase() });
  return [
    '{| style="border:1px solid #c8ccd1; background:#f8f9fa; border-radius:6px; padding:4px; margin:4px 0"',
    '| style="vertical-align:middle; padding:4px" | [[File:Original Barnstar Hires.png|48px|link=]]',
    `| style="vertical-align:middle; padding:4px 8px" | '''${t('Zury badge')}: ${line}'''<br /><small>${username} · ${t('Step {n} of {m}', { n: fmt(badge.step), m: fmt(badge.of) })} · [${site} ${t('Zury')}]</small>`,
    '|}',
  ].join('\n');
}
