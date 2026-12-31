# Dynasty Draft Assistant -- Product Specification

## Purpose

A web-based dynasty fantasy football draft assistant that integrates with Sleeper to provide real-time, personalized draft recommendations. The app guides the user on which players to draft based on their team's roster construction, win window, positional needs, and a proprietary scoring system. It also suggests trades to move up or down in the draft order, and transitions into a Trade Hub in the off-season for buy/sell analysis.

---

## Implementation Status

**Fully implemented and deployed as of May 3, 2026.**

| Layer | Status | URL |
|---|---|---|
| Frontend (React PWA) | Live | https://draftassist-chi.vercel.app |
| Backend (Node/Express) | Live | https://draftassist.onrender.com |
| Database (MongoDB Atlas) | Live | M0 free tier cluster |

### Key Post-Spec Changes Made During Build

- **`vite-plugin-pwa`** upgraded from `0.19.8` → `^1.2.0` to support Vite 6; `serialize-javascript` pinned via `overrides` to `>=7.0.5` to fix two high CVEs (GHSA-5c6j-r48x-rmvq, GHSA-qj8w-gfj5-8c6v)
- **GitHub Actions CI** added (`.github/workflows/audit.yml`): runs `npm audit --audit-level=high` and `npm run build` on every push/PR to `main` for both backend and frontend
- **`frontend/vercel.json`** created inside the `frontend/` directory (Vercel reads config relative to Root Directory); rewrites `/api/*` to Render and all other paths to `index.html` for React Router
- **Admin routes** (`/api/admin/*`) added: manual scraper trigger endpoints and data freshness status, protected by `requireAuth`
- **Dashboard data panel** added: shows per-source last-updated timestamps (FantasyPros, KTC, Underdog) and a **Refresh Rankings Now** button to trigger scrapers on-demand without waiting for the 3am cron
- **`.gitattributes`** added with `* text=auto eol=lf` to normalize all line endings to LF in the repository
- **League-relative team outlook model** replaced the old single-team win-window bands. Labels now include: **Built To Win**, **Sustainable Contender**, **Contending**, **Aging Contender**, **Re-Tooling**, **Rebuilding**. Classification uses league-relative roster strength, last-season finish context (wins/losses/points-for when available), prime/aging mix, top-end market metrics, and positional weak points
- **Render free tier note**: instances spin down after 15 min; first request after sleep takes ~30s. `FRONTEND_URL` env var must be set to the Vercel URL to pass CORS. `MONGODB_URI` must be set manually (not synced from render.yaml). Atlas Network Access must allow `0.0.0.0/0` due to Render's dynamic IPs.
- **Seed data**: 48 2025 rookies pre-loaded in `backend/data/rookieSeed.json` as starting point; scrapers merge live data on top once source sites publish post-draft dynasty rankings (typically within days of the NFL Draft)
- **Mongoose deprecation fixes**: All `findOneAndUpdate` calls updated from `{ new: true }` → `{ returnDocument: 'after' }` across `auth.js`, `leagues.js`, and `learningEngine.js` (×2) -- committed `08a0e17`
- **2026 rookie class seeded**: `backend/data/rookieSeed2026.json` added with the dynasty Top 48 age/opportunity-adjusted SF rookie board (Carnell Tate #1 overall). Startup guard updated from a global `count === 0` check to a year-specific `countDocuments({ nflDraftYear: 2026 }) === 0` so new draft-year classes seed alongside existing data without wiping the DB -- committed `1a31815`
- **`POST /api/admin/seed-rookies/:year`** endpoint added: manually seeds a draft class from `rookieSeed{year}.json` if the year is not yet in the DB; skips with a message if already seeded. Dashboard has a **Seed 2026 Rookie Class** button as a manual override
- **Sleeper player ID sync**: `POST /api/admin/sync-sleeper-ids` endpoint added -- back-fills any missing `sleeperId` values on Player documents using name+position matching (handles `Jr.`/`Sr.`/`II`/`III`/`IV` suffix variants). Dashboard has a **Sync Sleeper Player IDs** button as a manual override. This runs automatically on every startup -- committed `71da687`
- **Veteran player import**: `POST /api/admin/import-sleeper-players` endpoint added -- upserts all QB/RB/WR/TE players from Sleeper's `/players/nfl` into the DB. On insert: sets `name`, `position`, `sleeperId`, `team`, `age`, `injuryStatus`. On update: only refreshes `team`/`age`/`injuryStatus`, never overwrites `ktcValue`/`fantasyProsValue`/`dasScore` from scrapers. Dashboard has an **Import All Sleeper Players** button as a manual override. Runs automatically at startup when DB has fewer than 500 players and weekly every Sunday at 2am via the scheduler
- **`learningEngine.js` SyntaxError fix**: 149 lines of stale duplicate code (containing bare top-level `await` calls) were removed from after the `module.exports` block. This code was unreachable and caused a `SyntaxError: await is only valid in async functions` crash on Render (Node v24, CommonJS) -- committed `ed3f5fc`
- **`playerMap` veteran fallback in `leagues.js`**: After building the primary DB-keyed map, the `GET /api/leagues` handler also fetches the Sleeper player map (from 24h in-memory cache) and fills in any skill-position player IDs not yet in our DB. This is a safety net for players added mid-season between weekly sync runs
- **Devy drafted-note cross-reference in `GET /api/leagues/:leagueId/devy-pool`**: commissioner-managed player notes/nicknames are now parsed for parenthetical devy names (including multiple names in one note), matched against devy DB records, and merged into the **Drafted Devy** tab with owner username + team context. These note-derived drafted devy names are also excluded from the Available Devy pool to keep availability current across all leaguemates
- **Manager-linked devy ownership cache (`DevyOwnershipSnapshot`)**: every devy-pool read now upserts observed drafted devy rows (roster + note-derived) into MongoDB with manager, team, and league attribution. Subsequent note parsing checks this cross-league cache first to resolve devy name matches faster for other users and leagues
- **`sleeperService.getAllPlayers()` cached**: Added 24h in-memory cache to avoid repeated ~2MB Sleeper API fetches within the same process. Cache is invalidated on Render restart
- **`sleeperSync.js` service created**: `backend/src/services/sleeperSync.js` centralises `importSleeperPlayers()` and `syncSleeperIds()`. Both admin endpoints and the scheduler delegate to this service -- no duplicated logic
- **Automated startup sequence** (`server.js`): (1) seed 2025 rookies if DB empty, (2) seed 2026 rookies if none present, (3) import all Sleeper skill-position players if DB has fewer than 500 total, (4) sync `sleeperId` for any unmatched players, (5) start scheduler
- **Weekly Sleeper sync job** added to `scheduler.js`: runs every Sunday at 2am -- re-imports to refresh team/age/injury and back-fills any new ID gaps
- **`POST /api/admin/load-player-data`** endpoint wired up: triggers the one-time deep-load scrapers (PFR combine stats, ESPN draft results, RotoWire college injuries) on demand. Previously `loadPlayerData()` was exported from `scrapers/index.js` but not reachable via any route
- **College stats fields added to Player model**: `collegeYprr`, `collegeYardsPerRec`, `collegeReceptions`, `collegeRushYpc`, `collegeTDs` fields added to the Player schema. These are the primary DAS inputs for rookies when NFL production data is unavailable. `collegeYprr` (PFF college) is preferred; `collegeYardsPerRec` (PFR-scraped) is the proxy fallback
- **PFR scraper expanded with college stats**: `pfrScraper.js` now exports `fetchCollegeReceivingStats(year)` and `fetchCollegeRushingStats(year)` in addition to combine data. Sources: sports-reference.com/cfb play-index (receiving: YPR, rec, recYds, TDs; rushing: YPC, rushAtt, rushYds). Filtered to players with 50+ targets / 50+ rush attempts to reduce noise
- **Scoring engine updated for college data**: `scoringEngine.js` rookies (no NFL stats) now use `collegeYprr` → `collegeYardsPerRec` → draft capital fallback chain for WR/TE production score. RBs use `collegeRushYpc` + `collegeReceptions` (20+ is a strong pass-game signal). QBs unchanged (draft capital + conference strength remain primary). SuperFlex QB need detection confirmed correct
- **`loadPlayerData()` now persists scraped data**: Previously the function called scrapers but discarded the results. Now it fetches combine (`fetchCombineData`), college receiving (`fetchCollegeReceivingStats`), and college rushing (`fetchCollegeRushingStats`) in parallel, then upserts `athletics.fortyTime`, `athletics.verticalJump`, `collegeYardsPerRec`, `collegeTDs`, `collegeReceptions`, and `collegeRushYpc` onto all Player documents where `nflDraftYear >= 2025`. Matching is by `player.name` (case-insensitive)
- **Rookie/devy class-year guardrail added to recommendations**: draft recommendation endpoints now detect rookie/devi contexts using draft shape and metadata (`rookie|devy`) and enforce single-class filtering by `nflDraftYear`. In offseason cases where Sleeper season lags, the backend auto-promotes to current calendar year when that class exists. Optional override: `?classYear=YYYY`
- **Roster-depth-aware recommendation fit scoring**: recommendation sorting now blends DAS with roster composition fit. Logic includes: SuperFlex QB floor (must cover 2 starters; 3-4 rostered is sufficient), RB/WR depth bands scaled by starter slots (e.g., 2 RB starters => ideal 4-6 RB depth), TE de-prioritization unless TE premium, and starter-opportunity/runway adjustments via depth chart + age
- **32-team league exclusion for draft recommendations**: draft recommendation endpoints skip/disable recommendations for leagues with 32 teams, while preserving league/manager scouting data for analysis
- **Scouting Hub UX overhaul**: scouting now supports (a) global manager search, (b) selected-league-only search/filtering, and (c) league dropdown scoping that shows only managers from that league. Default view no longer dumps all leaguemates; data is still prefetched for fast filtering
- **Manager identity mapping fixed**: manager display names are now primary, with team names shown separately (important for emoji-heavy/custom team names). League-scoped scouting returns all league managers even if a manager has no saved `ManagerProfile` yet
- **Trade engine rebuilt — `tradeEngine.js`**: Full rewrite of trade-up/trade-down suggestion logic. `buildTradeUpPackages()` and `buildTradeDownPackages()` now generate concrete package options (up to 3 per suggestion) with individual assets tagged as picks or players. Up to 2 assets per side. Each package includes a `fairness` label (`fair` / `slight-favour-them` / `aggressive`) and `overpayPct` percentage so the user knows exactly how lopsided an offer is before sending it
- **Dual-scale trade values — FP + KTC**: All assets (picks and players) in every trade package carry both `fpValue` (FantasyPros scale, 0–100) and `ktcValue` (KeepTradeCut scale, 0–10000). A consensus FP value is computed as a weighted average (55% FP + 45% KTC-normalized) when both sources are present; falls back to whichever is available. Players with only `fantasyProsValue` (no `ktcValue`) are no longer excluded from tradeable player lists
- **FP-calibrated pick value curve**: `fpPickValue(overallPick)` anchored to April 2026 FantasyPros Dynasty Trade Value Chart (1.01 = 68 FP, 1.03 = 58 FP, user-confirmed). Future pick labels keyed to FP gap needed (e.g. gap ≥ 20 FP → "2027 1st (Late)"). `pickKtcValue()` converts FP pick values to KTC scale for display. `estimatePickValue()` kept as a KTC-scale alias for scoring engine / availability predictor compatibility
- **Proportionate player candidates in trade-up packages**: player candidates are now range-filtered to `[60%, 150%]` of the gap value (`neededToAdd`). This prevents over-suggesting a high-value player (e.g. 30 FP) to bridge a small gap (10 FP), which was causing nonsensical packages like "Aaron Jones + Jalen Wright + 1.03 for the 1.01"
- **Near-even trade-up threshold raised**: gaps ≤ 5 FP (~1 pick spot) now return a "Straight Swap" package rather than requiring the user to add a player or future pick. Trade-down straight-swap threshold raised to ≤ 6 FP
- **Trade-up overpay premium reduced**: from 12% → 10% premium applied when moving up. Trade-down requests 88% of surplus back (unchanged)
- **`TradePanel.jsx` redesigned**: expandable `TradeUpCard` / `TradeDownCard` components with `PickValueBar` (shows both FP and KTC for each pick), `PackageOption` rows (give/receive asset pills, fairness badge, overpay %), and `AssetTag` pills showing `"21 FP / 2,940 KTC"` for players or `"58 FP / 8,097 KTC"` for picks
- **`HintTradeCard` in `DraftMode.jsx`**: strategy hint banner now renders expandable trade cards with pick value bars and package options instead of plain text reason strings
- **BPA stale closure fix in `DraftContext.jsx`**: `fetchState` callback no longer depends on `queue` (removed from `useCallback` deps). Queue updates use functional `setQueue(q => ...)`. `useEffect` deps changed to `[fetchState]` so mode changes trigger an immediate re-fetch and interval restart
- **Trade direction gate removed**: `/api/draft/:id/trades` route previously only called `suggestTradeUp` when `marketRank < myNextPickNumber`. Gate removed — trade-up always runs; `suggestTradeUp()` itself correctly filters to managers picking before the user
- **Completed draft grading model changed (league grade endpoint)**: draft grades now use direct ADP deviation (avg picks vs ADP) with explicit `A/B/C/D/F` thresholds. Sorting and rank assignment are now displayed in descending grade order (`A -> F`) with in-grade tie-breakers by ADP deviation score
- **Completed-draft ADP ingest updated for rookie context**: rookie observations are now correctly identified from rookie/devy draft shape and draft season, persisted into `sleeperRookieObservedAdp`, and blended into `expectedAdp` as the preferred signal when available
- **Devy pool hardening for drafted/duplicate misses**: pool build now overlays DB rosters with live Sleeper rosters, excludes picked players regardless of draft status (in-progress or complete), excludes full roster membership (`allRosterIds`), and dedupes rostered/available rows by canonical identity (owner + devy identity for rostered, sleeperId/name+position for available)
- **Alias mismatch fallback exclusion added**: reverse fuzzy matching now excludes available DB records when note-candidate names map back to the same player despite name variations/typos (e.g., `Nate/Nathan`, `Frazier/Fraizer`, truncated school suffixes)
- **User-reported devy discrepancy workflow added**: available devy rows now expose a `Report drafted` action that submits a discrepancy report; backend persists report reason/details in `DevyDiscrepancyReport`, applies learning updates to `ManagerProfile`, and sends a maintainer email via SMTP when configured
- **Devy pool background refresh**: the `DevyPool` component re-fetches automatically (every 45 seconds, or every 10 seconds while the league draft is live; see `refreshHintMs`) so picks made mid-session are excluded without a manual page reload; background errors are silently swallowed to avoid overwriting visible error state
- **Reversed-name drafted exclusion**: exclusion logic now handles token-order mismatches (e.g. `Hardy Ahmad` vs `Ahmad Hardy`) so drafted players are not shown as available regardless of name-field direction in the source data
- **Discrepancy email diagnostics logging**: backend now logs safe SMTP diagnostics for devy discrepancy notifications (attempt start/end, timeout wrapper timing, report ID correlation, and provider error metadata without exposing SMTP credentials) to speed production troubleshooting
- **Discrepancy email header hardening**: SMTP `to`/`from` and dynamic subject segments now strip CR/LF and normalize whitespace before send to prevent header-injection attempts from user-supplied values
- **SMTP IPv4 enforcement hardening**: discrepancy email delivery now pre-resolves SMTP hostnames and connects directly to the resolved IPv4 address (while preserving TLS SNI via original hostname) to avoid IPv6 `ENETUNREACH` failures on restricted hosts
- **Devy graduation filter fix**: available devy pool now checks `devyClass <= currentYear` in addition to `nflDraftYear`; scraper-sourced records (KTC/NFLMDB/Sheet) store draft year in `devyClass` only, so 2026-class players were bypassing the graduation gate entirely
- **Devy 2026-class graduation nuance**: current-year `devyClass` players are only excluded when they also have `team` set in the DB (confirmed NFL pick); undrafted or school-returned players stay in the devy pool; past classes (`devyClass < currentYear`) are always swept
- **refreshDevyRankings graduation sweep**: after each rankings refresh a bulk `updateMany` now clears `isDevy` from any record where `devyClass <= currentYear` so the DB self-heals on each scheduled run
- **fix-devy-flags no-sleeperId path**: admin endpoint no longer blindly keeps scraper-sourced players that lack a Sleeper ID; now checks `devyClass`/`nflDraftYear` and clears graduated players even when no Sleeper record is present
- **PR quality gates enforced**: merges to `main` are now expected to require passing security audits, backend/frontend unit tests with coverage thresholds, and a docs-update guard that fails when source code changes without updates to `spec.md` and/or `SETUP.md`
- **Local pre-push gate expanded**: repo hooks now run security audit plus backend/frontend coverage checks before push to reduce CI churn and catch regressions earlier
- **Docs-update rule enforced locally**: a new pre-commit hook now blocks commits when app code changes without staged updates to `spec.md` and/or `SETUP.md`; pre-push also runs `docs:check` to block outgoing pushes that violate the docs rule across commit range
- **Coverage directories gitignored**: `backend/coverage/` and `frontend/coverage/` are now excluded from version control; test-run artifacts are regenerated on each `npm test` run and do not need to be tracked
- **December 2026 security dependency refresh**: `npm audit fix` across root, `backend/` and `frontend/` lockfiles (mongoose 9.13.4 / mongodb 7.9.1, axios 1.22.0, vite 6.4.6 and transitive packages); `nodemailer` `^9.0.3` → `^10.6.6` (v10's only breaking change is Node >= 20) and `react-router-dom` `^6.28.0` → `^7.18.7` (same `BrowserRouter`/`Routes`/hooks API) to clear the remaining high advisories. Remaining moderates have no non-breaking fix: `css-what` via `cheerio`, and `glob`/`minimatch` via dev-only `c8` and `vite-plugin-pwa`
- **Remaining moderate advisories cleared (Dec 18, 2026)**: `npm audit` is now 0 in root, `backend/` and `frontend/`. `css-what` is forced to `^8.1.0` via `overrides` in root and `backend/` (cheerio 1.2.0 / css-select 5 still ask for v6; v8 is ESM-only and is loaded through Node's `require(esm)`, so Node >= 20.19 is required; Render runs 24.14.1). Every literal selector in the scrapers and `tradeValueSources.js` parses and matches identically under v6 and v8. `backend/` overrides `test-exclude`'s `glob` to `^15.0.8` and `minimatch` to `^11.0.17` (dev-only, under `c8`). `frontend/` bumps `vitest` and `@vitest/coverage-v8` to `^4.1.12` and overrides `glob` to `^15.0.8` (used only by `workbox-build`; same 5 precache entries); `semver` refreshed to 7.8.6 / 6.3.2. No source or runtime dependency changes
- **Mongoose 9.13.5 (Dec 30, 2026)**: `mongoose` `^9.5.0` → `^9.13.5` in root and `backend/` (lockfiles resolve 9.13.5, mongodb driver unchanged at 7.9.1) to clear GHSA-5cx5-32j5-vrmm, where own `__proto__` keys in query or aggregate options could inject inherited options. The app was not exposed (every call passes literal options or none, and no route passes request objects as options), so this closes the risk for future code. No source changes
- **API root redirects to the web app**: `GET /` on the Render backend now redirects to `FRONTEND_URL` (falls back to a short JSON note when unset), so opening the backend URL in a browser no longer shows a bare `{"error":"Not found"}`; `/health`, `/api/*` and the 404 for other paths are unchanged
- **Render cold-start handling on login**: Render's free instance sleeps when idle and only starts when an `/api` request reaches it; opening the Vercel app alone loads static files and does not wake it. Before this change the first login timed out and showed "Login failed", and a saved session was wiped because any `/auth/me` error removed the token. Now: `GET /api/health` (reachable through the Vercel `/api` proxy, mounted before the rate limiter, no auth) returns `{ ok, db, ts }`, with 503 until MongoDB is connected. `AppProvider` pings it on page load so Render starts spinning up while the user types. `frontend/src/utils/serverWake.js` treats timeouts, network errors, 502/503/504 and non-JSON 5xx as "server still starting", polls `/api/health` every 3s for up to 3 minutes, then retries the login or session restore once. The login page shows "Waking up the server… (Ns)" and a "Waking server..." button instead of an error; "Login failed" only shows for a real answer from the backend (like an unknown username), and a server that never comes up shows "The server didn't start in time. Please try again in a minute." A saved token is only removed on a 401. The health check polls the app's own backend rather than Render's API, because Render's API needs a secret key that can't be put in the browser. The root `/health` route is unchanged
- **Waking note shows from page load (follow-up)**: the first version only showed "Waking up the server" after a request had failed, so a slow login that eventually worked (Render holds requests while it starts) showed only "Connecting..." with no explanation. Now `monitorServerWake` in `frontend/src/utils/serverWake.js` watches `/api/health` from the moment the page opens; if it hasn't answered within 2 seconds, the login page and the session-restore screen show "Waking up the server... (Ns)" with a live seconds counter until the server answers, whether or not the user has pressed Connect. Login and session restore share the same counter. If the server doesn't come up within 3 minutes, the login page says to refresh in a minute
- **KeepTradeCut pull removed (December 2026)**: KTC's terms forbid automated collection, so the app no longer fetches anything from keeptradecut.com. `keepTradeCutScraper.js` is deleted; `refreshDailyRankings()` now refreshes only FantasyPros rankings and Underdog ADP, and `refreshDevyRankings()` uses only NFL Mock Draft DB, FantasyPros devy and the commissioners' Google Sheet. Everywhere the app used `ktcValue` / `ktcRank` (trade packages, pick values, the Trade Hub, Team check-up, win window, positional context, buy/sell alerts, value gap badge, draft board, devy and rookie pools) it now uses the new `Player.marketValue` / `marketRank` / `marketValueSource`: one app-wide superflex value on a 0–10,000 scale, the FantasyPros trade chart's value as a percent of its top player, else DynastyProcess's. `refreshTradeValues()` writes it after each check (`syncMarketValues()`), and clears it for players no longer on either source. Buy/sell alerts now trend the stored FantasyPros value snapshots. The KTC trade calculator stays as a link for checking a deal by hand. Stored KTC data is removed: at startup `services/legacyKtcCleanup.js` (`clearLegacyKtcData()`) unsets `ktcValue`, `ktcRank`, `devyKtcValue` and `devyKtcRank` on every Player record and deletes `RankingSnapshot` rows with source `ktc`, logging the counts as `[Server] Legacy KTC cleanup`. It uses the native collections (the fields are gone from the Mongoose schemas) and matches nothing once done. `ktc` is removed from the `RankingSnapshot` source enum, and the `ktcValue` numbers are removed from `rookieSeed.json` and `rookieSeed2026.json`. DynastyProcess's data repo says it is published to support apps and developers (GPL-3.0, free), so it stays a source.

---

## Core Fantasy Football Principles (Scoring Engine Inputs)

The app's recommendations are grounded in the following positional evaluation criteria:

**Wide Receivers**
- Yards per route run (YPRR) is the primary production metric
- Draft capital (NFL round) is a strong indicator of long-term opportunity
- Target competition on the NFL team affects opportunity ceiling
- Athletic testing (40 time, vertical, RAS/SPARQ) predicts route separation and YAC ability

**Running Backs**
- Draft capital and target competition are key value drivers
- 20+ receptions in a college season is a strong indicator of a pass-game role in the NFL
- Age is critical -- RB production drops sharply after age 27
- Athletic testing predicts elusiveness and open-field ability

**Quarterbacks**
- Draft capital is the strongest predictor of opportunity
- College success against top-tier competition (Power 5 / CFP) matters
- SuperFlex leagues create premium QB value regardless of depth chart position

**Tight Ends**
- Pass-catching TEs are more valuable than blocking-first TEs for fantasy
- Blocking TEs see the field earlier but have limited target share
- Draft capital and pass-catcher classification are primary inputs

**All Positions**
- 1st, 2nd, and 3rd round NFL draft picks have the highest long-term success probability
- Injury history (college and NFL) is a negative signal and penalizes the Draft Assistant Score
- Dynasty age windows: RBs decline post-27, WRs post-29

---

## Backend Architecture

### Directory Layout (`backend/src/`)

```
server.js           Entry point: DB connect → seed → Sleeper import → sync IDs → start scheduler
app.js              Express app: middleware, route mounting, CORS
config/db.js        Mongoose connection
jobs/scheduler.js   node-cron registered jobs (daily rankings, weekly depth charts, weekly Sleeper sync)
middleware/auth.js  requireAuth middleware (Bearer token → req.user)
models/             Mongoose schemas (Player, League, ManagerProfile, RankingSnapshot, DevyOwnershipSnapshot, DevyDiscrepancyReport, User)
routes/             Express routers (one file per domain)
  admin.js          Protected management endpoints
  auth.js           Login / logout / session check
  draft.js          Live draft board, polling, queue
  leagues.js        League + roster fetch, win window, alerts
  players.js        Player search, detail, DAS
  tradehub.js       Off-season trade suggestions, team check-up (weak spots + trade ideas)
scrapers/
  index.js          Orchestrator: refreshDailyRankings(), refreshDepthCharts(), loadPlayerData()
  fantasyProsScraper.js
  underdogScraper.js
  ourLadsScraper.js
  pfrScraper.js
  espnScraper.js
  rotowireScraper.js
services/
  sleeperService.js   All Sleeper API calls; getAllPlayers() has 24h in-memory cache
  sleeperSync.js      importSleeperPlayers() + syncSleeperIds() — used by startup, scheduler, and admin routes
  scoringEngine.js    calculateDAS() — Draft Assistant Score
  winWindowService.js computeRosterMaturity() + computeLeagueOutlooks() + analyzePositionalNeeds()
  alertService.js     generateBuySellAlerts()
  learningEngine.js   ingestDraft() + learnFromUserLeagues() + generateScoutingNotes() + ingestDevyDiscrepancyReport()
  discrepancyReportService.js  Devy discrepancy reason inference + SMTP email dispatch
  tradeEngine.js      Trade suggestion logic (takes an optional per-league valueContext)
  tradeValueService.js  Fetches, matches, stores and serves monthly FantasyPros chart + DynastyProcess values
  availabilityPredictor.js  Pick-by-pick availability probability
  teamReportService.js  Team check-up: loads rosters, projections and values, builds weak spots + trade ideas
  tradeAdvisorLlm.js    Optional AI write-up of a team check-up (Anthropic SDK; off without ANTHROPIC_API_KEY)
```

### Startup Sequence (`server.js`)

1. Connect to MongoDB Atlas
2. Seed 2025 rookie class (`rookieSeed.json`) if DB is empty
3. Seed 2026 rookie class (`rookieSeed2026.json`) if no 2026 players present
4. **Auto-import all skill-position veterans** from Sleeper `/players/nfl` if DB has fewer than 500 players (`importSleeperPlayers()`)
5. **Back-fill `sleeperId`** for any players missing one (`syncSleeperIds()`) — no-op when all IDs set
6. Load stored trade value charts into memory, then check for a newer edition in the background (non-fatal; the server sleeps on Render so the nightly job can be missed)
7. Start node-cron scheduler

### Scheduled Jobs (`jobs/scheduler.js`)

| Schedule | Job |
|---|---|
| Daily 3:00 AM | `refreshDailyRankings()` — FantasyPros rankings, Underdog ADP (KeepTradeCut is not pulled) |
| Daily 3:30 AM | `refreshTradeValues()` — newest monthly FantasyPros trade value chart + weekly DynastyProcess values (each re-checked at most every 20 hours), then each player's `marketValue` |
| Monday 4:00 AM | `refreshDepthCharts()` — OurLads |
| Sunday 2:00 AM | `importSleeperPlayers()` + `syncSleeperIds()` — keeps team/age/injury current, fills new ID gaps |

### Admin Endpoints (`/api/admin/*`, all require auth)

| Method | Path | Purpose |
|---|---|---|
| POST | `/refresh/rankings` | Trigger daily rankings scrape now |
| POST | `/refresh/trade-values` | Check FantasyPros and DynastyProcess for a newer trade value chart now (forced) |
| POST | `/refresh/depth-charts` | Trigger depth chart scrape now |
| POST | `/load-player-data` | Trigger one-time deep load: PFR + ESPN + RotoWire |
| POST | `/seed-rookies/:year` | Seed a draft class from `rookieSeed{year}.json` (skips if already present) |
| POST | `/seed-devy-master-board` | Re-apply the 2026-27 devy master board (`backend/data/devyMasterBoard.json`) to Player docs; also runs at startup and after each devy rankings refresh |
| POST | `/import-sleeper-players` | Upsert all skill-position players from Sleeper (safe to re-run) |
| POST | `/sync-sleeper-ids` | Back-fill `sleeperId` on unmatched players |
| POST | `/learn` | Scan user leagues + leaguemate leagues for completed drafts |
| GET | `/data-status` | Last-updated timestamps per data source |
| GET | `/manager-profiles` | Scouting summaries for all leaguemates |
| GET | `/manager-profiles?leagueId=:id` | League-scoped scouting: returns managers in that league + outlook/needs context |
| GET | `/manager-search?q=text` | Global manager search (username/sleeperId) |

### Player Data Flow

```
Sleeper /players/nfl (weekly sync)
        │
        ▼
sleeperSync.importSleeperPlayers()
  → upserts QB/RB/WR/TE with team/age/injuryStatus
  → never overwrites marketValue/fantasyProsValue/dasScore
        │
        ▼
MongoDB Player collection  ◄── scrapers attach FP/ADP/depth chart values by name match; refreshTradeValues() sets marketValue by Sleeper ID
        │
        ▼
leagues.js GET /  → builds playerMap (DB primary, Sleeper in-memory fallback)
        │
        ▼
winWindowService.computeRosterMaturity()  → Roster Maturity Score + win window label
winWindowService.computeLeagueOutlooks()  → league-relative contention/retool/rebuild labels
winWindowService.analyzePositionalNeeds() → positional need gaps
```

---



### Stack
- **Frontend:** React (MERN), deployed to **Vercel** (free tier)
- **Backend:** Node.js + Express, deployed to **Render** (free tier)
- **Database:** MongoDB, hosted on **MongoDB Atlas** (free tier)
- **App type:** Progressive Web App (PWA) -- installable to phone home screen, mobile-first design

### Authentication
- Users log in with their **Sleeper username** (no password -- uses the public Sleeper API)
- Exception: a user who turns on **Connect Sleeper chat** must also enter their Sleeper password at app login (`passwordRequired` on `User`). The password is checked against Sleeper on each login and refreshes the saved chat login; it is never stored or logged. If Sleeper can't check it (down, captcha), the login still goes through but the saved chat login is dropped (`sleeperChat.status: 'expired'`) until the user reconnects. 5 wrong passwords in 15 minutes per account returns 429
- Multi-user supported -- each user's data is scoped to their username
- No separate app account or email/password required

### Hosting & Deployment
- Full cloud deployment required (must be accessible from phone in real time)
- Accounts needed: MongoDB Atlas, Vercel, Render (all free tier -- setup guide will be provided)

---

## Data Sources

| Source | Data | Refresh Frequency |
|---|---|---|
| [Sleeper Public API](https://docs.sleeper.com/) | Leagues, rosters, draft picks, live draft state, weekly player stats | Real-time during draft; daily otherwise |
| [FantasyPros](https://www.fantasypros.com/) | Dynasty rankings, trade value chart | Daily |
| [FantasyPros Dynasty Trade Value Chart](https://www.fantasypros.com/content/nfl/dynasty-nfl/nfl-trade-value-chart/) | Monthly trade values (1QB, SF for QBs, TEP for TEs) and rookie pick values | Checked daily; new chart monthly |
| [DynastyProcess open data](https://github.com/dynastyprocess/data) (`files/values.csv`, `files/db_playerids.csv`, GPL-3.0) | 1QB / 2QB trade values for players and picks; real Sleeper IDs to tell duplicate player records apart | Checked daily; published weekly |
| [KeepTradeCut](https://keeptradecut.com/trade-calculator) | Not pulled (its terms forbid automated collection); the Trade Hub links to the trade calculator for checking a deal by hand | Never |
| [Underdog ADP](https://underdogfantasy.com/) | Average draft position | Daily |
| [OurLads](https://www.ourlads.com/nfldepthcharts/) | NFL depth charts (scrape) | Weekly |
| [Pro Football Reference](https://www.pro-football-reference.com/) | Combine metrics (40 time, vertical, broad jump), NFL injury history; college receiving/rushing stats via sports-reference.com/cfb (scrape) | On player data load |
| [ESPN](https://www.espn.com/nfl/draft/rounds) | 2026 NFL Draft results (scrape) | On load / as needed |
| [RotoWire](https://www.rotowire.com/cfootball/news.php?view=injuries) | College injury history (scrape) | On player data load |
| [Sleeper Player Endpoint](https://docs.sleeper.com/) | Current NFL injury status for rostered veterans | Daily |

**Injury history strategy:** Pro Football Reference is used for historical injury patterns (chronic vs. one-time); Sleeper's player endpoint provides current injury status. Both are used together for the most comprehensive picture.

**Scraping fallback:** If a site blocks scraping, the last successfully retrieved data is stored in MongoDB and used as the fallback. A manual CSV/JSON import option is available as a last resort.

**Stale data indicator:** All data panels display a "last updated: X hours ago" timestamp. Prominently visible during live drafts.

---

## Draft Assistant Score

A proprietary numeric score displayed on every player card. Calculated from position-specific weighted inputs. Weights are fixed -- not user-adjustable.

### Score Inputs

**All positions receive weight for:**
- NFL draft capital (round + pick number)
- Injury history -- college sourced from RotoWire, NFL historical from Pro Football Reference, current status from Sleeper
- Combine / athletic testing: 40 time, vertical jump, RAS/SPARQ (sourced from Pro Football Reference)
- Age / dynasty runway (penalizes older players; RBs penalized most aggressively approaching age 27)

**WR-specific weights:**
- YPRR (primary metric for veterans); for rookies: `collegeYprr` → `collegeYardsPerRec` (PFR-scraped) → draft capital fallback
- Target competition on landing NFL team
- Depth chart opportunity

**RB-specific weights:**
- Target share / pass-catching role (veterans); for rookies: `collegeRushYpc` + `collegeReceptions` (20+ single season = strong pass-game signal)
- Age (most heavily penalized position for age)

**QB-specific weights:**
- Draft capital (primary metric)
- College competition level (Power 5 / CFP schedule strength)
- Depth chart clarity (starting role probability)

**TE-specific weights:**
- Pass-catcher vs. blocker classification
- Draft capital
- Depth chart opportunity

### Score Display
- Shown alongside FantasyPros rank and market value (FantasyPros trade chart, else DynastyProcess) on each player card
- When the FantasyPros rank and the trade-chart market rank (`marketRank`) differ by 5+ spots, the player is flagged as a **"Value Gap Opportunity"** with an indicator showing which ranks the player higher ("FantasyPros" or "Trade charts")

---

## Initial Rankings Seed

The starting dynasty board is seeded from a Claude-generated Top 48 dynasty rookie list (age/opportunity-adjusted, SuperFlex format, depth-chart-corrected) and cross-referenced against FantasyPros and KTC. The final blended board also applies the app's own Draft Assistant Score criteria, producing a ranking that is intentionally distinct from generic public boards.

**2026 class seed file:** `backend/data/rookieSeed2026.json` — 48 players, ranked by dynasty value (Carnell Tate WR/TEN #1, Jeremiyah Love RB/ARI #2, Fernando Mendoza QB/LV #3). Fields include `nflDraftYear`, `nflDraftRound`, `nflDraftPick`, `age`, `college`, and `fantasyProsRank`. Seeded on startup if no 2026 players exist in the DB; can also be triggered via `POST /api/admin/seed-rookies/2026`.

---

## League & Roster Integration

### League Loading
- On login, the app fetches all dynasty leagues for the user's Sleeper username
- Also fetches completed 2026 rookie drafts from leagues where the user's **leaguemates** participated (even leagues the user is not in), for broader draft tendency data

### Roster Evaluation
- The user's current dynasty roster is pulled from Sleeper for each league
- The app evaluates whether an available draft prospect is an upgrade over existing rostered players at the same position
- Recommendations factor in current positional needs per league

### Win Window Detection
- Automatically inferred from roster construction -- no manual mode setting required
- Signals combined into a **Roster Maturity Score:**
  - Average age of rostered skill players
  - Current FantasyPros / market trade value of the full roster
  - Ratio of developmental vs. established starters
  - Whether the team holds future first-round picks (rebuild indicator)
- A one-line reason is shown to the user (e.g., "Rebuilding -- young roster with limited established starters")

---

## Draft Mode (Live Draft Experience)

### Draft Selection
- On load, active drafts are sorted by **time until the user's next pick** (soonest first)
- If the user is on the clock in multiple drafts simultaneously, those are sorted **alphabetically**

### Live Board
- Polls Sleeper's draft API in real-time, updating as picks are made by all managers
- Displays the user's upcoming pick slot prominently
- Shows the full available player board with Draft Assistant Score, FantasyPros rank, market value, and value gap flags

### Recommendation Modes (toggle during draft)
- **Team Need (default on load):** Best available player that fills a positional gap given roster construction and win window
- **Best Player Available (BPA):** Highest-scored player remaining regardless of positional need

### Auto-Generated Draft Queue
- The app automatically generates and maintains a prioritized list of target players
- The user can **manually reorder** players in the queue via drag-and-drop
- The queue updates in real-time as players are drafted off the board

### Availability Predictions
- For each player remaining, the app predicts the probability they will still be available at the user's next pick
- Predictions update pick-by-pick based on who has been selected and each manager's tendency profile

### Faller Alerts
- In-app toast/banner alert fires when a target player falls **3 or more picks** past their projected draft position
- In-app only -- no push notifications

### Opponent Targeting Predictions
- Tracks all 12 teams' rosters (from Sleeper) to predict what each manager is likely to draft next
- Kept lightweight -- position need inference based on roster gaps, weighted by manager tendency profile

---

## Trade Suggestions

### During Draft (Move Up / Move Down)
- When a target player risks being taken before the user's pick: suggests a **trade-up**
- When a target player is projected to still be available later: suggests a **trade-down**
- Each suggestion names a **specific manager** to target, based on their roster needs and tendency profile
- Suggests up to **3 concrete package options** per suggestion, each with max 2 assets per side:
  - **Positional-fit player**: player from user's roster that fills the other manager's biggest positional need (highest acceptance chance)
  - **Best-value player**: player closest in FP value to the required sweetener (within 60–150% of the gap)
  - **Future pick**: capital-only offer (e.g. "1.03 + 2027 1st (Late)") — no roster disruption
- Straight swap offered when the gap is ≤ 5 FP (~1 pick spot) for trade-ups, ≤ 6 FP for trade-downs
- Each package shows a **fairness label** (`Fair value` / `~X% over fair` / `~X% over fair — aggressive`) and the exact overpay percentage
- **Trade-up premium**: 10% overpay applied (moving up costs slightly more than fair value to incentivize the deal)
- **Trade-down return**: requests 88% of the surplus pick value back
- All asset values displayed on the FP scale and the 0–10,000 market scale (e.g. "1.03 — 58 FP / 8,097 market")

### Trade Value Reference
- **Primary: latest monthly [FantasyPros Dynasty Trade Value Chart](https://www.fantasypros.com/content/nfl/dynasty-nfl/nfl-trade-value-chart/)** (FP scale, 0–100). `tradeValueService.js` reads the chart index page (newest first) and takes the newest `dynasty-trade-value-chart-<month>-<year>-update` article; if the index can't be read it guesses this month's and last month's addresses (the folder month on FantasyPros isn't consistent). Player tables are the article's Datawrapper embeds (QB, RB, WR, TE; columns Name, Age, Team, Trade Value, SF Value for QBs, TEP Value for TEs); rookie pick tables (Pick / 1QB / SF) are read from the article HTML, first table = next rookie draft, second = the following year. Requests to fantasypros.com are spaced 5 seconds apart (robots.txt crawl-delay).
- **Secondary: DynastyProcess** `values.csv` (value_1qb / value_2qb), used for comparison and as the value for players not on the FantasyPros chart (converted to the FP scale as a percent of each site's top player).
- **KTC:** nothing is fetched from or stored for KeepTradeCut; earlier stored KTC data is removed at startup by `clearLegacyKtcData()`. The Trade Hub links to the [KTC trade calculator](https://keeptradecut.com/trade-calculator) and the [DynastyProcess calculator](https://calc.dynastyprocess.com/) so a deal can be checked there by hand. Note: KTC's terms of use prohibit automated collection of its data.
- **League settings decide which value is used** (`leagueValueSettings()`): Superflex (SUPER_FLEX slot, 2+ QB slots or `isSuperFlex`) → FP SF value for QBs, FP SF pick column and DP value_2qb; TE premium (`bonus_rec_te` > 0) → FP TEP value for TEs; team count scales pick slots onto the chart's 12-team board (e.g. 10-team 1.10 ≈ 12-team 1.12). The published charts are not otherwise adjusted for team count.
- **Name matching:** chart rows are matched to app players by normalized name + position (accents, punctuation and Jr/Sr/II/III suffixes ignored; NFL players preferred over devy namesakes; team breaks ties). App records that share one Sleeper ID (e.g. a seeded rookie or old devy record that later got the same ID as the Sleeper import) count as one player. When records still carry different Sleeper IDs, DynastyProcess's player ID list (`db_playerids.csv`, fetched once per refresh, only when matching runs) keeps the record whose ID is a real Sleeper ID for that name and position; this resolves the 2025 rookies whose `rookieSeed.json` records carry wrong Sleeper IDs. If that list can't be fetched, the tie-break is skipped. Rows that don't match exactly one Sleeper ID are stored as unmatched or ambiguous and never guessed; the UI shows the count, and `/api/tradehub/value-sources` plus the startup log list a sample of ambiguous names. Each snapshot stores `matchVersion`; when the matching rules change (`MATCH_VERSION` in `tradeValueService.js`), the next check re-matches even if the edition hasn't changed.
- **Storage:** the parsed chart lives only in MongoDB (`TradeValueSnapshot`, one document per source) and in memory. Chart data is not committed to the repo (FantasyPros terms allow a personal-use copy only).
- **Fallback:** if a fetch fails the last good snapshot stays in use (with the error shown); if no snapshot exists the built-in April 2026 curve is used (1.01 = 68, 1.03 = 58) and player values fall back to the stored FantasyPros value, then the stored `marketValue` converted to the FP scale (9,500 ≈ 68 FP).
- **Site differences:** each player asset carries `siteValues` (FantasyPros / DynastyProcess raw values) and a `comparison` (percent of each site's top player). A spread of 15+ points is flagged and shown to the user ("FantasyPros values this player N pts higher than DynastyProcess…") on Trade Hub cards and draft trade packages.
- **UI:** the Trade Hub banner and the draft trade panel show which chart is in use (e.g. "Values: FantasyPros December 2026 chart"), the league's settings label, and warnings when the chart may be out of date, the last check failed, or players couldn't be matched. `GET /api/tradehub/value-sources?leagueId=` returns the same metadata.

---

## Trade Hub (Off-Season Mode)

### Mode Switch
- App automatically switches from Draft Mode to Trade Hub Mode when the **NFL pre-season begins in August**

### Trade Hub Features
- Dedicated Trade Hub screen for browsing suggested trades across all leagues
- Each suggestion names a specific target manager and displays their **full Sleeper roster** alongside the proposed offer
- The app verifies the deal is fair for both sides before surfacing it

### Team Check-up (weak spots and trade ideas)
- **Where:** Trade Hub, after picking a league (`TeamCheckup` in `pages/TradeHub.jsx`; wording in `utils/teamReportDisplay.js`). Toggle **This season** (`mode=now`) or **Dynasty** (`mode=dynasty`).
- **Endpoint:** `GET /api/tradehub/team-report?leagueId=&mode=now|dynasty&ai=1`. Without `leagueId` it reports every league the user is in, 4 at a time. Returns `{ reports, aiAvailable, valueSources }`; each report has `lineup`, `weakSpots`, `strengths`, `ideas`, `scoreLabel`, `unit`, `rosterSource`, `ignoredSlots`, `note` and, with `ai=1`, `ai`.
- **Method** (`utils/teamWeakSpots.js`, pure; `services/teamReportService.js` loads data):
  - Rosters come live from Sleeper (`/league/{id}/rosters`), falling back to the copy saved at the last sync. Taxi and injured-reserve players can't start, so "This season" leaves them out; "Dynasty" counts them.
  - Every team's best legal lineup is built for the league's starting slots (QB, RB, WR, TE, FLEX, WRRB_FLEX, REC_FLEX, SUPER_FLEX). Fixed slots fill first, then flex slots narrowest first. K, DEF and IDP slots are listed as not checked.
  - **This season** scores players by Sleeper projections (`/projections/nfl/regular/{season}/{week}`, cached 3h; `sleeperService.getWeekProjections`, `getNflState`) for the current week and the next two (never past week 18), averaged, a missing week counting 0, under the league's own `scoringSettings` (stat × setting; TE premium via `bonus_rec_te`). Outside the regular season or when projections can't be read it falls back to Dynasty and says so.
  - **Dynasty** scores players by trade value for the league's settings (the same values as the rest of the Trade Hub).
  - A starting slot is a **weak spot** when it ranks in the bottom half of the league for that slot and is at least 10% below the league median (up to 3, most severe first). **Strengths** are slots in the top quarter.
  - **Trade ideas:** for each weak spot, the 3 players per other team who would raise the user's lineup most at that slot's positions (at least +1.5 pts/wk, or +3 value in Dynasty). For each, packages from the user's roster worth 70–130% of the target's value (single players, then pairs), never including the starter at that weak spot; when nothing fits, the best one or two pieces topped up with a future pick of about the missing value (`pickSweetenerAsset`; the pick is a value stand-in, not checked against picks the user owns). A package is kept only if the user's lineup still gains at least the minimum after what they give. Ideas are ranked by the user's gain against the league median, the other manager's lineup change, whether the package fills one of their weak spots, their win window (rebuilding/re-tooling teams favor young players and picks) and the value gap. One idea per target player, at most 2 per manager, no player of yours offered in more than 2 ideas, 6 in all.
  - Each idea shows what the user gets and gives with site values and site disagreements (15+ point spreads, as elsewhere), both lineup changes, a value balance badge, a note when the other team must drop a player, and plain-language reasons (including when a young player is traded for points now).
- **AI write-up (optional):** `services/tradeAdvisorLlm.js` + `utils/tradeAdvisorPrompt.js`. Off unless the server env var `ANTHROPIC_API_KEY` is set; the rule-based report works without it. "Write it up with AI" calls the endpoint with `ai=1` (one league only). The model (`TRADE_ADVISOR_MODEL`, default `claude-opus-5-5`, low effort, server-side refusal fallback) gets only the report (league name, settings, the user's starters at weak and strong spots, the ideas with player names, values and the other managers' usernames) and returns JSON (`teamSummary`, and a `writeup` and `pitch` per idea) through a JSON schema. Only idea ids that exist in the report are kept, so the model can't add trades. Results are cached in memory for 6 hours; each user gets 12 write-ups an hour. Statuses: `ok`, `not_configured`, `no_ideas`, `rate_limited`, `refused`, `error`.

### Buy/Sell Alerts
- Monitors player value using:
  - FantasyPros value vs. 30/60/90-day trend (stored daily FantasyPros snapshots)
  - In-season NFL performance (weekly stats via Sleeper API)
  - Depth chart changes (injury, promotion/demotion via OurLads)
- Fires an **in-app alert** when a notable buy or sell window is detected (e.g., "Sell high: Player X's value up 15% in 30 days")
- Alerts are in-app only -- no push notifications or email digests
- Alerts are scoped to leagues where the player is relevant to the user's specific roster situation

---

## Manager Tendency & Learning System

### Scouting Reports
- Each leaguemate has a visible **Scouting Report card** showing:
  - Position preferences (e.g., "tends to overdraft QBs early")
  - College program preferences (e.g., "favors SEC players")
  - NFL team preferences (e.g., "consistently targets Chiefs players")
  - Historical draft patterns by round

### Learning Engine
- Learns from all completed 2026 rookie drafts accessible via Sleeper (user's leagues + leaguemates' other leagues)
- Applies **partial weighting from the very first completed draft** -- no minimum data threshold required
- Learning data is **shared/crowdsourced across all app users** for better ADP accuracy
- Updates:
  - **ADP adjustments** -- players being drafted earlier/later than their board ranking
  - **Manager tendency profiles** -- consistent positional, college, and NFL team preferences
  - **Availability predictions** -- probability a player is still on the board at a given pick
  - **Roster construction patterns** -- which player types a manager targets based on their current roster state
  - **Devy discrepancy feedback loop** -- user-submitted "already drafted" misses are persisted with reason codes, counted in manager learning history, and surfaced in scouting notes for iterative rules tuning

### Devy Master Board, League Sheets and Targets (2026-27 devy drafts)
- **Master board** (`backend/data/devyMasterBoard.json`): 405 prospects merged from the owner's Top 200 list (2028 + 2029 NFL classes) and Class of 2027 recruit list (2030 NFL class). `value = 100 x 0.985^(classRank-1) x classFactor` (2028 1.00, 2029 0.93, 2030 0.80; 2030 TE x0.75, RB x0.95). Tiers by overall rank: 1-12 / 13-36 / 37-72 / 73-144 / 145+. `injury` / `transfer` flags parsed from notes
- **Seeding** (`services/devyMasterBoard.js`): `seedDevyMasterBoard()` clears `masterBoard*` fields, then matches by canonical name + position (skips veterans), sets `masterBoardRank/Value/Tier/ClassRank/Flags/Notes/Source`, and creates missing prospects with `dataSource: 'devy-master-board'`
- **League sheets** (`backend/data/devyLeagueRosters.json`): devy players already drafted per league, from the commissioner spreadsheets (names + positions + a `mine` flag only; no manager handles). Matched to the Sleeper league by name via `findLeagueSheet()`. Every sheet player (and its resolved board name) is excluded from Available, as a backstop when a Sleeper note is missing or misspelled. Players whose draft year has passed are ignored
- **Owned-player guard** (`buildOwnedDevyIndex` / `isOwnedDevyPlayer`): after all other filters, the available pool (and so `targets`) drops any prospect matching a name known to be owned in the league from any source: commissioner sheet rows, Sleeper roster note candidates, rostered devy rows, draft picks, discrepancy reports and ownership snapshots. Matches on canonical name, a same-position near match (>= 0.88), or a same-position surname-only note ("Hawkins RB"). `counts.ownedFilteredOut` reports how many were dropped by this guard
- **League sheets refreshed 2026-12-11** from the commissioners' current Google Sheets: The Last Devy (1.13) (2026-10-18, 166 players; replaces an older July copy that was missing picks such as Caleb Hawkins, Nate Sheppard and Vernell Brown III), Xtreme. Devy (1.13) (2026-08-25), Mötley Crüe (1.13) (2026-08-12), STRANGER THINGS DEVY (2026-11-22)
- **Note parser**: a note with a position after the name ("Caleb Hawkins RB Oklahoma State", "Hawkins RB OkSt") now yields just the name; previously a position in the second word kept the whole note as the name, so it never matched a prospect
- **Name resolution** (`utils/devyTargeting.js`): canonical names (suffixes, punctuation, parenthetical nicknames), exact match first, then fuzzy match >= 0.88 (edit distance with transpositions) within the same position only
- **`GET /api/leagues/:leagueId/devy-pool` additions**: `targets` (top 10 available, `targetScore = baseValue x (1 + 0.12 x positional need)`, with `targetReasons`), `myDevyNeeds` (`held`, `needs`, `targets`; default superflex targets QB 3 / RB 3 / WR 4 / TE 1), `draftStatus`, `refreshHintMs` (10000 while the league draft is `drafting`, else 45000), `leagueSheet` summary. Available sort puts master-board players first
- **Frontend** (`DevyPool.jsx`): "Best targets for your roster" panel (top 5) with held/open counts, `Board #N (Tn)` and flag labels on rows, polling interval follows `refreshHintMs`, live-draft indicator and last-updated time

- **Which leagues get the Devy Pool** (`utils/devyLeagueDetection.js`): a league is devy when its name or roster slots mention devy / campus / c2c, when it has a commissioner sheet in `devyLeagueRosters.json` (so "Mötley Crüe 1.13" counts without "devy" in its name), or when it was already saved as devy. A saved `devyEnabled: false` is kept only if the user turned the Devy toggle off themselves (`League.devyEnabledByUser`, set by `POST /:leagueId/preferences`); the schema default no longer hides the pool

### Live-Draft Taken Marks and League Chat Picks
Devy picks are often announced in league chat before the commissioner sheet is updated (rookie picks appear in the Sleeper draft itself).
- **Taken button**: every available devy row and every "Best targets" row has a one-tap **Taken** button. No prompt and no email; the player leaves the list at once. `POST /api/leagues/:leagueId/devy-taken` (`playerName`, `position`, `playerSleeperId`, `source` `tap`|`chat`) stores a `DevyTakenMark`; only members of the league can mark
- **Undo**: "Marked taken in this league" lists active marks with **Undo** (`DELETE /api/leagues/:leagueId/devy-taken/:markId` sets `undoneAt`)
- **Pool exclusion**: active marks (`undoneAt: null`) feed the owned-player guard (name + position) and the drafted-ID set, so marked players drop out of `available` and `targets` for every member of that league. `devy-pool` returns `takenMarks` (newest 50) and `counts.takenMarks`
- **Paste chat**: the "Picks from league chat" box sends pasted chat text plus the current available list to `POST /api/leagues/:leagueId/devy-chat-match`, which runs `matchChatPicks()` (`utils/devyChatMatcher.js`) and returns, per line, the available players it names: `exact` (full name, ignoring suffixes, nicknames, case and punctuation), `close` (near spelling >= 0.88 of the full name, same surname initial) or `surname` (surname plus the same position in the line, e.g. "Hawkins RB OkSt"); weaker matches sharing a surname are flagged `ambiguous`, and a full-name hit drops weaker hits on that surname. Lines with no available player are listed separately. Nothing is hidden until the user taps **Taken** on a match (or "Mark all full-name matches taken")
- **Connect Sleeper chat** (optional, `components/DevyPool/SleeperChatLive.jsx`): the user enters their Sleeper password once. `POST /api/auth/sleeper-connect` signs in through Sleeper's private GraphQL API (`services/sleeperPrivateApi.js`, `login` query, undocumented and unsupported by Sleeper) and checks the returned `user_id` is the logged-in user. Only the returned session token is kept, AES-256-GCM encrypted with `SLEEPER_TOKEN_KEY` (`utils/sleeperChatAuth.js`) in `User.sleeperChat.tokenEnc` (`select: false`), with `expiresAt` from the token's JWT `exp` when present. The token is never logged and never sent to the browser; the browser only sees `{ connected, status, expiresAt }` on `/login`, `/me` and the connect routes. `POST /api/auth/sleeper-disconnect` deletes it and turns `passwordRequired` off
- **Automatic chat picks**: `POST /api/leagues/:leagueId/devy-chat-picks` (`players` = current available list) is member-only and uses the caller's own saved token. It reads the newest messages of the league chat (`parent_id` = league id) and the draft chat (`League.draftId`) with the `messages` query, read-only, keeps the last 12 hours, drops bot and attachment-only posts, decodes HTML entities (`normalizeChatMessages`) and runs `detectChatPicks()` (same matching as the paste box). Returns `{ connected, status, checkedAt, messagesRead, partial, picks: [{ messageId, authorId, authorName, createdMs, line, matches }] }`, newest first. Chat text is not stored. An unauthorized reply, an expired token or an unreadable token sets `status: 'expired'` and the panel asks the user to reconnect
- The panel polls at the pool refresh rate while `draftStatus` is `drafting` and has **Check chat now** and **Disconnect**. Picks still need a **Taken** tap (source `chat`); nothing is hidden automatically, because chat can name players who were discussed rather than drafted
- Requires the server env var `SLEEPER_TOKEN_KEY` (64 hex characters = 32 random bytes, e.g. `openssl rand -hex 32`). Without it `/sleeper-connect` returns 503 and the paste box remains the chat path. Changing the key makes saved chat logins unreadable (they show as expired)

### Devy Discrepancy Reporting
- Endpoint: `POST /api/leagues/:leagueId/devy-discrepancy`
- Captures: player identity, league context, source tab, user note, and inferred/specified miss reason
- Persistence: stored in `DevyDiscrepancyReport` with `learningApplied` + `emailSent` status fields
- Notification: sends maintainer email when SMTP env vars are configured (`DISCREPANCY_REPORT_TO_EMAIL`, `SMTP_*`); email send has a 12s timeout to accommodate slower outbound connections on free-tier hosting
- Learning integration: report ingestion updates `ManagerProfile.devyMissReasonCounts`, increments discrepancy totals, and appends a learning/scouting note

---

## UX & Design

- **Mobile-first PWA** -- optimized for phone use during live drafts; desktop is a secondary, wider layout
- **Installable** to phone home screen via PWA manifest and service worker
- **Offline resilience** -- caches last known board state; displays "offline -- using cached data" warning if connectivity is lost mid-draft
- **Stale data indicator** -- all data panels show "last updated: X time ago"; prominently displayed during live drafts
- **In-app alerts** -- toast/banner notifications for faller alerts and buy/sell signals (no push notifications). Devy discrepancy reports are a separate explicit user action and may trigger maintainer email when configured