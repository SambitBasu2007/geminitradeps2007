# NSE Day-Trader Desk

## What this app is

A small, private research tool for NSE day trading. Twice a day it scans a
watchlist, ranks stocks with a rule-based strength score, replays an
opening-range setup against recent bars, writes an AI outlook with one Gemini
call, stores the result in Supabase, and shows it in a simple web page. It
places no orders, predicts nothing and is not financial advice.

Educational only. Market data comes from Yahoo Finance and may be delayed or
wrong. Paper-trade before risking money.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser · Vite + TypeScript"]
    UI["Screens and views"]
    Auth["Supabase browser client<br/>Auth + user-scoped reads/writes"]
    APIClient["apiFetch<br/>attaches user access token"]
    UI --> Auth
    UI --> APIClient
  end

  subgraph Vercel["Vercel · server functions"]
    UserAPI["/api/check<br/>/api/rescan<br/>/api/status"]
    CronAPI["/api/cron/morning · evening<br/>/api/cron/morning-500 · evening-500"]
    Logic["lib/ domain logic<br/>market · ranking · risk · reports"]
    Gemini["lib/gemini.ts<br/>prompt request + retry/timeout"]
    UserAPI --> Logic
    CronAPI --> Logic
    Logic --> Gemini
  end

  Schedule["Vercel Cron"] --> CronAPI
  APIClient -->|"Bearer user token"| UserAPI
  Auth <-->|"Auth + RLS-protected data"| Supabase[("Supabase<br/>Auth + Postgres")]
  Logic <-->|"service role · server only"| Supabase
  Yahoo <-->|"market bars"| Logic
  Gemini <-->|"prompt / response"| Google["Google Gemini API"]
```

## Runtime flow

```mermaid
flowchart TD
  subgraph Reports["Scheduled morning/evening report"]
    Schedule["Vercel schedule"] --> Cron["Cron API route"]
    Cron --> AuthCron{"Cron secret valid?"}
    AuthCron -->|No| RejectCron["Return 401"]
    AuthCron -->|Yes| Run["Load settings and run report"]
    Run --> Day{"Trading day?"}
    Day -->|No| Skip["Save skipped report"]
    Day -->|Yes| Existing{"Already complete<br/>and not forced?"}
    Existing -->|Yes| Noop["Return already done"]
    Existing -->|No| Fetch["Load watchlist and fetch bars"]
    Fetch --> Rank["Compute market stats and ranking"]
    Rank --> Evening{"Evening run?"}
    Evening -->|Yes| Review["Review morning picks"]
    Evening -->|No| Data{"Any usable data?"}
    Review --> Data
    Data -->|No| Failed["Save failed report"]
    Data -->|Yes| AiOn{"AI enabled?"}
    AiOn -->|No| Save["Save report without AI text"]
    AiOn -->|Yes| Prompt["Compact data and build prompt"]
    Prompt --> Gemini["Gemini call<br/>30s timeout · 1 retry"]
    Gemini --> AiResult["Use AI text or record AI error"]
    AiResult --> Save
    Save --> EveningWork{"Evening run?"}
    Failed --> EveningWork
    EveningWork -->|Yes| Settle["Settle paper trades<br/>and clean old data"]
    EveningWork -->|No| ReportDone["Report complete"]
    Settle --> ReportDone
  end

  subgraph Checks["Signed-in opening-range check"]
    User["User submits check in browser"] --> CheckAPI["POST /api/check<br/>Bearer access token"]
    CheckAPI --> AuthUser{"Authenticated and check quota available?"}
    AuthUser -->|No| CheckReject["Return auth/quota error"]
    AuthUser -->|Yes| Chart["Fetch recent bars from Yahoo"]
    Chart --> Compute["Calculate trade check,<br/>risk and replay"]
    Compute --> Explain{"Explanation requested,<br/>AI enabled and quota available?"}
    Explain -->|Yes| CheckGemini["Build explain prompt<br/>and call Gemini"]
    Explain -->|No| Persist["Save check and usage"]
    CheckGemini --> Persist
    Persist --> Result["Return result and optional explanation"]
  end
```

## Folder map

```
api/                 Vercel functions: health, status, check, rescan, and four cron routes
lib/                 Pure market maths and server helpers, one concern per file
  indicators.ts      Daily bars -> StockStats (change, volume ratio, RSI, SMAs)
  score.ts           StockStats -> 0-100 strength score
  rank.ts            Stats by symbol -> Ranking (order, unavailable list, weak day)
  review.ts          Morning picks vs the evening close
  yahoo.ts           Yahoo chart fetch: timeout, retries, concurrency, budget
  tradeCheck.ts      Opening-range check and the result object
  orb.ts             Opening-range detection
  replay.ts          History replay and Monte Carlo
  exit.ts            Stop and target from the range and tick size
  sizing.ts          Quantity from budget, cash buffer and position cap
  risk.ts            PASS/BLOCK verdict and warnings
  runReport.ts       One morning or evening run, shared by both crons
  gemini.ts          One Gemini call, typed result, never throws
  prompts.ts         Prompt text, payload compaction, 6,000-char cap
  reportText.ts      Plain text behind "Copy as text"
  cron.ts            Shared cron handler and constant-time secret check
  auth.ts            Bearer token -> Supabase user
  db.ts              Service-role client and watchlist loader
  env.ts             Integer env vars, retention clamp, Gemini presence
  usage.ts           Per-user daily limits and usage rows
  holidays.ts        Weekend + maintained holiday list
  holidaysData.ts    The holiday list you edit
  http.ts            no-store, short JSON errors, last-resort catch
  time.ts            IST date arithmetic and market-local formatting
  config.ts          Market specs, indices, thresholds, built-in Nifty 50
shared/types.ts      Types shared by server and browser
src/                 Browser app: Vite, strict TypeScript, vanilla DOM
  main.ts            Shell, nav, auth state, route dispatch
  router.ts          Hash router
  api.ts             apiFetch with the bearer token and sign-out on 401
  data.ts            Direct Supabase reads for the signed-in user
  supabase.ts        Browser client; null when unconfigured
  dom.ts             Element/text helpers; no markup strings
  fmt.ts             Display formatting
  ui.ts              Cards, rows, notices, labels, tabs, facts
  style.css          The whole design system
  views/             login, today, watchlist, check, checkResult, history, settings
supabase/schema.sql  Tables, RLS, indexes, cleanup function, 50-symbol seed
supabase/verify.sql  Read-only checks for the schema
tests/               Vitest suite (unit, routes, design, wording)
reference/           Read-only Python pack supplied for comparison; gitignored
```

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Vite dev server for the web page only |
| `npm run dev:full` | `vercel dev` (web page + `/api` functions) |
| `npm run typecheck` | Type-check server and browser projects |
| `npm test` | Run Vitest |
| `npm run build` | Type-check the browser project, then build to `dist/` |
| `npx vercel login` / `npx vercel link` | Sign in and link the local folder to a Vercel project |

## Environment variables

For local work copy `.env.example` to `.env.local` and fill it in. On Vercel,
add the same names under Project Settings, Environment Variables. `.env`,
`.env.local` and every `.env.*` file are gitignored; `.env.example` holds names
only, never values.

| Name | Reaches | Default | Used for |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | browser bundle | none | Browser Supabase client |
| `VITE_SUPABASE_ANON_KEY` | browser bundle | none | Browser Supabase client (public key) |
| `SUPABASE_URL` | server | none | Service client and token validation |
| `SUPABASE_SERVICE_ROLE_KEY` | server | none | Service client; writes reports and checks |
| `GEMINI_API_KEY` | server | none | Gemini call |
| `GEMINI_MODEL` | server | none | Gemini model name |
| `CRON_SECRET` | server | none | Bearer secret for all cron routes |
| `ADMIN_EMAILS` | server | none | Comma-separated owner emails for `/api/admin-settings` |
| `RETENTION_DAYS` | server | `14` (clamped 3-60) | Fallback cleanup window when `app_settings` cannot be read |
| `CHECK_LIMIT_PER_DAY` | server | `30` | Per-user daily checks |
| `EXPLAIN_LIMIT_PER_DAY` | server | `5` | Per-user daily AI explanations |
| `RESCAN_LIMIT_PER_DAY` | server | `10` | Per-user daily rescans |
| `RUN_500_WITH_50` | server | `false` | `true` runs the Nifty 500 report at the end of the Nifty 50 cron, when 150 seconds remain |

Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are public. Never give a
server variable a `VITE_` prefix. The two `VITE_` values are baked in at build
time, so change them in Vercel and redeploy.

Per route:

| Route | Reads |
| --- | --- |
| `GET /api/health` | none |
| `GET /api/cron/morning` | `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `RUN_500_WITH_50` |
| `GET /api/cron/evening` | the same as morning, plus `RETENTION_DAYS` |
| `GET /api/cron/morning-500` | `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL` |
| `GET /api/cron/evening-500` | the same as morning-500 |
| `POST /api/check` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CHECK_LIMIT_PER_DAY`, `EXPLAIN_LIMIT_PER_DAY`, `GEMINI_API_KEY`, `GEMINI_MODEL` |
| `POST /api/rescan` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESCAN_LIMIT_PER_DAY` |
| `GET /api/status` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `ADMIN_EMAILS`, `RETENTION_DAYS`, and the three limit variables |
| `GET/PUT /api/admin-settings` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_EMAILS` |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are also read by `requireUser`,
so every signed-in route needs them.

## Vercel Schedules

`vercel.json` declares four static Vercel Schedules, using path targets to keep
the existing GET handlers:

- `morning-report`: `/api/cron/morning` at `0 2 * * 1-5`
- `evening-report`: `/api/cron/evening` at `0 11 * * 1-5`
- `morning-report-500`: `/api/cron/morning-500` at `30 2 * * 1-5`
- `evening-report-500`: `/api/cron/evening-500` at `30 11 * * 1-5`

Schedules default to **UTC**. Both jobs are in India Standard Time
(`UTC+05:30`, no daylight saving):

- `02:00 UTC` = `07:30 IST`, so the morning job runs within `02:xx UTC`
  (about `07:30 IST`, with Vercel Hobby's 15-minute jitter window), before the
  market opens at `09:15 IST`.
- `11:00 UTC` = `16:30 IST`, so the evening job runs within `11:xx UTC`
  (about `16:30 IST`, with Vercel Hobby's 15-minute jitter window), after the
  close at `15:30 IST`.

The morning run is early so the ranking is ready before the opening range
forms. The evening run is after the close so the day's final prices exist and
the review compares the morning picks with that close.

After deploying to Production, open **Schedules → Schedules** in the Vercel
project dashboard. Select `morning-report` or `evening-report` and choose
**Run Schedule** to trigger it without waiting for the next scheduled time.
The handlers still require `CRON_SECRET`; Vercel sends it in the
`Authorization` header. These path targets remain public URLs, so keep that
secret configured.

Both routes accept `?force=1` for a manual run, but only after the
`Authorization: Bearer <CRON_SECRET>` check passes. A non-forced run is a
no-op if today's report already has status `ok` or `partial`. Use the
PowerShell examples below when you need to force a new run despite an existing
successful report.

## API routes

| Route | Method | Who | What |
| --- | --- | --- | --- |
| `/api/health` | GET | anyone | Liveness check |
| `/api/cron/morning` | GET | `CRON_SECRET` | Build and store the morning report |
| `/api/cron/evening` | GET | `CRON_SECRET` | Build the evening report with the review, then clean up old rows |
| `/api/cron/morning-500` | GET | `CRON_SECRET` | Build and store the Nifty 500 morning report |
| `/api/cron/evening-500` | GET | `CRON_SECRET` | Build the Nifty 500 evening report with the review |
| `/api/check` | POST | signed-in | One opening-range trade check, optional Gemini explain |
| `/api/rescan` | POST | signed-in | Re-rank the watchlist; 10-minute in-memory cache |
| `/api/status` | GET | signed-in | Latest report headers, configuration flags, retention, limits and per-user remaining counts |

Cron routes accept `?force=1` only after the bearer secret check passes. Every
response is `Cache-Control: no-store`; failures are short `{ "error": "..." }`
JSON with a 400, 401, 405, 429, 502 or 500 status.

## Retention and how to check cleanup

The evening cron calls `cleanup_old_data(keep_days)` with `RETENTION_DAYS`
(default 14, clamped to 3-60). It deletes reports whose `run_date` is older
than the window, plus old checks and usage rows. A cleanup failure is logged
and does not fail the report.

To prove it on a deployed app:

1. In Supabase, SQL Editor, insert a row dated 30 days ago:

   ```sql
   insert into public.reports (run_date, kind, status, note)
   values (current_date - 30, 'morning', 'failed', 'retention test');
   ```

2. Run the evening route by hand (PowerShell), replacing the app URL and
   secret:

   ```powershell
   $secret = 'PASTE_YOUR_CRON_SECRET'
   Invoke-RestMethod -Uri 'https://YOUR-APP.vercel.app/api/cron/evening?force=1' `
     -Headers @{ Authorization = ('Bearer ' + $secret) }
   ```

3. Back in SQL Editor:

   ```sql
   select run_date, kind, status from public.reports order by run_date;
   ```

   The 30-day row is gone; today's reports remain. This assumes the default
   `RETENTION_DAYS=14`; if you raised it to 30 or more, use an older date
   (for example `current_date - 90`). Cleanup runs only on the evening route,
   never the morning one.

## Web interface

The browser half is Vite, strict TypeScript and vanilla DOM; it adds no UI
framework. `src/style.css` is the whole design system, built on an
Apple-inspired grammar: SF Pro (or the system UI font) for display and text,
17px body copy, one action blue (`#0066cc`), a single 980px reading column,
8px spacing rhythm, 18px hairline utility cards and pill-shaped buttons. A
full-bleed parchment page header and a dark AI-outlook tile supply the
light/dark rhythm; there are no gradients, shadows, photographs or decorative
images, and no second brand accent. The interface is light-only. Colour is
never the only signal: signed changes carry `+`/`-`, and statuses are written
words such as Complete, Partial, Skipped, Failed, PASS and BLOCK.

Today puts the useful parts first: where the trading day stands, the indices,
the top picks, the review of the morning's picks (evening only), pins and the
AI outlook. The contenders follow as an open list, then next-session analysis
(`lib/outlook.ts`, `lib/insights.ts`). Scan details stay in a closed section. Every
listed stock has a Check link and a Pin button.

A check blocks an entry when the stop or target has already been touched since
the trigger, or when the price is more than half the risk above the entry. A
paper trade is filled at the price seen by the check, must be logged within 10
minutes, and is limited to one per stock per day.

| Hash | Screen |
| --- | --- |
| `#/today` (default) | Latest Morning and Evening report |
| `#/watchlist` | Ranked watchlist, sorting, rescan and the manage-list form |
| `#/check` | One opening-range check with an optional Gemini explanation; `?s=TCS.NS` fills in the symbol |
| `#/history` | Reports by date and the signed-in user's saved checks |
| `#/history/<reportId>` | One report, using the Today renderer |
| `#/history/check/<checkId>` | One saved check, using the Check renderer |
| `#/settings` | Account amounts, app status and sign out |

Reads of reports, watchlist, settings and checks go through `supabase-js` with
the signed-in user's token, so row level security still applies. Writes to the
watchlist and settings use the same client. `/api/check`, `/api/rescan` and
`/api/status` go through `apiFetch`, which adds the bearer token; a 401 signs
the user out.

Successful read results are cached in the current browser tab's session
storage to make tab changes and reloads faster. Recent reports (including
today's scans) are cached for two minutes; watchlist and user-specific records
for one minute. Successful edits invalidate the affected cached values.

`GET /api/status` also returns `remaining`, the per-user counts left today
(`check`, `explain`, `rescan`), so the Check and Watchlist screens can label
their buttons without another round trip.

The Check screen's "Explain with AI" button posts the same check with
`explain: true`. The route re-runs the check (with a new replay seed) and stores
another check row, because `/api/check` is the only endpoint that can write an
explanation. The displayed result blocks are left unchanged; only the AI box
and the quotas update.

`tests/design.test.ts` codifies the design system and the markup bans: one
action blue and the Apple surface tokens; SF Pro first in both font stacks;
corners only from the `--r-*` grammar (5, 8, 11, 18 and pill); 17px body copy
on the 8px rhythm; light scheme only; no gradients, shadows, transitions,
animations, blur, glass, external URLs or `@import`; and no `innerHTML`,
`<img>` or emoji in `src/` or `index.html`.

A production build made without the two `VITE_` values is valid but shows only
a plain "Not configured" message. Set the values in Vercel (or in `.env.local`
for `npm run dev:full`) before building.

## Editing the watchlist

The watched symbols live in the `public.watchlist` table, seeded with the
Nifty 50 by `supabase/schema.sql`. In normal use, edit them in the app:
**Watchlist -> Manage list**. Add one symbol per submit and remove with
**Remove** then **Confirm remove**. Type the NSE ticker with its suffix (for
example `TCS.NS`); the form upper-cases it and accepts up to 20 letters,
digits, dots, `^`, `&` or `-`. The list is read in `position` order and capped
at 60 symbols.

If the table is empty or the read fails, the server falls back to the built-in
`NIFTY50` list in `lib/config.ts`. If you change the default list there, change
the SQL seed in `supabase/schema.sql` too, so a fresh project starts the same
way. Re-check the constituents against NSE's official Nifty 50 list about
twice a year.

## Nifty 500 add-on

The app has two scopes: **Nifty 50** (the default) and **Nifty 500**. A scope
switch sits beside the page title on Today, Watchlist and History. Each scope
has its own watchlist, morning and evening report, ranking and AI outlook.

**Schedules.** `vercel.json` declares four jobs:

| Job | Path | Schedule (UTC) | Approx IST |
| --- | --- | --- | --- |
| `morning-report` | `/api/cron/morning` | `0 2 * * 1-5` | 07:30 |
| `evening-report` | `/api/cron/evening` | `0 11 * * 1-5` | 16:30 |
| `morning-report-500` | `/api/cron/morning-500` | `30 2 * * 1-5` | 08:00 |
| `evening-report-500` | `/api/cron/evening-500` | `30 11 * * 1-5` | 17:00 |

The two Nifty 500 jobs start half an hour after the Nifty 50 jobs, so they do
not overlap. The `-500` routes and `/api/rescan` use a 300-second function
duration. The original morning and evening routes also use 300 seconds so the
optional combined fallback can finish when enabled.

**Two-stage scan.** Nifty 500 uses Yahoo's batch `spark` endpoint first
(20 symbols per request, closing prices only, about 25 requests). A liquidity
filter drops stocks whose last-session traded value is below the owner's
minimum. The strongest candidates (default 100, 40 to 150) are then checked in
full with daily charts. Nifty 50 is unchanged: one chart request per symbol.
If Yahoo rejects both spark ranges, the scanner falls back to full charts for
the list and marks that report partial.

**Known weakness.** The first pass cannot see volume history, so a stock whose
rank depends on a volume surge may fall outside the candidates. Raising the
candidate count reduces this.

**Editing the lists.** The Nifty 50 list is edited in the app under
**Watchlist -> Manage list**. The Nifty 500 list comes from NSE's official file:

1. Download NSE's Nifty 500 constituents CSV and save it as
   `data/ind_nifty500list.csv`.
2. Run `npm run list:500`. It writes `lib/nifty500List.ts` and
   `supabase/nifty500_seed.sql`, and prints the count and any rejected symbols.
3. In Supabase, run `supabase/nifty500.sql`, then `supabase/nifty500_seed.sql`,
   then `supabase/nifty500_verify.sql`.
4. Redeploy. Refresh the list about twice a year.

**Owner settings.** In Settings, Owner controls, you can turn Nifty 500 reports
on or off, set the candidate count (40 to 150) and the minimum last-session
traded value in rupees (default 50,000,000, about 5 crore).

**Limits.** The batch endpoint is unofficial and can change or throttle. Some
NSE symbols are missing on Yahoo. The Nifty 500 list is only as current as the
CSV. Scores are rule-based and have not been backtested. Report times are
approximate because of Vercel Hobby's 15-minute jitter. The app is research only
and not financial advice.

**Fallback.** If your Vercel plan refuses four schedules, set
`RUN_500_WITH_50=true`, remove the two `-500` schedules from `vercel.json`, and
redeploy. The Nifty 50 cron then runs the Nifty 500 report after its own, inside
the same invocation, only when at least 150 seconds remain.

## Editing the holiday list

`lib/holidaysData.ts` exports one array:

```ts
export const NSE_HOLIDAYS: string[] = [
  "2026-01-26",
  "2026-03-04",
];
```

The list ships with the 2027 weekday holidays from NSE circular
NSE/CMTR/78111 (22 December 2026).

Add every NSE trading holiday for the year as a `YYYY-MM-DD` string, in any
order. Weekends are detected separately. Because this is server code, a change
needs a new commit and a Vercel redeploy. Until the list contains at least one
date today or later, the Settings screen shows a holiday warning. Update the
list every year.

A missing holiday means the morning run uses the previous session's bars; the
report note and the stale warning on the evening report are the clues.

## Security notes

- **Browser bundle:** only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
  are inlined. `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`
  and `CRON_SECRET` are read with `process.env` on the server only.
  `tests/check.test.ts` and `tests/status.test.ts` assert that responses do not
  contain the service or Gemini key.
- **Route guards:** `/api/check`, `/api/rescan` and `/api/status` call
  `requireUser` before any database or Yahoo work; both cron routes call the
  constant-time `cronAuthorized` check before `runReport`, and `?force=1` is
  read only after it passes. `/api/health` is public and does no work.
- **Input validation:** `/api/check` accepts only a symbol matching
  `^[A-Za-z0-9.^&-]{1,20}$` (normalised to `.NS`), a stop of `or-mid` or
  `or-low`, a target of 1, 1.5 or 2, and 1,000, 5,000 or 10,000 replays.
  Database checks back this up: symbol shape, positive amounts, allowed
  report/check/usage kinds, and unique `(run_date, kind)`.
- **Row level security:** enabled on all five tables. `reports` is read-only
  for signed-in users; `checks` is readable only by its owner; `settings` is
  owner-only; `usage_log` has no policy, so only the service role touches it.
  Only the service role writes reports, checks and usage.
- **Rendering:** `src/dom.ts` appends strings with `createTextNode` and sets
  attributes with `setAttribute`. There is no `innerHTML` anywhere, so AI text
  and server notes are always text, never markup.
- **Logs and responses:** the server logs only `error.message`; API errors are
  short messages with no stack trace and no secret. `.env*` and `reference/`
  are gitignored, and `.env.example` contains names only.

## Limits

**What this app is.** A research aid. It ranks stocks with a fixed rule set,
replays an opening-range setup against recent history, and has Gemini write a
short summary of numbers the code computed. It places no orders, predicts
nothing and is not financial advice. The score has not been backtested, and
most day traders lose money, so paper-trade first.

**Known limits.**

- Yahoo Finance data is free and unofficial. It can lag, be wrong, rate-limit a
  cloud server or change without notice.
- Vercel Hobby Schedules can run within a 15-minute jitter window, so report
  times are approximate.
- The replay is a close-based simulation from the stock's own recent bars. It
  is a plausibility check, not a forecast.
- The daily loss limit applies to paper trades only. It counts settled losses
  and open trades whose stop has been touched; it cannot see your broker account.
- During market hours a live rescan scores volume from the last full session.
- Holidays come from a list you maintain. A missing holiday means a report
  built from the last session's data.

**Please verify (I could not confirm these).**

- The Vercel Hobby plan's current terms for personal use.
- Supabase's free-plan database size (about 500 MB), the pause-after-inactivity
  rule, and the current names of the anon and service keys.
- Gemini's free-tier limits, current model names, and the current
  `@google/genai` call shape.
- NSE's tick size of 0.05 rupees for ordinary shares, and the current Nifty 50
  list.
- That Yahoo's chart endpoint answers requests from Vercel's servers; the
  first forced run will show this.
- That relative imports ending in `.js` build correctly on Vercel (the
  `/api/health` check tests this early).

## After deployment

Run these once, in order, and check the result:

1. `https://YOUR-APP.vercel.app/api/health` returns `{"ok":true,...}`.
2. The login screen accepts your Supabase user.
3. **Watchlist** shows 50 stocks.
4. A forced morning run creates a report and **Today** shows it:

   ```powershell
   $secret = 'PASTE_YOUR_CRON_SECRET'
   Invoke-RestMethod -Uri 'https://YOUR-APP.vercel.app/api/cron/morning?force=1' `
     -Headers @{ Authorization = ('Bearer ' + $secret) }
   ```

5. After step 4, a forced evening run creates the review and runs cleanup (see
   the retention section above).
6. **Settings** shows the holiday warning until `lib/holidaysData.ts` has an
   upcoming date.

## Differences from the Python pack

The pack in `reference/` is read-only reference material, kept on the owner's
machine and gitignored. These are the places where this TypeScript port
deliberately differs.

### Market data and scoring (Part 3)

- `computeStock` takes an optional market offset (default IST) for `asOf`,
  because the local date of the last bar needs the chart's `meta.gmtoffset`.
- Rounding is half away from zero (`Math.round`); Python's `round()` is
  half-even. Only exact `.5` ties can differ.
- RSI thresholds are compared against the stored one-decimal RSI, as displayed.
- `scanned` counts ranked and unavailable symbols; the pack did not report it.
- The pack capped a watchlist at 40 symbols (`MAX_STOCKS`); here the whole
  watchlist is scanned and the time budget decides what finishes.
- Yahoo calls use one host (`query1`), a 10 s timeout, at most 2 retries with
  600 ms backoff, 6 concurrent requests, a 150 ms stagger and an 80 s budget.
- A chart whose candles are all null returns `{ ok: false, error: "no bars" }`.

### Single-stock check (Part 4)

- Time is epoch arithmetic with a `MarketSpec` (`IN`, `US_TEST`). The pack used
  time-zone objects plus NSE/NYSE holiday and early-close tables; version 1 has
  no holiday calendar and no early close. A holiday therefore looks like
  `closed` only because Yahoo returns no bars.
- The trigger is the first complete bar after the 15-minute range whose close
  is above the range high. The pack also required the bar to close inside the
  no-entries window and supported a `min_volume_x` filter; both are dropped.
- A bar counts as complete from `t + 300 <= now`. The pack also waited for
  Yahoo's `data_time` to catch up (`SETTLE`); that is dropped, so a bar can
  count a few seconds before Yahoo's own data settles.
- Stops are floored to the market tick, not to the cent. Targets are rounded to
  the nearest tick; the pack rounded to the cent.
- Only `or-mid` and `or-low` stops exist. The pack's `price`, `pct` and `atr`
  stop rules are not ported.
- History replay uses earlier sessions with at least 90 % of the expected bars
  ("near-complete"). The pack required every single session bar.
- History replay always walks to the session end. The pack's `--until` cutoff
  and its `last` bar index are not exposed.
- Monte Carlo: the spec's method is used, not the pack's. Return pools are built
  from bar-to-bar returns at indexes `k-2..k+2` of earlier sessions; each replay
  draws one return per bar from that index's pool. The pack sampled past OHLC
  ratios with a randomly shifted index window and simulated intrabar
  high/low touches. Because of both changes, the percentages differ from the
  pack's output; `pStop > pTarget` and the neither-level band match.
- First-touch in the simulation uses bar closes only (a close-based
  simplification, as specified), so a stop and target touched inside one bar
  are not both considered.
- The pack's fan chart, sample paths, histogram and R-band output are not
  built.
- The verdict uses `needed = 1 / (1 + targetR)` with the ±0.05 and ±0.15 bands
  from the spec. The pack's wording for non-1R targets ("break-even") is not
  reproduced; only "coin flip" wording is used.
- Sizing always starts from `budget` in user settings, with a 10 % cash buffer
  and a 75 % position cap. The pack could also size from a `portfolio.json`
  cash value, a live price, a limit price, a blocked list, a minimum order and a
  minimum reward:risk block. Those are not ported.
- The risk verdict blocks only on: fewer than one share, reward:risk under 1.0,
  outside the entry window, and cost above max order. Warnings cover a replay
  leaning toward the stop, a stale last bar (over 15 minutes) and the daily
  loss rule being shown but not enforced. The pack's duplicate-order, ticker,
  daily-loss and holiday checks are not ported.
- Statuses are `closed`, `before_open`, `waiting`, `expired` and `triggered`;
  the pack's `no-data` and `pre-open` phases are folded into those.
- `asOf` is the local date of `now` (YYYY-MM-DD); all other times are `HH:MM`.

### Gemini and text (Part 5)

- Gemini uses `@google/genai` with a 30 s timeout and one retry (600 ms
  backoff); the pack used `google-genai` in Python with no retry.
- The 200-word limit for the explain task is not restated inside the prompt
  because the shared rules and the task text are fixed; the shared cap of 220
  words still applies.
- Payloads are capped at 6,000 characters. For the explain payload the
  per-session trade list is dropped first, then only the counts and the Monte
  Carlo summary are kept. Stock symbols lose their `.NS`/`.BO` suffix in the
  prompt, because the model only needs the ticker.
- `reportToText` builds the plain text behind the "Copy as text" button block
  by block. There is no Telegram or other outbound messaging; reports exist
  only on the web page and in that copied text.
- The footer wording is the one specified for this app, not the pack's
  `vol = ...` note.

### Server, storage and scheduling (Part 6)

- The app runs as Vercel functions with Supabase for storage and auth. The
  pack ran as a script or GitHub Action with Telegram delivery; there is no
  outbound messaging here.
- The watchlist lives in `public.watchlist` and is edited in the app, with a
  built-in Nifty 50 fallback. The pack read `watchlist.txt`.
- Reports, checks, settings and usage are separate tables with row level
  security. The pack wrote files beside the script.
- The browser never holds the service key. `/api/check`, `/api/rescan` and
  `/api/status` validate the Supabase access token on every request; the cron
  routes validate `CRON_SECRET` in constant time.
- The two Vercel Schedules use UTC with Vercel's Hobby 15-minute jitter
  window. A
  non-forced run skips when today's report is already `ok` or `partial`, and
  `(run_date, kind)` is unique; `?force=1` is for manual runs after the secret
  check.
- Per-user daily quotas (`check`, `explain`, `rescan`) are counted from
  `usage_log` in IST days. The pack had no quotas.
- Cleanup is a SQL function called at the end of the evening run. The window
  is clamped to 3-60 days.
- Holidays come from the maintained `lib/holidaysData.ts` list. The pack had
  exchange calendars; here weekends are automatic and holidays are explicit.
- Outside calls use timeouts, at most two retries and typed results. A report
  run stores `failed` instead of throwing when no market data arrives.

