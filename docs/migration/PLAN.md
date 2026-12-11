# ZuryV2 plan

ZuryV2 is Zury written again: Vue 3 + TypeScript in the browser, Fastify + TypeScript on the
server, BullMQ + Redis for background work, Prisma on the same MariaDB. No Express, no EJS.
The look stays the same: the same markup classes and the same stylesheet
(`apps/web/public/css/style.css`, built from `apps/web/src/styles/zury.css`).

## Where things are

| | |
|---|---|
| Zury 1 | Branch `v1` and tag `v1.0.0` on GitHub and GitLab (the code as deployed on 2026-12-08). `main` stays Zury 1 until the switch. |
| Zury | Branch `main`; on this computer the folder `D:\@Claude\Zury`. Zury 1 is only the branch `v1` (tag `v1.0.0`). |
| Database | One MariaDB for both. `packages/db/prisma` is Zury 1's schema and migrations, unchanged. |

## Layout

```
packages/shared   Types and constants (events, rounds, entries, reviews, statuses, job data)
packages/db       Prisma schema, migrations and the client
apps/api          Fastify: login, sessions, the JSON API for the web app, SSE
apps/worker       BullMQ jobs: Commons intake first, then the other timers
apps/web          Vue 3 + Vite: the pages, in Zury's look
docs/migration    AUDIT.md (what Zury 1 has), this plan
```

## Rules

- **The schema does not change** until ZuryV2 has replaced Zury 1. Then changes go in as
  new migrations, as before.
- **Same results.** Every rule that decides something (entry checks, review decisions,
  points, rankings, permissions) is moved from Zury 1 line by line, with types added, and a
  test runs Zury 1's function and ZuryV2's on the same data and compares them.
- **Same sessions.** ZuryV2 reads and writes the `Session` table the way Zury 1 does, so the
  switch signs nobody out.
- **Nothing is deleted from Zury 1** until the switch: it keeps running the live site.

## Milestones

| # | What | Done when |
|---|---|---|
| 1 | Structure: workspaces, `@zury/shared`, `@zury/db` | Builds; reads the database |
| 2 | Worker: Commons intake (and the entry checks it needs) | Same entries as Zury 1 from the same category; runs on Redis. **Done 2026-12-08**: `@zury/core` parity tests (every event, 4000 entries) pass; the worker runs on Redis 8 + MariaDB |
| 3 | API: login (Wikimedia OAuth), sessions, permissions, event context; Web Push (`notification.setPushSender`) with the translations | Same people may do the same things as in Zury 1. **Mostly done 2026-12-08**: Fastify API; OAuth 2.0 when its consumer is set, else Zury 1's 1.0a consumer; Zury 1's sessions (same cookie and table) open here; permissions and event context equal Zury 1 for every user and event. Left: Web Push with the translations; a full login on a registered callback |
| 4 | Jury: review queue, saving reviews, holds, locks (API + Vue window) | Same decisions and points as Zury 1 on the same entries. **API done 2026-12-08**: `@zury/core` `review` (verdicts, decisions, queue, holds, locks, saving, appeals, hand-over) equals Zury 1 on every event and reviewer, and saving leaves the same rows (two throwaway copies `zury_test_*`); `/api/events/:id/review` gives the window the same data as Zury 1's page. **Web frame done 2026-12-08**: `apps/web` (Vue 3.5 + Vite 7, dev on :5190 → API :5100) with Zury 1's stylesheet, icons and Zury 1.7.1; `/api/shell`; top bar, navigation, foot, flash note, 404 with its picture, tab titles; `@zury/shared` `i18n` (same text as Zury 1 in all six languages) and `display`; the frame measures the same as Zury 1 on a wide screen. **Window done 2026-12-08**: event header (`/api/events/:id/head`, markup equal to Zury 1 on 190 pages), the review window in Vue (`ReviewWindow.vue` + `reviewDom.ts` for review.js, `ui.ts` for ui.js), the routes for preview, wikitext, metadata, checks, faves, flags, bulk, appeals, reopen, review delete, remove and revision (same rows as Zury 1 on 249 requests); the window measures the same as Zury 1 at 1920, 1024, 768, 390 and 340 px. Left: the rank board; the chat panel (no chat service yet); the install button (service worker); the on-wiki message on a verdict (needs the message service); the Manage window's and header's forms (status, publish, delete, sync, assignment mode, join, calendar.ics); the entries page the window links to; saving display and language choices |
| 5 | Event pages: home, list, event page, entries, results | Pages look the same as Zury 1 |
| 6 | Organizer pages: settings, rounds, assignments, appeals, imports | |
| 7 | The rest: Fountain/Feather, tracking, chat, admin, certificates, API v1 | Every Zury 1 route has a ZuryV2 page or API |
| 8 | Switch: `v2` into `main`, Toolforge web + worker jobs | Zury 1 stopped; ZuryV2 live on the same database |

## Running it on Toolforge (at the switch)

- **Web**: the buildservice image runs the API, which also serves the built web app.
- **Worker**: a continuous job from the same image (`toolforge jobs run worker --continuous`).
- **Redis**: Toolforge's shared Redis has no password and is shared by every tool, so every
  key starts with a long secret prefix (`ZURY_REDIS_PREFIX`), jobs carry ids only, and
  anything that matters is in MariaDB.
- Zury 1 and the ZuryV2 worker must never both run the intake: the switch stops Zury 1 first.

### Deploy

The Build Service runs `npm ci` (dev packages included), the root `build` (shared → db with
`prisma generate` → core → worker, api, web), prunes dev packages, then the Procfile:

- `web: npm start`: `prisma migrate deploy` (packages/db/dist/deploy.js; only deploy, never a
  reset; the migrations are Zury 1's, so normally none are pending), then the API, which serves
  apps/web/dist. It also runs the hourly Fountain/Feather sync, so keep the webservice at one replica.
- `worker: node apps/worker/dist/index.js`: the Commons intake (BullMQ on Redis).

Settings Zury 1 already has stay as they are: `NODE_ENV=production`, `ZURY_DB=toolsdb` (ToolsDB
account from `TOOL_TOOLSDB_USER`/`TOOL_TOOLSDB_PASSWORD`), `SESSION_SECRET` or `SECRET_KEY`,
`WIKIMEDIA_CONSUMER_KEY`/`_SECRET` or `WIKI_CONSUMER_KEY`/`_SECRET`, `WIKIMEDIA_CALLBACK_URL`
(https), `ZURY_BACKUP_DIR`, `CERT_SECRET` if set. New: `ZURY_REDIS_PREFIX` (required; the worker
will not start without it). Redis defaults to `redis.svc.tools.eqiad1.wikimedia.cloud:6379` on
Toolforge (`ZURY_REDIS_URL` overrides). Optional: `SITE_URL=https://zury.toolforge.org`.

Take a backup from the admin database page first. Then, as `tools.zury`:

```bash
toolforge envvars create ZURY_REDIS_PREFIX "$(openssl rand -hex 32)"   # once
toolforge build start https://github.com/aishikrehman/Zury.git --ref v2
webservice buildservice restart
kubectl get pods                       # the new web pod must be Running; else kubectl logs <pod>
toolforge jobs run worker --continuous --image tool-zury/tool-zury:latest --command worker   # once
toolforge jobs list                    # worker: Running
```

After later builds: `webservice buildservice restart` and `toolforge jobs restart worker`.
Visitors sign in again once (ZuryV2's cookie is `zuryv2.sid`; the Session table is the same).

Rollback to Zury 1 (same database; ZuryV2 changes no schema):

```bash
toolforge jobs delete worker
toolforge build start https://github.com/aishikrehman/Zury.git --ref v1.0.0
webservice buildservice restart
```
