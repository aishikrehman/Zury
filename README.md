<div align="center">

<img src="public/images/logo.svg" alt="Zury" width="96" height="96">

# Zury

**One home for Wikimedia contests and community events.**

Run writing contests, photo contests, editathons, workshops and campaigns, from sign-up to certificates, on any Wikimedia wiki.

[![Live on Toolforge](https://img.shields.io/badge/live-zury.toolforge.org-3366cc?style=flat-square)](https://zury.toolforge.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](#license)
![Node.js 20+](https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white)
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

## Tech stack

| Layer | What we use |
| --- | --- |
| Server | Node.js 20+, Express 4, EJS views |
| Database | MariaDB through Prisma (ToolsDB on Toolforge) |
| Sign-in | Wikimedia OAuth 1.0a |
| UI | Tabler, Tabler Icons (subset at build time), ApexCharts |
| Hosting | Wikimedia Toolforge, Build Service |

## Run it locally

**You'll need:** Node.js 20 or newer, and MariaDB 10.6 or newer.

```bash
git clone https://github.com/aishikrehman/Zury.git
cd Zury
npm install
cp .env.example .env
npm run db:setup-local   # creates the zury MariaDB user and database, and fills DATABASE_URL
npm start                # takes a backup, applies migrations, starts on PORT
```

Then open `http://localhost:5000`, sign in with your Wikimedia account, and make yourself a superuser:

```bash
npm run admin:grant -- <your-username>
```

### Wikimedia OAuth

Register an **OAuth 1.0a consumer** on Meta-Wiki ([Special:OAuthConsumerRegistration](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration)) with the callback URL you put in `WIKIMEDIA_CALLBACK_URL`. Then set `WIKIMEDIA_CONSUMER_KEY` and `WIKIMEDIA_CONSUMER_SECRET` in `.env`. Never commit them.

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm start` | Backup, `prisma migrate deploy`, then start the server |
| `npm run dev` | Start with auto-reload (no backup or migration) |
| `npm run build:assets` | Rebuild `public/css/style.css` and the icon font after CSS or icon changes |
| `npm run wikis:sync` | Refresh the list of Wikimedia wikis and languages |
| `npm run db:restore -- <file>` | Load a backup into an **empty** database |

## Your data is safe

- `npm start` only ever runs `prisma migrate deploy`. It **never resets** the database.
- Before every start (when there is data), once a day, and on demand from **Admin → Database**, Zury writes a compressed JSON backup of **every table** except sign-in sessions. The newest 14 daily and 14 on-demand backups, and the newest 5 taken at start, are kept in `ZURY_BACKUP_DIR` (default `backups/`, which is git-ignored).
- A restore only runs into an empty database, so it can't overwrite anything.

## Deploying to Toolforge

Zury runs on the Toolforge Build Service as the `zury` tool, with its database on ToolsDB.

**One-time setup** (as the tool):

```bash
toolforge envvars create ZURY_DB toolsdb
toolforge envvars create ZURY_BACKUP_DIR /data/project/zury/backups
# also: NODE_ENV=production, SESSION_SECRET, WIKIMEDIA_CALLBACK_URL,
#       WIKIMEDIA_CONSUMER_KEY, WIKIMEDIA_CONSUMER_SECRET
```

**Each update:**

```bash
npm run build:assets          # only if CSS or icons changed
git push origin main          # Toolforge builds from GitHub

ssh login.toolforge.org
become zury
toolforge build start https://github.com/aishikrehman/Zury.git
webservice buildservice restart
kubectl get pods              # the new pod must be Running
```

> **Tip:** don't trust `/healthz` alone. If the new pod crashes, the old one keeps answering. Always check that the new pod is `Running`, and read `kubectl logs <pod>` if it isn't.

## Project layout

```
src/
  app.js, server.js     Express app, background jobs
  routes/               URL → controller
  controllers/          request handling
  services/             business logic (submissions, reviews, stats, backups…)
  permissions/          roles and rights
  wiki/                 MediaWiki, Commons and Wikidata clients
  views/                EJS pages and partials
  styles/zury.css       source CSS (built into public/css/style.css)
  i18n/                 translations
prisma/                 schema and migrations
public/                 static files, client JS, built CSS
scripts/                setup, build, backup and maintenance
```

## Contributing

Bug reports, ideas and pull requests are welcome! Please:

1. Open an issue first for anything big, so we can agree on the approach.
2. Keep the interface short and clear: icons over labels, few words, plain white surfaces.
3. Add every new interface string to the translation files (at least `src/i18n/bn.json`).
4. Check your change on a phone, a tablet and a desktop before sending it.

## License

[MIT](https://opensource.org/licenses/MIT). Made with ❤️ for the Wikimedia movement by [Aishik Rehman](https://meta.wikimedia.org/wiki/User:Aishik_Rehman), with support from Wikimedia Bangladesh.
