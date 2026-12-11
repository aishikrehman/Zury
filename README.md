<div align="center">

<img src="apps/web/public/images/logo.svg" alt="Zury" width="96" height="96">

# Zury

**One home for Wikimedia contests and community events.**

Run writing contests, photo contests, editathons, workshops and campaigns, from sign-up to certificates, on any Wikimedia wiki.

[![Live on Toolforge](https://img.shields.io/badge/live-zury.toolforge.org-3366cc?style=flat-square)](https://zury.toolforge.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](#license)
![Node.js 22+](https://img.shields.io/badge/node-22_%7C_24-339933?style=flat-square&logo=node.js&logoColor=white)
![MariaDB](https://img.shields.io/badge/database-MariaDB-003545?style=flat-square&logo=mariadb&logoColor=white)
![Languages](https://img.shields.io/badge/UI-6_languages-ff8c00?style=flat-square)

[**Open Zury**](https://zury.toolforge.org) · [Features](#features) · [Run it locally](#run-it-locally) · [Deploy](#deploying-to-toolforge)

</div>

---

## Why Zury?

Wikimedia communities run hundreds of contests and events every year, usually with a patchwork of on-wiki pages, spreadsheets and one-off tools. Zury puts the whole life of an event in one place:

> **Create** an event → people **join** and **submit** their work → reviewers **judge** it → participants **appeal** if they disagree → **results**, **statistics** and **certificates** go out.

Everyone signs in with their **Wikimedia account**. Zury reads edits, articles and files straight from the wikis, so nobody has to copy anything by hand.

## Features

### 🗓️ Events, series and editions
- **11 event types**: writing, photo, data (Wikidata), audio, proofreading, GLAM, digitization, editathon, workshop, training and photo walk.
- **Series and editions** for recurring campaigns (e.g. a yearly contest). Settings, organizers and rules flow down from series to edition to event. A new edition can be blank or copied from an earlier one.
- **Organizer pages** for affiliates and user groups, with their own team.
- Per-event configuration grouped in tabs: basics, participation, submission, review and results, advanced features, recognition, access.
- Status follows the dates automatically (upcoming → running → finished), with visibility set to public, link-only or members-only.

### ✍️ Participation and submissions
- Open joining, registration with approval, or invite-only. Rules on account age, edit count or user rights.
- Submit articles, files or items, singly or in bulk, with suggestions from your own contributions. Organizers can submit on someone's behalf.
- Optionally find a participant's articles automatically.
- Live checks for size, words added, sources and maintenance templates when an entry comes in.

### ⚖️ Jury, review and appeals
- Several ways to judge: accept/reject, points, stars and marks. Photo contests can run multi-round juries (Yes/No → stars → marks).
- Reviewer assignment, anonymous judging, hidden results until publication, and conflict-of-interest handling.
- A fast review window with the article, its diff and its quality signals side by side.
- **Appeals** so participants can ask for a second look, with limits per entry.

### 📊 Results, statistics and recognition
- Live leaderboards and results by points, articles, words or bytes.
- Statistics per wiki, per day and per reviewer, plus contribution tracking across wikis.
- **Certificates** with your own design, published when you're ready, and **wiki medals** (WikiBadges).
- Prize lists shown on the event's About page.

### 🛠️ For organizers and admins
- Roles and permissions at every level: platform, wiki, series, edition, event.
- Import from **Fountain** and **Feather**, mass messages to participants, in-event chat and worklists.
- Admin dashboard: approvals, users, permissions, feature switches, database backups.

### 🌍 Built for every community
- Interface in **English, বাংলা, हिन्दी, العربية, Español and 中文**, with right-to-left support.
- Bangla uses the wiki's own terms (নামস্থান, সংশোধন, পুনর্নির্দেশ).
- Dates, numbers and the built-in date picker follow your language; each event has its own time zone.
- Works on phones, tablets and desktops, and installs as an app (PWA).
- Fast to move around: pages change in place, answers seen a moment ago show at once while fresh ones load behind them, links start loading when pointed at or touched, and grey shapes stand in for a page still on its way.

## Tech stack

| Layer | What we use |
| --- | --- |
| Web app | Vue 3 + TypeScript, Vue Router, built with Vite |
| API | Node.js 22/24, Fastify, TypeScript |
| Background work | BullMQ worker on Redis (wiki checks, syncs, messages) |
| Database | MariaDB through Prisma (ToolsDB on Toolforge) |
| Sign-in | Wikimedia OAuth |
| UI | Zury's base styles and icons (vendor/, icons subset at build time), ApexCharts |
| Hosting | Wikimedia Toolforge, Build Service (web service + continuous worker job) |

## Run it locally

**You'll need:** Node.js 22 or 24, MariaDB 10.6 or newer, and Redis.

```bash
git clone https://github.com/aishikrehman/Zury.git
cd Zury
npm install
cp .env.example .env      # fill DATABASE_URL, SESSION_SECRET and the OAuth keys
npm run build             # shared → db → core, then worker, api and web
npm start                 # applies pending migrations, then serves the API and the built site on PORT
npm run start:worker      # in a second terminal: the background jobs
```

Then open `http://127.0.0.1:5000` and sign in with your Wikimedia account.

### Wikimedia OAuth

Register an **OAuth consumer** on Meta-Wiki ([Special:OAuthConsumerRegistration](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration)) with the callback URL you put in `WIKIMEDIA_CALLBACK_URL`. Then set `WIKIMEDIA_CONSUMER_KEY` and `WIKIMEDIA_CONSUMER_SECRET` in `.env`. Never commit them.

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Build every package and app |
| `npm start` | `prisma migrate deploy` (never a reset), then start the API with the built site |
| `npm run start:worker` | Start the background worker |
| `npm run dev:api` / `dev:web` / `dev:worker` | Each part with auto-reload |
| `npm run build:assets -w @zury/web` | Rebuild `style.css` and the icon font after CSS or icon changes |
| `npm run typecheck` | Type-check every workspace |
| `npm run db:status` | Show which migrations are applied |

Handy settings in `.env`: `ZURY_SERVE_WEB=1` serves the built site from the API, `ZURY_JOBS=1` runs the scheduled jobs outside production, `ZURY_REDIS_PREFIX` keeps queues apart when Redis is shared.

## Your data is safe

- `npm start` only ever runs `prisma migrate deploy`: reviewed, additive steps. It **never resets**, pushes or drops anything.
- **Admin → Database** writes a compressed JSON backup of **every table** except sign-in sessions, on demand, into `ZURY_BACKUP_DIR` (default `backups/`, git-ignored and never served).
- On Toolforge, take a full dump before each deploy (a job on the `mariadb` image), kept in the tool's private folder.
- A restore only runs into an empty database, so it can't overwrite anything.

## Deploying to Toolforge

Zury runs on the Toolforge Build Service as the `zury` tool: a web service, a continuous worker job, its database on ToolsDB and its queues on the shared Redis.

**One-time setup** (as the tool):

```bash
toolforge envvars create ZURY_DB toolsdb
toolforge envvars create ZURY_BACKUP_DIR /data/project/zury/backups
toolforge envvars create ZURY_REDIS_PREFIX zury
# also: NODE_ENV=production, SESSION_SECRET, WIKIMEDIA_CALLBACK_URL,
#       WIKIMEDIA_CONSUMER_KEY, WIKIMEDIA_CONSUMER_SECRET
```

**Each update:**

```bash
git push origin main                 # Toolforge builds from GitHub

ssh login.toolforge.org
become zury
# back up first (see "Your data is safe"), then:
toolforge build start --ref main https://github.com/aishikrehman/Zury.git
webservice buildservice restart
toolforge jobs restart worker        # first time: toolforge jobs run worker --continuous --image tool-zury/tool-zury:latest --command worker
kubectl get pods                     # the new pods must be Running
```

> **Tip:** don't trust `/healthz` alone. If the new pod crashes, the old one keeps answering. Always check that the new pod is `Running`, and read `kubectl logs <pod>` if it isn't.

## Project layout

```
apps/
  web/        Vue app: pages/ (one folder per area), components/, lib/ (API calls, links, shell),
              styles/zury.css (built with Zury's base styles into public/css/style.css by scripts/build-assets.cjs)
  api/        Fastify server: routes/, the page data (routes/pages/), sign-in, sessions; serves the built site
  worker/     BullMQ jobs: wiki checks, syncs, notifications
packages/
  core/       business logic shared by api and worker: events, permissions, services, wiki clients
  db/         Prisma schema, migrations and the migrate-only deploy step
  shared/     types, display settings and translations (i18n/*.json) used on both sides
docs/         migration notes
```

## Contributing

Bug reports, ideas and pull requests are welcome! Please:

1. Open an issue first for anything big, so we can agree on the approach.
2. Keep the interface short and clear: icons over labels, few words, plain white surfaces.
3. Add every new interface string to the translation files in `packages/shared/i18n/` (at least `bn.json`).
4. Check your change on a phone, a tablet and a desktop before sending it.

## License

[MIT](https://opensource.org/licenses/MIT). Made with ❤️ for the Wikimedia movement by [Aishik Rehman](https://meta.wikimedia.org/wiki/User:Aishik_Rehman), with support from Wikimedia Bangladesh.
