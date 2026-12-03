# Echo Maze v2.1 Audit and Remediation Plan

**Status:** Proposed — awaits user review and approval before execution.

## 1. Fixes Committed With This Plan

These 12 localized fixes pass all 8 steps of `npm run check`:

1. **Pool leak on failed `ROLLBACK`**: Wrap `ROLLBACK` in `try/catch` and pass `destroyClient` to `client.release(destroyClient)` in `server/run-access-store.js`, `server/guest-demo-store.js`, and `server/question-bank-store.js`.
2. **Offline routes return 503 when Clerk is unconfigured**: Build `unavailableOfflineReceiptHandler` and `unavailableOfflineSubmissionHandler` with `getUserId: () => null` in `server/player-api.js`.
3. **Malformed classroom header returns 503 on offline submit**: Catch `ClassroomContextError` as HTTP 400 in `server/offline-submission-route.js`.
4. **Deleted user receives 409 instead of 410 on `expectedRevision > 0`**: Query `deleted_user_tombstones` when `record === null` on non-zero revisions in `server/access-settings-store.js`.
5. **DB lookup runs before rate limit on Daily submit**: Move `enforceRateLimit("score.submit")` before `getProfile(userId)` in `server/daily-route.js`.
6. **Stale admin tab cache and broken Back navigation**: Clear tab cache after successful role, question, or refund mutations and fall back to `permitted[0]?.id` on `popstate` in `src/admin/admin-view.js`.
7. **Service worker IDB rejection lock, non-GET intercept, and loose eviction**: Reset `databasePromise = null` on failure, skip non-GET and cross-origin requests, and match cache names with `name.startsWith(...)` in `public/sw.js`.
8. **Explorer palette fails on default `daylight` playground**: Point `--color-board-explorer` to `var(--board-explorer)` in `src/looks/popup/tokens.css`.
9. **Play wordmark link and mobile replay sheet**: Point the play wordmark to `/` in `index.html` and include `.run-replay-dialog` in the mobile sheet reset in `src/looks/popup/surface.css`.
10. **Uncaught `RangeError` in recovery identity check**: Validate integer `labyrinthNumber` bounds before `normalizeRunRuleset` in `src/game/active-run-recovery.js`.
11. **`O(N²)` `.includes()` inside fog repaint loop**: Replace linear scans with `Set.has()` in `src/game/canvas-renderer.js`.
12. **Typecheck and doc gate coverage**: Add `shared/**/*.js` and `tests/**/*.mjs` to `tsconfig.json` and align all 8 `check` steps in `AGENTS.md`.

---

## 2. Remaining Findings for Review

### A. Backend, API, Auth, Billing, and DB

- **Unauthenticated DoS on `/api/question`**: `instanceThrottle` in `server/question-route.js:190-274` enforces a global 30 req/60s cap per container before per-caller `enforceRateLimit`. One caller locks out every user on that instance for up to 60s.
- **OTel `NodeSDK` drops all traces**: `server/tracing.js:70-80` passes both `traceExporter` and `spanProcessors`, which skips `BatchSpanProcessor` inside `@opentelemetry/sdk-node`. `tests/audit-security.test.js:250` asserts the broken source string `spanProcessors: [new RedactingSpanProcessor()]`.
- **GDPR deletion leak in Class Expedition tables**: `db/migrations/0021_class_expeditions.sql:33,61-62` (`class_expedition_licenses.sponsor_user_id`, `class_expeditions.created_by`) lacks `ON DELETE CASCADE`, and `server/user-deletion-store.js:38-89` omits them and omits `DELETION_ASSERTIONS` for `class_expedition_seats`, `classroom_run_grants`, and `class_expedition_licenses`. `server/data-export.js:126-127` exports `class_expedition_licenses` as personal data.
- **Stripe quota amplification on `/api/lifetime-confirm`**: `server/lifetime-route.js:137-166` has no `enforceRateLimit`, and `server/lifetime-service.js:156-185` invokes Stripe API calls even when `purchase.status === "paid"`.
- **Unrate-limited auth write routes**: `server/access-settings-route.js:79-116`, `server/learning-journal-route.js:75-130`, `server/echo-fossil-route.js:61-96`, and `server/quest-progress-route.js:61-113` lack `enforceRateLimit`.
- **Missing `410` handling and public auth bypass**: `server/classroom-route.js:795-822` omits `answerDeletedUser`; `server/player-api.js:1096-1117` sends `/api/daily/constellation` through Clerk `authenticate`.
- **CSP and rewrite wrapper drift**: `vercel.json:102` hardcodes Clerk domains instead of custom domains, and both `vercel.json` and `server/security-headers.js:33-82` omit Sentry ingest hosts. `api/access.js:10-22` falls through on unknown `_accessRoute`; `api/leaderboard.js:20-39` permits conflicting route params and drops query strings on `_dailyRoute`. `server/echo-fossil-route.js:44-48` returns 400 instead of 403 and skips `classroomIdFromRequest`; `server/daily-route.js:438` returns 413 instead of 400. `db/migrations/0038_generation_2_score_and_daily.sql:27` omits `RESET lock_timeout`.
- **Cron prune gap and missing DB indexes**: `server/player-api.js:846-853` omits `constellationStore.prune()` from daily cron. Missing indexes exist on `run_access_grants(created_at)` (4 full scans per `GET /api/admin/metrics` in `server/admin-store.js:128-137`), `rate_limit_counters((split_part(key, ':user:', 2)))`, `financial_facts(billing_mode, paid_at)`, `class_expedition_licenses(sponsor_user_id)`, and `class_expedition_seats(clerk_user_id)`.
- **Cold-start fan-in and sequential export reads**: 11 of 12 `api/*.js` entrypoints load `server/player-api.js` (1,273 lines, ~50 modules). `server/data-export.js:252-275` runs 4 per-classroom queries sequentially instead of `Promise.all`.

### B. Game Engine and Shared Logic

- **Gen2 Signal Bell reach mismatch**: `src/game/trail-compass.js:334-348` checks Manhattan distance `=== 1` instead of `inSight` (distance 0–2 with LOS per ADR 0072), and `GLOSSARY.md:818` says `"adjacent"`.
- **Gen2 Tide Door `aria-label` mismatch**: `src/game/shell/hud.js:171-174` states Pulse changes Tide phase on gen2 Runs.
- **Gen2 `tick` truncates `run.events` and skips `fallback` type check**: `src/game/engine-gen2/game-session.js:372-422` drops earlier multi-event entries on the next `tick`, and lines `1070-1076` omit a boolean check on `fallback` (currently golden-frozen per ADR 0078 and at `7.00 / 7.00 KB` gzip budget).
- **Replay bugs**: `src/game/run-replay.js:43-51` validates gen2 seeds with gen1 `normalizeSeed` before raw `createRun` (throws `Error` instead of `RunReplayError`), and lines `202-233` check unreachable `"move"` / `"none"` instead of `"moved"`.
- **Minor engine edge cases and drift**: `src/game/trail-compass.js:390` ignores multi-event `run.events`; `src/game/run-replay-contract.js:160-168` emits an orphan `hint` on invalid `challenge-outcome`; `shared/offline-receipt.js:155-159` and `shared/constellation.js:39-42` throw `RangeError` on invalid dates; `src/game/audio.js:225-255` never disconnects one-shot nodes; `isWindwaysRevision("windways-v3")` returns `false` in `src/game/run-ruleset.js:60-68`; `questionRevisionId` validation differs between `src/game/active-run-recovery.js:856-870` and `server/run-replay.js:34`; `actionAdvancedRun`, Quest II regex, and pre-ADR-0068 text duplicate or drift in `src/game/quest-content.js` and `shared/export-schema.json:118`.
- **Hot-path BFS and allocation churn**: `scCand()` in `src/game/engine-gen2/game-session.js:267-282` runs full BFS per wall (~200x); `validateRun` in `src/game/engine-gen2/validator.js:31-66` runs 18 redundant BFS traversals; `findPar` in `src/game/engine-gen2/helpers.js:272-353` retains ~6.5 MB buffers, allocates per neighbor, scans `scs`/`windways` linearly, and hardcodes start `cols + 1`; `resolvePulse` (`game-session.js:734`) scans `.includes()` quadratically; `planWardens` (`game-session.js:920-1063`) repeats identical `distancesFrom`; `hasOnlyKeys` sorts and double-stringifies per action; `run-action-log.js` / `run-action-log-v2.js` copy full action arrays on every move.
- **Unwired and dead exports**: `shared/unit-economics.js` has zero app callers. Unused exports exist in `shared/offline-receipt.js`, `src/game/engine-gen2/validator.js`, `src/game/daily-labyrinth.js`, `src/game/offline-continuity.js`, `src/game/offline-device.js`, `src/game/offline-local-scrub.js`, `src/game/quest-content.js`, and `src/game/run-replay-contract.js`, plus 8 test-only exports.

### C. Frontend, UI, and Canvas

- **Fangmoor eye glow a11y gap**: `readPalette().flat` in `src/game/canvas-renderer.js:1232-1318` omits `data-access-effects="reduced"`, `prefers-reduced-motion: reduce`, and `prefers-contrast: more`.
- **Listener and DOM leaks**: `onThemeChoiceChange` (`src/player/theme.js:153-182`), `src/admin/admin-view.js:289-319`, `createRunReplayView` (`src/game/run-replay-view.js:32-86`), and `createCampfireResumeView` (`src/game/active-run-recovery.js:399`) lack teardown paths.
- **Drift against `design.md`**: Header Theme Choice absent on `/` and `/class`; `.legend-mark--gate-open` and `.legend-mark--gate-locked` in `src/daylight.css:1171-1340` use wrong colors and Unicode glyphs (`↑`, `→`, `≈`, `)))`); coral glow in `src/game/daily-constellation.css:70-83`; numeral text on `--coral` wax seal in `src/looks/popup/atlas.css:199-309`; legacy favicon in `index.html:20`; italic quote in `src/daylight.css:1606`; 4px left stripes in `src/game/game-dialogs.css:1402,1493`; middle-dot strings (`·`); duplicated `requiredElement` (8x), `formatTime` (3x), and `el` (3x).
- **Canvas, CSS, and bundle inefficiency**: `canvas-renderer.js` forces 3 `getBoundingClientRect()` + `getComputedStyle()` reads and neatline redraws per move; `run-replay-view.js:88-89` calls `resize()` twice per render; `board-art.js:13-18` re-parses static `Path2D` strings per frame; `checkTokenDrift()` forces ~25 style recalcs on every window focus; `hud.js:198-207` recreates `<span>` per move; `active-run-recovery.js:238-254` stringifies up to 256 KB synchronously per move; `fonts.js:4` loads full Unicode `geist-mono` eagerly on `/`; `app.js:2` loads all 2,305 lines of `daylight.css` on every route; Vite emits duplicate `daily-shell` and `quest-atlas-view` chunks; `src/main.js` is 5,122 lines.
- **Unwired and dead frontend items**: `src/learning/offline-practice.js` has zero app callers; `nextTheme` in `src/player/theme.js:72` is unused; `--card-hue` in `src/game/region-theme.css:22-24` and 7 tokens in `tokens.css` / `daylight.css` are unread; `.landing-hero__trail` in `index.html:77` is permanently `display: none`; Chewy `font-weight: 720`/`800` overrides in `game-dialogs.css:1463,1500` have no effect.

### D. Harness, Build, Config, Scripts, and Hygiene

- **ESLint blind spots**: `eslint.config.mjs:19,46-58` ignores `public/**`, omits `shared/**/*.js` and `tests/**/*.mjs` rules, and disables `no-undef` across configs and tests.
- **Node version contradiction**: `package.json` (`22.x`), `.node-version` (`22.23.1`), `docs/SETUP.md` (excludes `24.15.0`), and `scripts/run-vitest-gate.mjs` (`22.23–26.x`, local `v26.13.1`).
- **Docs and script drift**: `docs/SETUP.md` omits migration `0038` and gate scripts; `.env.example` misplaces `VITE_ENABLE_E2E_PLAYER_DEPENDENCIES`; `tests/invariants/vitest.config.mjs` duplicates pool settings instead of merging `vite.config.mjs`; `scripts/run-database-lane.mjs` scrapes stdout instead of `--reporter=json`; `playwright.config.mjs:102-103` repeats `vite build` after `npm run build`.
- **Serial Vitest and monolithic E2E**: `vite.config.mjs:30-32` runs all 269 unit files on 1 thread (~143s); `tests/e2e/game.spec.js` is 7,626 lines.
- **Manifest and repository bloat**: `scripts/vitest-test-count.json` (86 KB) has duplicated merge history and stale `"34 skips"`; `scripts/vitest-test-identity.txt` is 409 KB; `.hallmark/`, `.impeccable/`, `design-system/`, and 17.13 MB of mockup/playtest PNGs under `docs/` sit tracked in git; `.gitignore` omits `.ruff_cache/`; local workspace caches total ~893 MB; `sweep-e2-generator.mjs`, `sweep-e3-telegraph.mjs`, and `delete-user-data.mjs` lack `package.json` entries.

---

## 3. Proposed Best Update: Echo Maze v2.1 Modernization

1. **Modular Serverless API Split**: Split `server/player-api.js` into route-scoped factories (`health`, `access`, `daily`, `profile`, `classroom`, `billing`, `admin`, `webhooks`) over one shared DB/auth runtime.
2. **Route-Scoped Frontend & Bundle Headroom**: Split `src/main.js` by route, deduplicate `daily-shell` and `quest-atlas-view` chunks, route-scope `daylight.css` and Latin-only `geist-mono`, cache `board-art.js` `Path2D` instances, and remove per-move layout thrashing.
3. **Two-Tier Test Harness**: Run pure-logic unit tests in parallel workers and DOM/storage tests in isolated workers, unify Vitest configs, reuse `dist/` in Playwright, and split `tests/e2e/game.spec.js`.
4. **DB Migration `0039` + Security Hardening**: Add the 5 missing indexes and Class Expedition GDPR cascade, fix OTel export, replace `/api/question` global throttle, protect `/api/lifetime-confirm`, and add daily constellation pruning.

---

## 4. Detailed Remediation Plan (5 Phases / 5 PRs)

Constraint labels: **`[real]`** external/runtime limit, **`[inherited]`** repository contract (`GLOSSARY.md`, `design.md`, ADR 0078, bundle budgets, test manifests), **`[missing check]`** test/lint gap.

### Phase 1 — Security, Privacy, Observability, and DB Migration `0039` (PR 1: 4 tickets)
- **Ticket 1.1 — Migration `0039_indexes_and_gdpr_cascade.sql` & `0038` cleanup** `[real: live table locks]` `[inherited: additive migrations]` `[missing check: DELETION_ASSERTIONS]`:
  - Files: `db/migrations/0039_indexes_and_gdpr_cascade.sql`, `db/migrations/0038_generation_2_score_and_daily.sql`, `server/user-deletion-store.js`.
  - Add 5 missing indexes; anonymize/delete `class_expedition_licenses.sponsor_user_id` and `class_expeditions.created_by`; add `DELETION_ASSERTIONS` for all 3 Class Expedition tables; add `RESET lock_timeout`.
- **Ticket 1.2 — Question DoS fix and rate-limit parity** `[real: abusive traffic]` `[missing check: per-caller vs global throttle test]`:
  - Files: `server/question-route.js`, `server/lifetime-route.js`, `server/lifetime-service.js`, `server/access-settings-route.js`, `server/learning-journal-route.js`, `server/echo-fossil-route.js`, `server/quest-progress-route.js`.
  - Scope `/api/question` in-memory throttle per caller/IP; rate-limit `/api/lifetime-confirm` and short-circuit paid purchases; rate-limit the 4 authenticated write routes.
- **Ticket 1.3 — OTel span export fix** `[missing check: audit-security.test.js source-string lock]`:
  - Files: `server/tracing.js`, `tests/audit-security.test.js`.
  - Export spans via `BatchSpanProcessor(new OTLPTraceExporter())` alongside `RedactingSpanProcessor`; replace source-string test with behavioral redaction + export verification.
- **Ticket 1.4 — Auth bypass, `410` parity, CSP, and cron prune** `[real: Clerk/Sentry CSP & table growth]`:
  - Files: `server/player-api.js`, `server/classroom-route.js`, `server/echo-fossil-route.js`, `server/admin-store.js`, `server/data-export.js`, `vercel.json`, `server/security-headers.js`, `api/access.js`, `api/leaderboard.js`.
  - Bypass Clerk auth for `/api/daily/constellation`; wire `answerDeletedUser` in `classroom-route.js`; collapse 4 `run_access_grants` scans into 1 query; parallelize `data-export.js`; add `constellationStore.prune()` to daily cron; align wrapper error codes and Sentry CSP.
  - **Checks**: `npm run check` and `npm run test:db`.

### Phase 2 — Engine Logic, Replay, and Hot-Path Optimization (PR 2: 3 tickets)
- **Ticket 2.1 — Gen2 rules and copy parity** `[inherited: GLOSSARY.md & ADR 0072/0075/0076]`:
  - Files: `src/game/trail-compass.js`, `src/game/shell/hud.js`, `src/game/run-replay.js`, `src/game/run-replay-contract.js`, `src/game/run-ruleset.js`, `src/game/quest-content.js`, `GLOSSARY.md`, `shared/export-schema.json`.
  - Fix gen2 Signal Bell `inSight` check, Tide Door `aria-label`, replay seed/event-type checks, compass multi-event text, orphan `hint`, `questionRevisionId` parity, and stale glossary/schema copy.
- **Ticket 2.2 — Gen2 `tick` event retention and `fallback` check** `[inherited: ADR 0078 & 7.00 KB budget]`:
  - Files: `src/game/engine-gen2/game-session.js`, `src/game/active-run-recovery.js`, `shared/offline-receipt.js`, `shared/constellation.js`.
  - Preserve `events` across `tick`; enforce boolean `fallback`; fail closed on invalid dates; remove `hasOnlyKeys` sort+stringify churn.
- **Ticket 2.3 — BFS and memory optimization** `[real: 23x23 gen latency]` `[inherited: check:gen2-golden & check:bundle]`:
  - Files: `src/game/engine-gen2/game-session.js`, `src/game/engine-gen2/validator.js`, `src/game/engine-gen2/helpers.js`, `src/game/run-action-log.js`, `src/game/run-action-log-v2.js`.
  - Bound `scCand` to depth 4; collapse `validateRun` into 1 pass; release `findPar` buffers, pre-index shortcuts/windways, pass `run.explorer`; deduplicate `planWardens` BFS.
  - **Checks**: `npm run check`, `npm run sweep`, and `node scripts/generate-golden-run-logs.mjs`.

### Phase 3 — Frontend Architecture, Rendering, and `design.md` Alignment (PR 3: 4 tickets)
- **Ticket 3.1 — Split `src/main.js`, route CSS, and duplicate chunks** `[inherited: check:bundle]`:
  - Files: `src/main.js`, `src/app.js`, `vite.config.mjs`, `src/looks/popup/fonts.js`, shared DOM/time helper module.
  - Extract route controllers; load `daylight.css` and Latin-only `geist-mono` per route; eliminate duplicate `daily-shell` and `quest-atlas-view` chunks; deduplicate `requiredElement`, `formatTime`, `el`.
- **Ticket 3.2 — Canvas/recovery performance and teardown** `[real: mobile frame budget]`:
  - Files: `src/game/canvas-renderer.js`, `src/looks/popup/board-art.js`, `src/game/run-replay-view.js`, `src/game/shell/hud.js`, `src/game/audio.js`, `src/player/theme.js`, `src/admin/admin-view.js`.
  - Memoize geometry and neatline redraws; cache static `Path2D`; throttle `checkTokenDrift()`; add `destroy()`/unsubscribe hooks and WebAudio `onended` cleanup.
- **Ticket 3.3 — Accessibility and `design.md` craft fixes** `[inherited: design.md]` `[missing check: canvas reduced-effects a11y test]`:
  - Files: `src/game/canvas-renderer.js`, `src/daylight.css`, `src/game/daily-constellation.css`, `src/looks/popup/atlas.css`, `src/game/game-dialogs.css`, `index.html`, `src/classroom/classroom-controller.js`.
  - Gate Fangmoor eye glow on `data-access-effects`, `prefers-reduced-motion`, and `prefers-contrast: more`; draw CSS/SVG legend marks matching canvas tokens; add header Theme Choice to `/` and `/class`; replace coral glow/seal text, legacy favicon, italic quote, left stripes, and middle dots.
- **Ticket 3.4 — Dead CSS, DOM, and module cleanup** `[inherited: test count manifest]`:
  - Remove unused CSS vars, hidden `.landing-hero__trail` SVG, no-op Chewy weights, and resolve unwired `src/learning/offline-practice.js`, `shared/unit-economics.js`, and dead exports.
  - **Checks**: `npm run check`, `npm run test:e2e`, and desktop/mobile visual verification.

### Phase 4 — Serverless `player-api.js` Decomposition (PR 4: 2 tickets)
- **Ticket 4.1 — Split `server/player-api.js` into route factories** `[real: Vercel cold starts]`:
  - Files: `server/player-api.js`, `api/*.js`, `server.js`.
  - Extract shared DB/auth/rate-limit bootstrap and per-domain route factories with identical Express mount parity.
- **Ticket 4.2 — Integration parity verification**:
  - **Checks**: `npm run check` and `npm run test:e2e`.

### Phase 5 — Harness, Lint, Node Contract, and Repo Hygiene (PR 5: 4 tickets)
- **Ticket 5.1 — ESLint and Node contract alignment** `[missing check: public/ and tests/ no-undef]`:
  - Files: `eslint.config.mjs`, `package.json`, `.node-version`, `scripts/run-vitest-gate.mjs`, `docs/SETUP.md`, `.env.example`.
  - Lint `public/**`, `shared/**/*.js`, and `tests/**/*.mjs`; restore `no-undef` with explicit globals; unify Node contract and docs.
- **Ticket 5.2 — Two-tier Vitest and non-redundant Playwright build** `[real: Windows workers]` `[inherited: vitest-gate]`:
  - Files: `vite.config.mjs`, `tests/invariants/vitest.config.mjs`, `playwright.config.mjs`, `scripts/run-database-lane.mjs`, `tests/e2e/game.spec.js`.
  - Unify Vitest config; parallelize pure-logic suites; skip redundant E2E `vite build`; use `--reporter=json` in DB lane; split `game.spec.js`; add `delete:user-data` npm script.
- **Ticket 5.3 — Clean `vitest-test-count.json` and sweep scripts**:
  - Compact `scripts/vitest-test-count.json` and wire or archive `sweep-e2-generator.mjs` and `sweep-e3-telegraph.mjs`.
- **Ticket 5.4 — Git and workspace hygiene**:
  - Add `.ruff_cache/` to `.gitignore`; decide git tracking for `.hallmark/`, `.impeccable/`, `design-system/`, and 17.13 MB of `docs/` binaries; prune local `.claude/` worktrees and `.scratch/`.
  - **Checks**: `npm run check:full` and clean `git status`.
