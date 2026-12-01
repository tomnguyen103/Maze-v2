# ADR 0078: Kept rows of #282 and the golden freeze (Z1)

Status: accepted, 2026-12-01.

## Context

The audit of generation 2 filed several rows under issue #282 and issue #369. Slice Z1 closes the issue. Each row below states its defect, its decision, and the guard that catches a regression. ADR 0069 and ADR 0077 point here.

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

### The golden freeze

The generation 2 golden manifest on `main` holds `frozen: true` from this slice. The manifest lists twelve logs: one Wardenless and one Warden log per successor revision. The Warden logs cover Wardens, Challenges, and Questions. The Classic Warden log holds no Question, because Classic holds none (N-04). It shows a Warden contact as lost Vitality. The allowlist is empty, because a frozen `main` permits no change.

A later rule change needs a new successor revision and a new ADR.

## Consequences

The gate `npm run check:gen2-golden` fails every changed hash once `main` holds the frozen manifest. A new log id stays allowed, because a new id is not a changed id. Migration 0038 is the last schema step that generation 2 needs. The owner applies it with `DATABASE_ADMIN_URL` after 0037.
