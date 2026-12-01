# ADR 0078: Kept rows of #282 and the golden freeze (Z1)

Status: accepted, 2026-12-01.

## Context

The audit of generation 2 filed several rows under issue #282 and issue #369. Slice Z1 closes the issue. Each row below states its decision. A kept row also states its defect and the guard that catches a regression. A fixed row names the change or the test that proves the fix. ADR 0069 and ADR 0077 point here.

## Decision

### Logic #8: the server accepts a revision before the database does

Defect: `server/player-validation.js` accepts a successor revision before migration 0038 lets the database store it.

Decision: kept. The owner applies a migration before the code that needs it is used.

Guard: the ADR 0069 start check refuses successor scores until 0038 is applied. The check reads the score check and both Daily checks from the catalog.

### Logic #7: a re-run of an older partition migration narrows the check

Defect: a re-run of 0019 after 0037, or of 0037 after 0038, replaces the score check with a smaller set.

Decision: kept. Migrations apply once, in file order.

Guard: the ledger (`db/inspect/migration-ledger.sql`) shows what is applied. Migration 0038 carries the full set, so a fresh apply in order is complete.

### Logic #6: VALIDATE in a wrapping transaction scans under ACCESS EXCLUSIVE

Defect: a wrapping transaction makes `VALIDATE CONSTRAINT` hold the strongest lock for the whole scan.

Decision: kept. The header of 0037 and 0038 forbids a wrapping transaction.

Guard: the source tests of both migrations assert that the file holds no `BEGIN;`.

### Design #6: the move rule exists in three copies

Defect: the engine, the placement graphs, and the test oracle each hold the move rule.

Decision: kept. Generation 1 is frozen, and generation 2 needs a byte-equal copy of the rule.

Guard: the golden logs and the engine sweep in `tests/no-soft-lock.test.js` fail when a copy drifts.

### Issue #369: `resolveRingBell` re-plans hidden Wardens

Defect: the ring seems to move or re-plan a Warden that the player cannot see.

Decision: kept. The ring is an action, and Rule 4 (ADR 0072) plans every Warden at the end of each action. `planWardens` builds a `visible` set from `inSight` and `pulseVisible`. Only a Warden in that set at ring time becomes Lured. A hidden Warden gets its normal Hunt, Intercept, or Patrol plan. A hidden Telegraph is not drawn, so N-02 holds for every drawn Telegraph.

Guard: `scripts/sweep-e3-telegraph.mjs` checks that no Warden moves on a ring. The golden logs cover the plans.

### Issue #369: `patrolTarget` reads a BFS without reserved tiles

Defect: `patrolTarget` measures distance with a search that ignores reserved tiles.

Decision: kept. Patrol targets are uncollected Echoes, and every uncollected Echo is a reserved tile. A search with reserved tiles gives every target the distance Infinity. The search without them only picks the target. The step toward the target uses the reserved-tile search in `planWardens`, so a Warden never steps onto a reserved tile (N-27).

Guard: the golden logs and the N-27 tests fail when a Warden steps onto a reserved tile.

### Security #1: a casual score submit is not replay-verified

Defect: the server stores the counts that the client sends for a casual score.

Decision: kept. ADR 0005 makes the Global Scoreboard casual. ADR 0024 verifies the competitive Daily by action replay. ADR 0068 records the plan for server replay validation of the other scores.

Guard: each casual Score Entry stores `verification: "casual-v1"`, so a later replay check can find and re-rank it.

### Logic #9: the database lane applies 0019 only

Decision: fixed. `scripts/run-database-lane.mjs` applies 0037 outside a wrapping transaction. It checks that the partition check is validated, and a throwaway `windways-v2` score insert rolls back.

Guard: the database lane. Migration 0038 is not in the lane. The owner applies it (#377), and the 0038 ledger row checks it.

### Goal #4: no e2e test plays a successor Run

Decision: fixed. `tests/e2e/successor-join.spec.js` starts a Run on the successor revision with Offer on. It also resumes a stored successor Run and follows seed links to a successor.

Guard: the e2e suite in the pre-push hook.

### Logic iteration 2 and A-52: the offline receipt binds the revision that the client sends

Defect: a modified client can bind an older revision to a new Run, because the Run Grant stores no revision.

Decision: kept. The online score path accepts every known revision too, so both paths have the same trust. Later item L11 (#294) stores the revision in the Run Grant. ADR 0068 records the gap.

Guard: `acceptsRevision` refuses an unknown revision on both paths.

### Logic #10: a shortcut count of 0 selects every shortcut

Decision: fixed in generation 2. `selectShortcutEdges` in `src/game/engine-gen2/game-session.js` stops before the first candidate when the count is 0 (B-37). Generation 1 is frozen and keeps its copy. No generation 1 config with Echo Bridges has 0 Echoes.

Guard: the generation 2 golden logs.

### Fix round 2 #1: no test proves that the receipt request carries the revision

Decision: fixed in this slice. `tests/player-client.test.js` asserts `rulesetRevision` in the request body.

### Fix round 2 #2: the revision fallback in the offline runtime

Decision: fixed. `src/game/offline-continuity-runtime.js` has no `getRun().ruleset.revision` fallback. A missing revision makes the runtime refuse the Run with "Offline Continuity is not ready for this Run."

### Fix round 2 #3: ADR 0053 says "until it reloads"

Decision: fixed. ADR 0053 says that an old tab gets 400 until it loads the new release.

### Fix round 2 #6: JSDoc Run types omit the revision

Decision: fixed. The Run types in `player-client.js`, `player-controller.js`, and `offline-continuity-runtime.js` carry `rulesetRevision`. `src/main.js` is now a 7-line entry and holds no Run type.

### Fix round 2 #9: the SETUP order of 0035 and 0037

Decision: fixed. `docs/SETUP.md` lists the 0035 paragraph before the 0037 paragraph.

### The golden freeze

The generation 2 golden manifest on `main` holds `frozen: true` from this slice. The manifest lists twelve logs: one Wardenless and one Warden log per successor revision. The Warden logs cover Wardens, Challenges, and Questions. The Classic Warden log holds no Question, because Classic holds none (N-04). It shows a Warden contact as lost Vitality. The allowlist is empty, because a frozen `main` permits no change.

A later rule change needs a new successor revision and a new ADR.

## Consequences

The gate `npm run check:gen2-golden` fails every changed hash once `main` holds the frozen manifest. A new log id stays allowed, because a new id is not a changed id. Migration 0038 is the last schema step that generation 2 needs. The owner applies it with `DATABASE_ADMIN_URL` after 0037.
