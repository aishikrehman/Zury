# Zury notes

Wikimedia contests and events tool (zury.toolforge.org). Vue 3 + Vite web, Fastify API, BullMQ worker, Prisma on MariaDB. Code is all in this folder, branch `main`.

## Commands

- Web build: `node scripts/build-assets.cjs` then `npx vite build` (in `apps/web`)
- Web typecheck: `npx vue-tsc --noEmit` (in `apps/web`)
- API typecheck: `npx tsc -p apps/api --noEmit` (at root)
- After core changes: `npm run build -w @zury/core`
- After schema changes: `npm run build -w @zury/db`
- Local migrations: `cd packages/db && (set -a; . ../../.env; set +a; npx prisma migrate deploy)`
- Local API: `cd apps/api && PORT=5000 ZURY_SERVE_WEB=1 npx tsx src/index.ts` (restart after API/core changes)

## Architecture map

- `apps/web/src/pages/<area>/` pages (home, event, series, organizers, tools, admin, chat, publicapi); `EventPage.vue` is the event shell, `pages/event/*.vue` its tabs; routes in each area's `routes.ts` / `router.ts`.
- `apps/api/src/routes/pages/*.ts` are auto-registered (all files in the folder, `app.ts`). Other routes: `apps/api/src/routes/*.ts`. Helpers per area in `apps/api/src/lib/`.
- Event context: `apps/api/src/event.ts`, `eventLook.ts`; core `packages/core/src/events/` (`context.ts`, `effective.ts`, `eventTypes.ts`).
- Series/editions: `apps/web/src/pages/series/` (SeriesPage, EditionPage, stats, `parts/` incl. LevelHeader, LevelTop, SeriesAbout, EditionAbout), API `apps/api/src/routes/pages/series.ts` + `lib/series/`.
- Headers/tabs/art: `components/CoverArt.vue` (kind ribbon + cover drawings), `components/HeadTabs.vue`, `components/EventHeader.vue`, `pages/series/parts/LevelHeader.vue`, `SpotArt.vue`, `HeroArt.vue`.
- Chat: `components/chat/*`, `lib/chat.ts`, `lib/chatDock.ts`, API `routes/chat.ts`, core `services/chat.ts` and `services/chatFilter.ts` (abuse/contact filter).
- Review queue: `pages/ReviewWindow.vue`, API `routes/review.ts`, core `services/review.ts` (per-juror shuffled queue), `reviewPages.ts`.
- Certificates/medals: web `pages/tools/CertificateTool.vue`, `CertificatesPanel.vue`; API `lib/tools/certificate.ts`, `lib/event-part/certificate.ts`, `routes/pages/toolsCert.ts`; `MedalPost` table.
- Admin database: backups in `apps/api/src/lib/admin/database.ts` (on demand + hourly auto backups, keep 24); UI `pages/admin/AdminDatabase.vue`.
- Link previews (og tags): `apps/api/src/lib/preview.ts` (used by `spa.ts`).
- Wiki invite: `apps/api/src/routes/pages/invite.ts` + `apps/web/src/components/event/InviteBox.vue` (Share menu).
- SPA serving: `apps/api/src/spa.ts`. Styles: `apps/web/src/styles/zury.css` -> `public/css/style.css` via build-assets. Icons: `public/icons/`.
- i18n: `packages/shared/i18n/*.json` (bn, hi, ar, es, zh), `packages/shared/src/i18n.ts`.
- Deploy: `Procfile`, `packages/db/dist/deploy.js` (migrate-only).

## Conventions

- MariaDB only, never SQLite. No demo/seed/test data.
- One element for phone and PC; restyle/move it, never a hidden twin.
- Plain white solid cards; no gradients, colour patches or blur.
- Google Sans everywhere, including SVG graphics.
- No hard-coded wiki or language (no bnwiki/bn defaults); derive from the event's wiki or the user.
- No redirects of old URLs to new ones.
- No API/JSON links shown to ordinary users (admin links page only).
- No needless code comments.
- Strings are English `t()` keys with translations in `bn.json`; Bangla wiki terms use bnwiki's words (নামস্থান, সংশোধন, পুনর্নির্দেশ), no transliterations.
- Tabs and headers are never re-created on tab switch; only the content reloads. Stay on the same page/scroll, reload as little as possible.
- Every UI change: check PC, tablet, phone and narrow widths for spacing, alignment, cut-off and overflow.
- Commit/push/deploy only when the user asks. Pushes go to both GitHub and Wikimedia GitLab (aishik/zury).
- Back up the production DB before schema changes. Migrations are additive; never reset.
- New features: share the plan and wait for OK before building.
- Update this file and the work log every task.

## Work log

### 2026-12-14
- Medals can be sent without publishing certificates (`MedalPost` table, migration `20261214120000_medal_posts`); certificates use native digits.
- Series and edition pages behave like single events: top tabs (Editions/Events, Statistics, Settings with side tabs), overview moved into Statistics, chat bubble on series/editions, persistent header.
- Kind ribbon and cover drawings (CoverArt).
- Chat abuse/contact filter (`chatFilter.ts`).
- Per-juror shuffled review queue.
- Hourly automatic database backups, last 24 kept.
- Link previews (og tags) for shared links.
- Wiki invite in the Share menu.
- Google Sans in all SVG graphics.
- In progress by other agents: word-count histogram and rendered-HTML word count, per-entry discussion, proofreading books / page grid / verification / scan review.
- 2026-12-14 (later): cover scenes redrawn as solid Bangladeshi landscapes spanning the whole header (series village/paddy, edition river/boat/kash, event pond/lilies/egret), clipped to a wavy shore so titles sit on white; taller on phones. Colours limited to Wikimedia #990000 / #339966 / #006699 or black (kinds: series red, edition green, event blue); brand logos keep their own colours (Fountain black + orange, Feather black). Kind ribbon merged into a translucent breadcrumb bar at the top with `/` separators. Edition cards: max two per row, status pill, time bar, labelled figures. Checked locally: hourly auto backup (writes `backups/…-auto.json.gz`, skips within the hour), proofreading Books grid on a local draft event `/proof-test26` (real bnwikisource Index), invite preview, entry-discussion API access. Not yet run for real: posting an invite, the validate-on-accept edit, a medal post (all edit live wikis).
- 2026-12-14 (late): page scenes are three different village-Bengal views (home monsoon with bamboo bridge, dashboard river village with sail boats and lift net, organise winter morning with date palms and mustard, at the page foot just above the footer, page fills the screen). No scenes on /tools/**, /events, /series or organisation lists. ProofSource and Feather gap audits in the side-session notes folder (proofsource-gap.md, feather-gap.md); nothing from them built yet. Dark-mode sweep in progress (skeletons, book grid, breadcrumb, edition tiles).
- 2026-12-14 (night): built from the Feather/ProofSource audits: proofreading auto-tracking (`lib/event-part/proofTrack.ts`, 15-min job), reverted pages, reopen/claims with organizer decision list, random page hold, restoring rejected pages (never run on a wiki), proofread leaderboard columns; writing rules (min refs, no disambiguation, reject redirects, creator only, creation window) all off by default; word-count options (+strict/+tables/+nolatin) and live recount via EventStreams (`lib/event-part/liveCount.ts`, `ZURY_LIVE_COUNT=0` off); "Needs fix" decision + Resubmit (status `needs_fix`), proofreading review tabs, wikitext pane (W), chat moderation (warn/timeout/ban + log); chart controls (table/log/zoom), share panel (`ShareItems.vue`, invite inside), profile activity charts, jury report JSON/wikitable; dark-mode fixes. Tabs trimmed: Review statistics is a switch inside Statistics (route `/review-stats` kept), proofreading events have no Contributions tab. No schema changes.
- 2026-12-14 (night, later): Results setting is now two choices: Automatically (while the event runs / when all reviews are done / on the results date `resultsAnnouncedAt`, new mode `onDate`) or By hand. Results page body moved to `components/event/EvResults.vue` (`pages/event/results.vue` wraps it). Overview page and the Results/Review statistics tabs are unchanged from before (a leaderboard card on the overview was tried and removed at the user's request). People tab has a "By points / By name" sort with points columns when ranking is visible (`rankingFor` in `lib/event-public/leaderboard.ts`).
- 2026-12-14 (night, last): Landscape covers replaced by symbolic graphics in `components/SignArt.vue` (CoverArt.vue is no longer used): series = stacked edition cards with the latest year, edition = timeline with event dots and today, event = wiki-letter tiles (event's own wiki letter from `head.art.wikis`) plus a type glyph; home = network of wiki letters, dashboard = rings and bars, organise = series → edition → event blueprint at the page foot. Headers: graphic band on top, crumbs on its left, then logo/title below (no overlap). Opening a modal no longer shifts the page (Bootstrap scrollbar padding cancelled because `html` has `scrollbar-gutter: stable`).
- 2026-12-14 (night, People tab): toolbar is one row (search, role/how-they-came filters, reset | sort, view | import/message/add) that wraps into neat rows on tablets and phones (`.z-ppl-head`); cards have even heights, the rank on the avatar (medal colours for the top three only when sorted by points), and a labelled figure strip (entries, accepted, words/proofread, points; staff without a participant role show none); table has right-aligned tabular numbers, muted dashes, linked names, medal ranks in points sort, phone figures as an equal row of labelled boxes; empty state with icon and Reset filters. CSS block at the end of `zury.css`. No API change.
- 2026-12-14 (section headings): one shared section heading, `components/SecHead.vue` (round outline icon badge ~2rem, title, optional count, dotted rule, "See all"; reuses the `.z-ev-section-head` classes from series pages). Used by home (`HomeHead.vue` wraps it), dashboard (My progress, Things to do, Certificates) and profile (Badges, Team, Activity, Events); old `.z-dash-sep` markup gone. More space between blocks: `.z-sec-head` 2.5rem above (2rem on phones); `.z-sec-gap` on event overview, event statistics, series and edition statistics gives 1.75rem between cards (1.25rem on phones). Card graphics were tried and removed at the user's request.
- 2026-12-14 (night, last 2): SignArt graphics use real data (event: all its wiki letters + time ring + type glyph; edition: dates, event dots with type marks, today; series: edition years; home: active wikis; dashboard: acceptance rate, active days, streak, weekly bars; organise: numbered steps) and are wider/taller in headers. Colour modes now also control graphics: multi = colour + graphics, soft = colour only (class `z-nogfx`, no `z-pal-soft` colours any more), mono = grey + no graphics (`packages/shared/src/display.ts` `classes`, `lib/ui.ts`). Series/edition headers have New, Manage (settings) and a "…" menu (Share, Statistics, Settings). Sync and tracking panels on series/edition pages are folded away, opened from "Add event" → "Sync and tracking". Settings: profile picture field shows the current Commons file name.
- 2026-12-14 (night, fixes): review decision bar fits one row at 768–991px; primary-wiki/language selects stack when narrow (`.z-wiki-pair`); `admin/ZChart.vue` vertical bar charts under ~576px show every 2nd/3rd label unslanted.
- 2026-12-14 (night, add menu): series/edition pages have one add button, in the header (`LevelTop.vue`): edition "New event" menu (new, clone, sync and tracking), series "New" menu (new edition, copy an earlier edition, new event, clone, sync and tracking); the old in-page add bars are gone.
- 2026-12-14 (night, organizations): organization pages use the series header + tab model (`LevelHeader` kind `org`, black kind colour, SignArt `org` drawing of members linked to event tiles): tabs Events (default) / Series (only when series or editions name it) / People (team + event organizers) / Statistics / Settings (managers), one route `/organizers/:slug/:tab?` keyed per organization in `App.vue` so the header stays on tab switch; bodies in `pages/organizers/Org*.vue`; API `?tab=people|series` and `head.members`.
- 2026-12-14 (night, figures): edition cards (`.z-ed-tile-figs`) and People cards (`.z-pc-figs`) show figures as a plain row (number over label, no boxes or dividers).
- 2026-12-14 (graphics): SignArt redrawn as line-art illustrations (classes `z-sx-*`, CSS block near the end of zury.css): series fanned edition sheets + orbit + stars, edition curved ribbon with type-shaped stops, today pin and flag with confetti, event wiki-letter cluster around a progress ring with type badge, home constellation, dashboard concentric rings + bar skyline, create three stations on a curved route. Strokes only in kind colours, white fills only to mask; entrance + gentle idle motion, off with reduced motion / Reduce motion. Decorative only (no links, no mouse motion). SignArt now sits after the breadcrumb row in EventHeader/LevelHeader.
