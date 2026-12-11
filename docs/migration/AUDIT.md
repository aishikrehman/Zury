# Zury 1 audit

What Zury 1 (branch `v1`) has, for writing ZuryV2. Paths are Zury 1's.

## 1. The stack today

| Part | Today |
|---|---|
| Server | Node 20+, Express 4, one process (`src/server.js` → `src/app.js`) |
| Pages | EJS + express-ejs-layouts, Zury's base CSS + Zury icons, `src/styles/zury.css` → `public/css/style.css` |
| Browser code | Plain JS in `public/js` (`ui.js`, `review.js`, `load.js`, `inbox.js` …), partial page swaps over `fetch` |
| Database | MariaDB (Toolforge ToolsDB), Prisma 5, 43 models, 55 migrations |
| Login | Wikimedia OAuth 1.0a (`oauth-1.0a`), sessions in the `Session` table (`PrismaSessionStore`), cookie `zury.sid` |
| Forms | CSRF token in the session; sent as `_csrf` or `x-csrf-token` |
| Background work | `setInterval` timers inside the web process (see §5) |
| Live updates | SSE (`/chat/stream`, `liveBus.js`) |
| Hosting | Toolforge buildservice (Heroku Node buildpack), `Procfile` → `npm start` |

## 2. Routes

263 routes in 10 files. Event pages answer at the event's own address
(`/<series>/<edition>/<slug>[/<wiki>]/…`), found by `eventAddresses()` in
`src/middleware/permissions.js`. `/contest/:id/…` is the fixed form.

| File | Routes | What | New home |
|---|---|---|---|
| `events.js` | 223 | Events, series, editions, entries, review, rounds, results, appeals, Fountain/Feather, tools | Stays in the legacy app; the jury part moves first (§3) |
| `admin.js` | 23 | Administration | Legacy |
| `api.js` | 17 | Lookups (`/api/wikis`, `/api/users` …) and the public API `/api/v1` | Legacy; `/api/v1` keeps its shape |
| `chat.js` | 13 | Chat, inbox, mass messages | Legacy |
| `account.js` | 11 | Dashboard, settings, push | Legacy |
| `index.js` | 7 | Home, about, health | Legacy |
| `notifications.js` | 6 | Bell | Legacy |
| `auth.js` | 3 | Login, OAuth callback, logout | Legacy (OAuth 2.0 + `mwn` later, §6) |
| `preferences.js`, `users.js` | 3 | Language, people pages | Legacy |

## 3. Jury review: the logic that must not change

All in `src/services/reviewService.js` and `src/controllers/reviewController.js`.
**ZuryV2 moves these over line by line and tests them against Zury 1.**

| Piece | Where | What it decides |
|---|---|---|
| Who may judge | `judgedWikis()`, `canJudge()` | `reviewAssignedEntry` permission, per wiki in multi-wiki events |
| The queue | `reviewService.queue()` / `queuePage()` | Next entry, remaining, mode (assigned / open), held entries |
| One entry | `reviewService.entryForReview()` | Entry with participant, submitter, all reviews |
| Saving | `reviewService.saveReview()` | Decision, marks → points (`scoreMarks`), checks, status by `DECISION_RULES` |
| Methods | `METHODS` | `yesno`, `stars`, `number`, `marks` (rounds: `rank`) |
| Decision rules | `DECISION_RULES` | `majority`, `unanimous`, `any`, `veto`, `first`, `last`, `score` |
| Holds | `hold()`, `holdRules()` | "Under consideration": days 0–3, at most 1–3 per juror |
| Locks | `releaseLock()` | Two jurors don't judge one entry at once |
| Rounds (photo) | `roundService.overlay()` | The round under way changes the settings |
| Hidden / blind | `hiddenFor()`, `blindFor()` | What jurors may see before results |

Guards on every review request (`src/routes/events.js` 246–263):

1. `entriesOnly`: the event type takes entries.
2. `requireAuth`: signed in.
3. `notLinked`: not kept in step with Fountain/Feather (409).
4. CSRF on every POST.
5. `CLOSED_POST`: no review on completed, archived or cancelled events, unless `deleteAnything`.
6. `canJudge()`: the entry's wiki.

## 4. Models

| Group | Models | Notes |
|---|---|---|
| People | `User`, `UserGlobalRole`, `UserWikiRole`, `ScopeRole`, `Team` | |
| Events | `Contest`, `ContestSettings`, `ContestWiki`, `ContestMembership`, `ContestPermission`, `EventSeries`, `Edition`, `SeriesSlug`, `LocalEvent`, `EventBlock`, `EventSession`, `SessionAttendance` | Many settings are JSON in text columns (`typeConfig`, `participation`, rounds) |
| Entries | `Submission`, `SubmissionHistory`, `Contribution` | `metadata`, `validation` are JSON text |
| Jury | `Review`, `RoundReview`, `ReviewAssignment`, `ReviewConflict`, `Appeal`, `Fave` | `Review` is unique per (submission, juror) |
| Other | `Session`, `Notification`, `ChatMessage`, `ChatRead`, `AuditLog`, `Tracker`, `TalkJob`, `CertificateTemplate`, `CertificateIssue`, `Organizer`, `OrganizerMember`, `WikiSite`, `Language`, `WikiNamespace`, `SiteSetting`, `LevelSetting`, `RolePermissionChange` | |

**The schema is not changed.** ZuryV2 uses the same schema (packages/db/prisma) and the same
database. No table is renamed, no column dropped, so no score or entry is at risk.

## 5. Background work today

| Timer | Every | New home |
|---|---|---|
| Commons category intake (`commonsIntakeService.sweep`) | 15 min | **`apps/worker`, first** |
| Fountain sync, Feather sync | 1 h | Worker, later |
| Article watch | 30 min | Worker, later |
| Tracking refresh | 1 h | Worker, later |
| Reminders | 1 h | Worker, later |
| Status sweep | 10 min | Worker, later |
| Backup | daily | Worker, later |
| Chat / notification prune | daily | Worker, later |

The intake keeps its place in memory (`since`, `refused` Maps), so a restart
starts over. In the worker it is kept in Redis.

## 6. Where each part goes

See PLAN.md: ZuryV2 is written again in TypeScript (no Express), in packages/shared, packages/db,
apps/api, apps/worker and apps/web, on the same database and schema.
