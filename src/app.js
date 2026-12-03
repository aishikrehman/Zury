const path = require('path');
const express = require('express');
const session = require('express-session');
const expressLayouts = require('express-ejs-layouts');

const env = require('./config/env');
const format = require('./utils/format');
const contestLabels = require('./utils/contestLabels');
const { PLATFORM_ROLES, EVENT_ROLES } = require('./permissions/registry');
const { TIMEZONES } = require('./utils/time');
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

// Toolforge (and most hosts) put one proxy in front of the app; needed for secure cookies and client IPs.
if (env.nodeEnv === 'production') app.set('trust proxy', 1);

app.use(securityHeaders);

// One line per request in production (static files excluded), for the host's log.
if (env.nodeEnv === 'production') {
  app.use((req, res, next) => {
    if (/^\/(vendor|css|js|images|fonts|icons)\//.test(req.path)) return next();
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      console.log(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(0)}ms`);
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
  },
}));
// Self-hosted: Toolforge forbids loading assets from third-party CDNs.
const vendor = (pkg) => express.static(path.join(__dirname, '..', 'node_modules', pkg, 'dist'), { maxAge: '30d' });
app.use('/vendor/tabler', vendor('@tabler/core'));
app.use('/vendor/apexcharts', vendor('apexcharts'));
app.use('/vendor/tom-select', vendor('tom-select'));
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
    const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const both = ({ name, localName }) => (localName ? `${name} · ${localName}` : name);
    Object.assign(res.locals, {
      // This site's own address (zury.toolforge.org, or wherever it runs).
      siteHost: req.get('host') || '',
      wikiName: (db) => (db ? names.wiki(db).name : ''),
      // Each event's project colour and icon (Wikipedia, Commons, Wikidata…).
      eventProject: require('./utils/projectStyle').eventProject,
      langName: (code) => (code ? names.language(code).name : ''),
      // The name in its own language when there is one ("বাংলা উইকিপিডিয়া").
      // Where an entry came from, when not from Zury itself: Feather or Fountain (a small mark before its title).
      srcMark: (x) => { let m = x && x.metadata; if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { m = null; } } const s = m && m.source; if (s === 'feather') return '<span class="z-esrc z-esrc-feather" title="Feather"><i class="ti ti-feather"></i></span>'; if (s === 'fountain') return '<span class="z-esrc z-esrc-fountain" title="Fountain"><svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg></span>'; return ''; },
      // An event that came from Feather or Fountain: one mark per source, linked (kept in step, or tracked) or unlinked.
      evSrcMark: (c) => {
        const ws = (c && c.wikis) || [];
        const mark = { feather: '<i class="ti ti-feather"></i>', fountain: '<svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg>' };
        const one = (key, icon, name) => {
          const had = ws.filter((w) => w[key + 'Code']);
          if (!had.length) return '';
          const on = had.some((w) => w[key + 'Auto'] || w[key + 'TrackOnly']);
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
      langText: (code) => (code ? both(names.language(code)) : ''),
      // HTML: the English name with the local one beside it, muted.
      wikiLabel: (db) => {
        if (!db) return '';
        const w = names.wiki(db);
        return `<span title="${esc(db)}">${esc(w.name)}</span>${w.localName ? ` <span class="text-secondary">${esc(w.localName)}</span>` : ''}`;
      },
      langLabel: (code) => {
        if (!code) return '';
        const l = names.language(code);
        return `<span title="${esc(code)}">${esc(l.name)}</span>${l.localName ? ` <span class="text-secondary">${esc(l.localName)}</span>` : ''}`;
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
