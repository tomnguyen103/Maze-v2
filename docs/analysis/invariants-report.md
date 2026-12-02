# Echo Maze Invariants Report

This report catalogs 23 implicit and explicit invariants across Echo Maze.
Each invariant carries one status: `PROVED`, `COUNTEREXAMPLE FOUND`, or `EMPIRICALLY TESTED`.

## Summary Tally

| Classification | Count | Invariant IDs |
| --- | ---: | --- |
| PROVED | 18 | INV-01, INV-02, INV-04, INV-07, INV-08, INV-09, INV-11, INV-12, INV-13, INV-14, INV-15, INV-16, INV-17, INV-18, INV-19, INV-20, INV-21, INV-22 |
| COUNTEREXAMPLE FOUND | 4 | INV-03, INV-05, INV-06, INV-10 |
| EMPIRICALLY TESTED | 1 | INV-23 |
| **Total** | **23** | |

## Live Defects Found

Zero live defects remain. `INV-12` and `INV-15` now pass proof and regression checks:

1. **INV-15 (`src/game/engine-gen2/game-session.js:858-864,1006-1020`)**: `returnToPost` shares `reservedTiles(run, true)` with `planWardens` and skips Windway sources and unshared Gate tiles unless the Explorer stands on the Gate (`R2P-LIVE-380`, `R2P-GATE-1`). Uncollected Echoes stay valid on `returnToPost` per ADR 0076:36 and the frozen golden logs.
2. **INV-12 (`src/game/trail-compass.js:146-154`)**: `describeExit` now checks `candidate.direction` against `COMPASS_WORDS` on gen2 Runs (`TC-WW-1`, `windways-v3`), while gen1 Runs keep coordinate matches.

Four counterexamples continue to document intentional boundaries or legacy behavior:

- **INV-03**: On `tide-doors-v2` (`PAR-22`), a Pulse wait solves in `74` Moves vs `par = 75` (`GLOSSARY.md:766-767`).
- **INV-05**: A gen2 Fallback Labyrinth (`FB-0`, `fallback: true`) bypasses `validateRun` and breaks `N-16` and `N-17` (ADR 0073).
- **INV-06**: Legacy `windways-v1` (`G1-TRAP-2`) permits one-way Windway traps (fixed in `windways-v2` and `windways-v3`, ADR 0053).
- **INV-10**: `resolvePulse` does not check `pulseExpiresAt`, so a second Pulse succeeds while active if the Explorer moved (`DOUBLE-PULSE`; UI disables the button per `GLOSSARY.md:417`).

---

## Domain 1: Generation, Reachability, Par, and Validator

| ID | Status | Summary | Code / Harness |
| --- | --- | --- | --- |
| INV-01 | PROVED | Gen2 non-fallback Runs have zero soft-locks | `validator.js:39-42`, `helpers.js:181-281`, `engine-gen2.invariants.test.js` |
| INV-02 | PROVED | `findPar` equals shortest no-Pulse Move count | `helpers.js:290-328`, `entry.js:14`, `engine-gen2.invariants.test.js` |
| INV-03 | COUNTEREXAMPLE FOUND | Tide Door Pulse-wait beats `par` (`74 < 75`) | `helpers.js:300-328`, `PAR-22` (`counterexamples.mjs`) |
| INV-04 | PROVED | Validated gen2 Runs satisfy `N-01`, `N-16`, `N-17`, `R-17`, `R-30` | `validator.js:28-56`, `generator.js:28-34`, `engine-gen2.invariants.test.js` |
| INV-05 | COUNTEREXAMPLE FOUND | Fallback Labyrinth skips validator (`N-16`, `N-17`) | `generator.js:35-40`, `FB-0` (`counterexamples.mjs`) |
| INV-06 | COUNTEREXAMPLE FOUND | Legacy `windways-v1` allows soft-locks (`windways-v2` fixes) | `engine-gen1/game-session.js:241-246`, `G1-TRAP-2` (`counterexamples.mjs`) |

### Deductive Proofs (Domain 1)

- **INV-01**: `validateRun` requires `everyReachableTileReachesObjectives(labyrinth, explorer, [gate, ...echoes], windways, shortcuts)` (`src/game/engine-gen2/validator.js:40`). Forward BFS (`withShortcuts = true`) explores every tile reachable under all shortcuts open (`~0` EchoBridge bitmask and `open = true` TideDoors); backward BFS (`withShortcuts = false`) verifies a path back to each objective with all shortcuts closed (`src/game/engine-gen2/helpers.js:175-259`). Echo Bridges open monotonically (`false -> true`) and Tide Doors toggle periodically, so every reachable state can always reach all uncollected Echoes and the Gate. Verified on `bright-start` with full `(tile x mask x tidePhase)` search `findSoftLock`.
- **INV-02**: `tidePhaseOpen(moves, period, offset)` equals `Math.floor((moves + offset) / period) % 2 === 0` (`src/game/engine-gen2/helpers.js:268-270`), which is periodic in `moves` with period `2 * period`. `findPar` performs unweighted BFS over `(row, col, mask, moves % (2 * tidePeriod))` with the exact same shortcut and Windway edge rules as `resolveMove` (`helpers.js:282-329` vs `game-session.js:584-613`). Confirmed against `applyAction` BFS across all 6 successor revisions.
- **INV-04**: `generateRun` returns a non-fallback Run only when `validateRun(run).length === 0` (`src/game/engine-gen2/generator.js:31`). That guard directly checks `0.15 * area <= par <= 0.39 * area` (`N-01`), exact open-tile loop formula (`N-16`), `par > 1.1 * direct` when Echoes exist (`N-17`), `spawnDistance > interceptRadius` (`R-17`), and exact entity counts (`R-30`).

---

## Domain 2: Trail Twists, Fog, Pulse, and Trail Compass

| ID | Status | Summary | Code / Harness |
| --- | --- | --- | --- |
| INV-07 | PROVED | Tide phase depends solely on `moves`; bumps preserve phase | `game-session.js:547-568,584-621`, `engine-gen2.invariants.test.js` |
| INV-08 | PROVED | Gen2 LOS blocks across walls (`N-10`); `revealed` only grows | `game-session.js:803-806,1203-1221`, `engine-gen2.invariants.test.js` |
| INV-09 | PROVED | Refused or empty Pulse preserves all state except `event` | `game-session.js:721-756`, `engine-gen2.invariants.test.js` |
| INV-10 | COUNTEREXAMPLE FOUND | Engine permits second Pulse while previous Pulse is active | `game-session.js:721-756`, `DOUBLE-PULSE` |
| INV-11 | PROVED | Compass Listen and Canvas hide Fog-only and Remembered entities | `trail-compass.js:198-242`, `canvas-renderer.js:209,247-280` |
| INV-12 | PROVED | Trail Compass exit matches gen2 Windway entry direction | `trail-compass.js:146-156`, `engine-gen2.invariants.test.js` |

### Deductive Proofs (Domain 2)

- **INV-07**: `resolveTidePhase` returns `next` immediately when `next.moves === previous.moves` (`src/game/engine-gen2/game-session.js:547-553`). Wall bumps (`!isPassage && !echoBridge && !tideDoor`), invalid Windways, and sealed-Gate bumps (`game-session.js:616`) leave `moves` unchanged. When `moves` advances, every door receives `tidePhaseOpen(next.moves, previous.tidePeriod, previous.tideOffset)`.
- **INV-08**: `revealKeys(labyrinth, center, 2, true)` admits `distance === 2` straight tiles only when the midpoint equals `1`, and diagonal tiles only when at least one orthogonal neighbor equals `1` (`src/game/engine-gen2/game-session.js:1203-1221`). `revealExplorerArea` and `resolvePulse` merge via `[...new Set([...run.revealed, ...added])]`, so `revealed` never loses keys.
- **INV-09**: `resolvePulse` checks `run.pulses <= 0` first (`pulse-empty`), then checks `pulseVisible.every(key => run.revealed.includes(key))` (`pulse-refused`), and returns `{ ...run, event }` with zero changes to `pulses`, `moves`, `revealed`, `pulseVisible`, `pulseExpiresAt`, or `wardens` (`src/game/engine-gen2/game-session.js:721-738`). `resolveTidePhase` exits early because `moves` did not change.
- **INV-11**: In generation 2, `describeListenTargets` (`src/game/trail-compass.js:200`) and `paint` (`src/game/canvas-renderer.js:209`) both compute `Set([...run.inSight, ...run.pulseVisible])` and emit or draw Wardens, the Gate, and Echoes only when their tile key belongs to that live set.
- **INV-12**: `describeExit` (`src/game/trail-compass.js:119-172`) checks `COMPASS_WORDS[dir] === direction.name` on gen2 Runs (`inSight` present, `lines 146-154`). This rule matches `resolveMove` (`src/game/engine-gen2/game-session.js`) and preserves gen1 Windway coordinates (`windways-v2`). Verified on `TC-WW-1` (`engine-gen2.invariants.test.js`).

---

## Domain 3: Wardens, Lure, Contact, and Run Score

| ID | Status | Summary | Code / Harness |
| --- | --- | --- | --- |
| INV-13 | PROVED | Warden step equals prior `warden.next` Telegraph (`N-02`) | `game-session.js:374-383,847-942`, `engine-gen2.invariants.test.js` |
| INV-14 | PROVED | Lured Warden never steps closer to Explorer (`N-12`) | `game-session.js:903-911`, `engine-gen2.invariants.test.js` |
| INV-15 | PROVED | `returnToPost` excludes Windway sources and unshared Gate (uncollected Echoes allowed) | `game-session.js:858-864,1006-1020`, `engine-gen2.invariants.test.js` |
| INV-16 | PROVED | `wardensDefeated` bound, Vitality monotonicity, terminal freeze | `game-session.js:469-522,970-995`, `engine-gen2.invariants.test.js` |
| INV-17 | PROVED | Quest Level Run Score stays inside `[0, 1500]` (`[500, 1500]` win) | `helpers.js:413`, `run-replay-contract.js:16-19`, `quest-levels.js` |
| INV-23 | EMPIRICALLY TESTED | Start sight `>= 2`, finite `par`, Warden mode rank (`N = 1,200` states) | `warden-mode.js:8-18`, `engine-gen2.invariants.test.js` |

### Deductive Proofs & Empirical Coverage (Domain 3)

- **INV-13**: On every active Move or valid Pulse that does not end in `echo-hush` pickup or contact, `stepWardens` sets each Warden position to `warden.next` (`src/game/engine-gen2/game-session.js:847`), and `applyAction` then calls `planWardens` (`game-session.js:382`) to compute the next `mode` and `next`. `ring-bell` plans without a step (`game-session.js:777-793`).
- **INV-14**: When `bellDistances` is present in `planWardens`, every visible Warden restricts candidates to `[warden, ...free.filter(p => at(explorerDistances, p) >= distance)]` (`src/game/engine-gen2/game-session.js:903-911`), so `next` never lowers distance to the Explorer tile of the ring.
- **INV-15**: `planWardens` and `returnToPost` share `reservedTiles(run, post)` (`src/game/engine-gen2/game-session.js:858-864`). Both exclude every Windway source (ADR 0070) and the unshared Gate unless the Explorer stands on it (`A-49`). Uncollected Echoes stay excluded in `planWardens` and remain permitted on `returnToPost` per ADR 0076:36 and the frozen `gen2-echo-bridges-v2-wardens` and `gen2-tide-doors-v2-wardens` golden logs. `returnToPost` (`lines 1006-1020`) falls back to the first non-taken tile only when every reachable non-taken tile is reserved. Verified on `R2P-LIVE-380` and `R2P-GATE-1`.
- **INV-16**: `wardensDefeated` is assigned only at line 510 via distinct `defeated` flags (`<= wardenCount + (gateWarden ? 1 : 0)`). Vitality only decrements by 1 (`lines 469, 970`) and transitions to `"lost"` at `0`. Terminal `"won"` and `"lost"` states return `run` unchanged on all actions except `"restart"` (`lines 393, 520`).
- **INV-17**: Across all 3 `QUEST_LEVELS` and 20 Labyrinths (`src/questions/quest-levels.js:47-113`), gen1 max score is `8*50 + 6*100 + 500 = 1500`; gen2 max vitality is `4 + 1 = 5` (`bright-start` with `warden-bells` `+1`), so `escapeScore(5, par, par) = 1500`, and `Math.max(500, ...)` floors wins at `500`.
- **INV-23 (`EMPIRICALLY TESTED`, sampled execution)**: Across 60 seeded Runs (10 per successor revision), every initial Run satisfies `inSight.length >= 2` and finite `par`; stepping up to 20 actions per Run yields at least `1,000` (`1,200` in the current run) observed states confirming exact `summarizeWardenMode` priority `intercept > hunt > lured > patrol` (`cleared` when empty).

---

## Domain 4: Server Replay, Run Grants, Billing, and Classroom Isolation

| ID | Status | Summary | Code / Harness |
| --- | --- | --- | --- |
| INV-18 | PROVED | Server replay matches client deterministically; rejects invalid logs | `server/run-replay.js:136-305`, `replay-and-grants.invariants.test.js` |
| INV-19 | PROVED | Personal Run Grants are idempotent/single-use; Class offline refused | `server/run-access-store.js:123-261`, `offline-receipt.js:90-97` |
| INV-20 | PROVED | Lifetime billing state clock-monotone; `refunded` is absorbing | `server/lifetime-state.js:10-72`, `billing-and-classroom.invariants.test.js` |
| INV-21 | PROVED | Financial Facts freeze `partial_refunded_cents` at full refund | `server/financial-facts.js:26-138`, `db/migrations/0035` |
| INV-22 | PROVED | Forced RLS and tenant context isolate Personal and Classroom state | `tenant-context.js`, `db/migrations/0014,0015,0016,0021`, `player-store.js:187` |

### Deductive Proofs (Domain 4)

- **INV-18**: Both engines derive randomness solely from FNV-1a + Mulberry32 over normalized `seed` (`game-session.js:1246-1255`) and sort ties by code-unit `compareKeys`. `verifyRunReplay` and `verifyOfflineRunReplay` enforce monotonic integer `elapsedMs <= 14_400_000`, reject time advance during Challenge (`server/run-replay.js:154-159,253-258`), reject no-op actions via `!actionAdvancedRun`, reject post-terminal actions, and reject `questions: true` runs (`assertScoreEntryRun`).
- **INV-19**: `authorizeRun` locks `player_access FOR UPDATE`, throws `RunAccessConflictError` if a prior `runId` differs on `(seed, levelId, labyrinthNumber)`, returns `duplicate: true` without spend on exact repeat, and increments `free_runs_used` only when `state === "free"` and `freeRunsRemaining > 0` (`server/run-access-store.js:139-254`). `createOfflineReceiptSigner.issue` rejects any non-null `classroomId` (`server/offline-receipt.js:90-97`).
- **INV-20**: Exhaustive check across all 216 finite combinations in `transitionLifetimeState` confirms `eventCreated >= currentEventCreated`, `refunded` never leaves `refunded`, `source === "checkout"` never revives `disputed` or `refunded` to `active`, and equal-timestamp ties ascend in `none < active < disputed < refunded`. In `server/lifetime-store.js:327-331,687-691`, `test` writes cannot overwrite `live` `player_access` rows.
- **INV-21**: `recordFact` and `transitionFact` (`server/financial-facts.js:47-54,108-131`) update `refunded_cents` monotonically (`GREATEST` / `Math.max`), freeze `partial_refunded_cents` once `refunded_at IS NOT NULL`, and keep `0 <= partial_refunded_cents <= refunded_cents` (`0035_financial_fact_partial_refunds.sql:44-45`).
- **INV-22**: `setTenantContext` rejects empty `explorerId` or empty-string `classroomId` (`server/tenant-context.js:18-36`). Forced RLS on `classrooms`, `classroom_memberships`, `cloud_quest_progress`, `learning_journals`, `score_entries`, `classroom_progress_counts`, `class_expeditions`, and `classroom_run_grants` separates `classroom_id IS NULL` (Personal Play) from verified active memberships (`0014`, `0015`, `0016`, `0021`). `getLeaderboard` filters `WHERE classroom_id IS NULL` (`server/player-store.js:187`), and `read_classroom_progress` requires `'teacher'` role and exposes aggregate student counts only (`0016:193-225`).

## Verification Commands

- Invariant test suite: `npm run test:invariants` (3 files, 16 passed)
- Property test suite: `npm run test:property`
- Full repository gate: `npm run check` (`lint`, `typecheck`, `test`, `test:property`, `test:invariants`, `check:gen2-golden`, `build`, `check:bundle`)
