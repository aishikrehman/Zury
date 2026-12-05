const path = require('path');
const express = require('express');
const session = require('express-session');
const expressLayouts = require('express-ejs-layouts');

const env = require('./config/env');
const format = require('./utils/format');
const contestLabels = require('./utils/contestLabels');
const { PLATFORM_ROLES, EVENT_ROLES } = require('./permissions/registry');
const { TIMEZONES, dayStartOptions, offsetOf } = require('./utils/time');
const { FEATURE_FIELDS, DATE_FIELDS, PARTICIPATION_MODES, defaultSettings } = require('./services/contestFormService');
const { EVENT_TYPES } = require('./events/eventTypes');

// Switches each event type starts with, so the form can follow a change of type.
const FEATURE_DEFAULTS = Object.fromEntries(
  Object.keys(EVENT_TYPES).map((t) => {
    const d = defaultSettings(t);
    const keys = [...FEATURE_FIELDS.map(([k]) => k), 'registrationRequired'];
    return [t, Object.fromEntries(keys.map((k) => [k, !!d[k]]))];
  }),
);
const { eventWikiScope } = require('./services/permissionService');
const { attachUser } = require('./middleware/auth');
const { csrfProtection } = require('./middleware/csrf');
const { flashMessages } = require('./middleware/flash');
const { displayPreferences } = require('./middleware/display');
const { i18n } = require('./middleware/i18n');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { securityHeaders, rateLimit } = require('./middleware/security');
const { PrismaSessionStore } = require('./config/sessionStore');
const prisma = require('./config/prisma');

const app = express();
app.disable('x-powered-by');

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');

// Toolforge puts its proxies (the front proxy, then the cluster ingress) in front of the app, all on
// private networks: trusting private addresses, however many hops, gives the visitor's own address
// (rate limits per person) and secure cookies; a visitor can't fake it, as their own hop is public.
if (env.nodeEnv === 'production') app.set('trust proxy', 'loopback, linklocal, uniquelocal');

app.use(securityHeaders);

// One line per request in production (static files excluded), for the host's log.
if (env.nodeEnv === 'production') {
  app.use((req, res, next) => {
    if (/^\/(vendor|css|js|images|fonts|icons)\//.test(req.path)) return next();
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      console.log(`${req.method} ${req.originalUrl.split('?')[0].replace(/^\/calendar\/[^/]+/, '/calendar/…')} ${res.statusCode} ${ms.toFixed(0)}ms`);
    });
    next();
  });
}

// For uptime checks: the app is up and the database answers.
app.get('/healthz', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'database unavailable' });
  }
});

Object.assign(app.locals, format, contestLabels, { EVENT_TYPES, FEATURE_DEFAULTS }, {
  PLATFORM_ROLES,
  EVENT_ROLES,
  TIMEZONES,
  dayStartOptions,
  offsetOf,
  FEATURE_FIELDS,
  DATE_FIELDS,
  PARTICIPATION_MODES,
  eventWikiScope,
});

// Pages and text files go out compressed; Toolforge's proxy leaves HTML as it is.
// Compressed, except live streams (chat), which must go out at once.
const compression = require('compression');
app.use(compression({ filter: (req, res) => (/event-stream/.test(String(res.getHeader('Content-Type') || '')) || req.path.endsWith('/stream') ? false : compression.filter(req, res)) }));
// Each start gets a new asset version: files asked for with ?v= can be cached for a year.
app.locals.assetV = Date.now().toString(36);
app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: env.nodeEnv === 'production' ? '1d' : 0,
  setHeaders: (res, file) => {
    if (env.nodeEnv === 'production' && res.req.query.v) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (/[\\/]sw\.js$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
// Self-hosted: Toolforge forbids loading assets from third-party CDNs.
const vendor = (pkg) => express.static(path.join(__dirname, '..', 'node_modules', pkg, 'dist'), { maxAge: '30d' });
app.use('/vendor/tabler', vendor('@tabler/core'));
app.use('/vendor/apexcharts', vendor('apexcharts'));
// Noto Serif Bengali, for article titles. The page font, Google Sans, is in public/fonts.
app.use('/vendor/noto-bengali', express.static(path.join(__dirname, '..', 'node_modules', '@fontsource-variable', 'noto-serif-bengali'), { maxAge: '30d' }));

// Defaults so the layout can always render, even for early errors.
app.use((req, res, next) => {
  res.locals.currentUser = null;
  // English until the language is known (errors can happen before that).
  Object.assign(res.locals, { t: require('./i18n').translator('en'), lang: require('./i18n').LANGUAGES.en, LANGUAGES: require('./i18n').LANGUAGES, formatNumber: (n) => String(n), clientStrings: '{}', th: (text) => text, h: (v) => String(v), tn: (one, other, n) => (n === 1 ? one : other).replace('{n}', n) });
  res.locals.csrfToken = '';
  res.locals.features = require('./services/featureService').now();
  res.locals.can = () => false;
  res.locals.currentPath = req.path;
  // The full address (with its ?query), so links like the language switch can come back to the same view.
  res.locals.currentUrl = req.originalUrl || req.url;
  res.locals.query = req.query || {};
  // The site's own address, for canonical links and sharing cards.
  res.locals.siteOrigin = `${req.protocol}://${req.get('host')}`;
  res.locals.ui = require('./config/displayOptions').read({});
  res.locals.uiClasses = '';
  res.locals.DISPLAY_SWITCHES = require('./config/displayOptions').SWITCHES;
  // Lists as cards or as a table (the filter bar's switch): one choice for every list, kept on this device.
  if (req.method === 'GET' && ['cards', 'table'].includes(req.query.view)) {
    res.cookie('zury_view', req.query.view, { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', httpOnly: true });
    const rest = new URLSearchParams(req.query); rest.delete('view');
    return res.redirect(require('./utils/safePath').localOr(req.path, '/') + (rest.toString() ? '?' + rest : ''));
  }
  const viewCk = String(req.headers.cookie || '').match(/(?:^|;\s*)zury_view=(\w+)/) || String(req.headers.cookie || '').match(/(?:^|;\s*)zury_ed_view=(\w+)/);
  res.locals.asTable = !!viewCk && viewCk[1] === 'table';
  next();
});

// Certificate designs are whole SVG files (pictures inside them too): those forms may be larger.
const smallForms = express.urlencoded({ extended: false, limit: '200kb' });
const designForms = express.urlencoded({ extended: false, limit: '12mb' });
app.use((req, res, next) => (/\/certificates(\/\d+\/update|\/preview)?$/.test(req.path) ? designForms : smallForms)(req, res, next));
app.use(express.json({ limit: '100kb' }));

// Per-IP limits: generous for browsing, tighter for changes, login and lookups.
app.use(rateLimit({ windowMs: 60 * 1000, max: 600 }));
app.use(rateLimit({ windowMs: 60 * 1000, max: 60, methods: ['POST'] }));
app.use(['/login', '/oauth'], rateLimit({ windowMs: 10 * 60 * 1000, max: 30 }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 120 }));

// Sessions live in the database so logins survive restarts.
app.use(
  session({
    name: 'zury.sid',
    secret: env.sessionSecret,
    store: new PrismaSessionStore({ prune: env.nodeEnv !== 'test' }),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.nodeEnv === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    },
  }),
);

app.use(attachUser);
app.use(i18n);
// Wiki and language names (English and the language's own) for the views.
app.use(async (req, res, next) => {
  try {
    const names = await require('./wiki/catalogService').names();
    const esc = require('./utils/text').escapeHtml;
    const both = ({ name, localName }) => (localName ? `${name} · ${localName}` : name);
    Object.assign(res.locals, {
      // This site's own address (zury.toolforge.org, or wherever it runs).
      siteHost: req.get('host') || '',
      // Each event's project colour and icon (Wikipedia, Commons, Wikidata…).
      eventProject: require('./utils/projectStyle').eventProject,
      // An event's organizing groups by role ([{ role, name }]) and each one's page address.
      orgEntries: require('./services/organizerService').entriesOf,
      // An event's groups with those of its edition and series (theirs too): [{ role, name, from }].
      eventGroups: (c) => require('./services/organizerService').withLevels(c.organizingCommunity, c.editionOf && c.editionOf.organizingCommunity, (c.editionOf && c.editionOf.series && c.editionOf.series.organizingCommunity) || (c.series && c.series.organizingCommunity)),
      orgHref: (name) => '/organizers/' + encodeURIComponent(require('./services/organizerService').slugOf(name)),
      langName: (code) => (code ? names.language(code).name : ''),
      // The name in its own language when there is one ("বাংলা উইকিপিডিয়া").
      // Where an entry came from, when not from Zury itself: Feather or Fountain (a small mark before its title).
      srcMark: (x) => { let m = x && x.metadata; if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { m = null; } } const s = m && m.source; if (s === 'feather') return '<span class="z-esrc z-esrc-feather" title="Feather"><i class="ti ti-feather"></i></span>'; if (s === 'fountain') return '<span class="z-esrc z-esrc-fountain" title="Fountain"><svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg></span>'; return ''; },
      // How an event is tied to Feather or Fountain: brought by an umbrella (c._umb: its edition follows
      // one), synced on its own, only tracked, or made in Zury. { kind, site, on }.
      // Add-to-calendar links (Google, Outlook) for an event with dates.
      calLinks: (c) => require('./services/icsService').addLinks(c, `${req.protocol}://${req.get('host')}`),
      srcKinds: () => {
        const nib = '<svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg>';
        return [['all', '<i class="ti ti-list"></i>', 'All'], ['umbrella', '<i class="ti ti-feather"></i>', 'Feather bundle'], ['feather', '<i class="ti ti-feather"></i>', 'Feather'], ['fountain', nib, 'Fountain'], ['track', '<i class="ti ti-radar"></i>', 'Tracked'], ['zury', '<i class="ti ti-sparkles"></i>', 'Made in Zury']];
      },
      // One filter bar for every list of events (listFilter partial, listfilter.js): what each card carries,
      // and the bar's choices, only those the list actually has.
      lfEv: (c) => {
        const L = require('./utils/contestLabels');
        const status = Object.keys(L.STATUS_GROUPS).find((k) => L.STATUS_GROUPS[k].includes(c.status)) || c.status || '';
        const ws = ((c.wikis || []).map((w) => w.wiki).filter(Boolean)); if (!ws.length && c.primaryWiki) ws.push(c.primaryWiki);
        const orgs = [...new Set(res.locals.eventGroups(c).map((e) => e.name))];
        const a = { status, type: c.type || '', project: require('./utils/projectStyle').eventProject(c).key, wiki: '|' + ws.join('|') + '|', org: '|' + orgs.join('|') + '|',
          text: [c.title, ...orgs, ...ws.map((w) => res.locals.wikiLocal(w))].join(' ').toLowerCase(), date: c.startDate ? new Date(c.startDate).getTime() : 0, title: String(c.title || '').toLowerCase() };
        return Object.entries(a).map(([k, v]) => ` data-lf-${k}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`).join('');
      },
      lfEvFields: (list) => {
        const L = require('./utils/contestLabels'); const P = require('./utils/projectStyle').PROJECTS;
        const count = (f) => { const m = new Map(); for (const c of list) for (const v of [].concat(f(c))) if (v) m.set(v, (m.get(v) || 0) + 1); return m; };
        const wikisOf = (c) => { const ws = (c.wikis || []).map((w) => w.wiki).filter(Boolean); return ws.length ? ws : [c.primaryWiki]; };
        const stat = count((c) => Object.keys(L.STATUS_GROUPS).find((k) => L.STATUS_GROUPS[k].includes(c.status)) || c.status);
        const SL = { active: 'Active', upcoming: 'Upcoming', completed: 'Completed', draft: 'Draft' };
        const f = [
          { key: 'status', icon: 'circle-dot', label: 'Status', all: 'All', opts: [...stat.keys()].map((k) => [k, req.t(SL[k] || k)]) },
          { key: 'project', icon: 'apps', label: 'Project', all: 'All projects', opts: [...count((c) => require('./utils/projectStyle').eventProject(c).key).keys()].map((k) => [k, req.t((P[k] || {}).label || k)]) },
          { key: 'type', icon: 'filter', label: 'Type', all: 'All types', opts: [...count((c) => c.type).keys()].map((k) => [k, req.t(L.CONTEST_TYPES[k] || k)]) },
          { key: 'wiki', icon: 'world', label: 'Wiki', all: 'All wikis', opts: [...count(wikisOf).keys()].map((k) => [k, res.locals.wikiLocal(k)]).sort((a, b) => a[1].localeCompare(b[1])) },
          { key: 'org', icon: 'users-group', label: 'Organizers', all: 'All organizers', opts: [...count((c) => [...new Set(res.locals.eventGroups(c).map((e) => e.name))]).keys()].sort().map((k) => [k, k]) },
        ];
        return f.filter((x) => x.opts.length > 1);
      },
      evSync: (c) => {
        const ws = (c && c.wikis) || [];
        for (const site of ['feather', 'fountain']) {
          const w = ws.find((x) => x[site + 'Code']);
          if (!w) continue;
          const kind = w[site + 'TrackOnly'] ? 'track' : site === 'feather' && c._umb ? 'umbrella' : site;
          return { kind, site, on: !!(w[site + 'Auto'] || w[site + 'TrackOnly']) };
        }
        return { kind: 'zury', site: '', on: false };
      },
      // One joined pill: the site's mark, then how the event is tied to it ([Feather | ☂ Umbrella]). zury: also
      // for events made here (lists), else nothing for them (cards).
      evSrcBadge: (c, zury = false) => {
        const sy = res.locals.evSync(c);
        if (sy.kind === 'zury') return zury ? `<span class="z-srcb is-zury"><span class="z-srcb-k"><i class="ti ti-sparkles"></i>${req.t('Made in Zury')}</span></span>` : '';
        const only = { wikis: ((c && c.wikis) || []).filter((w) => w[sy.site + 'Code']) };
        // Synced: the tool's own mark ([Feather], [Feather bundle], [Fountain]).
        if (sy.kind !== 'track') return res.locals.evSrcMark(only, sy.site, sy.kind === 'umbrella' ? req.t('Feather bundle') : null);
        const how = ['radar', 'Tracked', 'Tracked only'];
        return `<span class="z-srcb" title="${req.t(how[2])}">${res.locals.evSrcMark(only, sy.site)}<span class="z-srcb-k is-${sy.kind}"><i class="ti ti-${how[0]}"></i>${req.t(how[1])}</span></span>`;
      },
      // An event that came from Feather or Fountain: one mark per source, linked (kept in step, or tracked) or unlinked.
      // only: just that site's mark.
      evSrcMark: (c, only, label = null) => {
        const ws = (c && c.wikis) || [];
        const mark = { feather: '<i class="ti ti-feather"></i>', fountain: '<svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg>' };
        const one = (key, icon, name) => {
          const had = ws.filter((w) => w[key + 'Code']);
          if (!had.length) return '';
          const on = had.some((w) => w[key + 'Auto'] || w[key + 'TrackOnly']);
          if (only && only !== key) return '';
          name = label || req.t(name);
          const tip = name + ' · ' + req.t(on ? 'Linked' : 'Unlinked');
          // Always the icon with the name. Linked: bold, in the source's colours. Unlinked: the same in grey.
          return on
            ? `<span class="z-evsrc z-evsrc-${key}" title="${tip}" aria-label="${tip}"><span class="z-evsrc-i">${mark[key]}</span>${name}</span>`
            : `<span class="z-evsrc z-evsrc-off z-evsrc-${key}" title="${tip}" aria-label="${tip}"><span class="z-evsrc-i">${mark[key]}</span>${name}</span>`;
        };
        return one('feather', 'feather', 'Feather') + one('fountain', 'droplet', 'Fountain');
      },
      // Prizes of a series or edition (JSON), as a list or as the lines of a form.
      prizesOf: require('./services/extrasService').prizesOf,
      prizesText: require('./services/extrasService').prizesText,
      entryUrl: (x) => { if (x.url) return x.url; const h = x.wiki && require('./wiki/wikiUrls').dbnameToHost(x.wiki); return h ? `https://${h}/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2F/g, '/')}` : '#'; },
      wikiHost: (db) => require('./wiki/wikiUrls').dbnameToHost(db) || '',
      // In the interface language: English names in English, the local name in Bangla.
      wikiLocal: (db) => (db ? (req.lang === 'en' ? names.wiki(db).name : names.wiki(db).localName || names.wiki(db).name) : ''),
      langLocal: (code) => (code ? (req.lang === 'en' ? names.language(code).name : names.language(code).localName || names.language(code).name) : ''),
      // Plain text: "Bangla Wikipedia · বাংলা উইকিপিডিয়া".
      wikiText: (db) => (db ? both(names.wiki(db)) : ''),
      // HTML: the English name with the local one beside it, muted.
      wikiLabel: (db) => {
        if (!db) return '';
        const w = names.wiki(db);
        return `<span title="${esc(db)}">${esc(w.name)}</span>${w.localName ? ` <span class="text-secondary">${esc(w.localName)}</span>` : ''}`;
      },
    });
    next();
  } catch (err) {
    next(err);
  }
});
app.use(displayPreferences);
app.use(require('./services/featureService').middleware);
app.use(csrfProtection);
app.use(flashMessages);

app.use('/', require('./routes/notifications'));
app.use('/', require('./routes/preferences'));
app.use('/', require('./routes'));
app.use('/', require('./routes/auth'));
app.use('/', require('./routes/users'));
app.use('/', require('./routes/account'));
app.use('/', require('./routes/api'));
app.use('/', require('./routes/admin'));
app.use('/', require('./routes/chat'));
// Last: event series addresses (/wam/2026) must not shadow other pages.
app.use('/', require('./routes/events'));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
