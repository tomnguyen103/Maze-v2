# ADR 0077: Generation 2 tutorial and drill successor rows (E7)

Status: accepted, 2026-12-01.

## Relation to ADR 0054

ADR 0069 notes that "ADR 0054" was never written. This record holds the E7 addendum for rule 13, so the addendum has a file. ADR 0078 holds the kept rows of #282.

## Context

First Light and the Tactics Lab start generation 1 Runs from fixed seeds. Issue #295 holds the open B-129 defect: a generation 1 Warden can spawn inside the Intercept radius. Generation 1 stays as it is.

## Decision

### Rows on Offer

`createFirstLightRun({ offer })` and `createTacticsLabSession(drillId, twistRevision, { offer })` build a generation 2 Run only when Offer is on. Offer off gives the byte-equal generation 1 Run. The shell passes `offerFacts().offer` and loads the generation 2 engine first.

Each row is plain data in `first-light.js` and `tactics-lab.js`. The rules of a row equal `successorConfigRow` for its band, so the row data stays outside the engine chunk. The Atlas Region and revision map as follows.

| Row | Revision | Size | Par | Longest path | Attempt | Fallback | Closest Warden spawn | Intercept radius |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| First Light | `classic-v2` | 7 | 16 | 14 | 0 | no | 11 | 10 |
| Patrol drill | `classic-v2` | 11 | 21 | 22 | 0 | no | 13 | 10 |
| Hunt drill | `classic-v2` | 11 | 21 | 22 | 0 | no | 14 | 10 |
| Intercept drill | `classic-v2` | 11 | 24 | 24 | 0 | no | 14 | 10 |
| Echo Hush trail | `echo-hush-v2` | 11 | 25 | 26 | 0 | no | 18 | 10 |
| Windways trail | `windways-v3` | 11 | 32 | 34 | 0 | no | 27 | 9 |
| Echo Bridges trail | `echo-bridges-v2` | 11 | 21 | 22 | 0 | no | 19 | 9 |
| Tide Doors trail | `tide-doors-v2` | 11 | 27 | 36 | 0 | no | 34 | 8 |
| Warden Bells trail | `warden-bells-v2` | 11 | 26 | 26 | 0 | no | 19 | 8 |

Every row builds on attempt 0 with no fallback (N-32). The validator returns no finding for each row. The closest Warden spawn of each row is beyond its Intercept radius.

### Seeds

The row seeds differ from the generation 1 seeds where needed, because the generation 1 seeds do not build a valid generation 2 Labyrinth on attempt 0. The 7x7 First Light row fails rule N-17 on 57 of 80 sample seeds at attempt 0, and R-17 on 35 of 80 at the default hunt distance. The new seeds are `FIRST-LIGHT-56-8`, `TACTICS-PATROL-V1`, `TACTICS-HUNT-V1`, `TACTICS-INTERCEPT-007-2`, and `TACTICS-TWISTS-*` for the five Trail Twists. A seed holds at most 24 characters (N-18).

The row rules of First Light use the band 0 values (hunt distance 8, Intercept radius 10, spawn minimum 11). The Tide Doors and Warden Bells rows hold 3 pulses, and Warden Bells holds 4 Vitality.

### Size clamp

The generation 2 size clamp lowers from 9 to 7, so the 7x7 First Light row is valid. Generation 1 is unchanged.

### Question flag (N-05)

`rules.questions: true` makes a Run with no Twist hold Questions. `holdsQuestions` returns true for a Twist Run or a flagged Run. The normalizer keeps the flag only when it is `true`, and drops any other value. A drill row sets the flag. The server refuses a flagged config for Score Entry with `ReplayInputError`. The refusal is defensive, because the server never builds a flagged config and the client already excludes First Light from upload.

### B-37

A count of 0 Echoes must give 0 Echo Bridges, but `selectShortcutEdges` checked the count only after it selected an edge. A count of 0 therefore never stopped the loop, and the generator fell back to the plain Labyrinth. The root cause is fixed in the generator: the loop tests the count before each selection. A regression test covers `echo-bridges-v2` with `echoCount: 0`.

### B-129 and #295

Rule R-17 requires an ordinary Warden spawn beyond the Intercept radius. The generator enforces R-17, so each generation 2 row holds B-129 (see the table). Generation 1 stays as it is. Issue #295 closes because Offer moves these rows onto generation 2 rows that hold B-129.

### Trail Compass and Run Replay

`describeCompassState` runs on the start state of each row. The server `verifyRunReplay` agrees with the client engine on scripted legal moves for the five Trail Twist rows.

## Consequences

The engine chunk stays at its 7,168-byte cap. Three redundant Twist guards in `resolveMove` and `resolveTidePhase` leave, because the Twist arrays are empty for the other Twists. This change alters no behavior.

The golden logs of generation 2 stay valid unless the golden check lists a change.
