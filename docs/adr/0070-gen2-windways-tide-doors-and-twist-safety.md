# 0070: Generation 2 directional Windways, seeded Tide Doors, and Twist carry safety

- Status: Accepted
- Date: 2026-11-30

## Context

The audit of the generation 1 rules found five defects in the Trail Twists. A Windway carries the Explorer from any direction (A-04, A-38). A Warden can stand on a Windway source (A-51). The Tide phase flips on each Move, so the Explorer can reach a Tide Door tile only in one phase and cannot always cross it (A-03, Round 9 Medium 1). A wall bump adds a Move and flips the Tide phase (A-23). A Warden contact can end a Run in the action that a Twist carried the Explorer (A-46).

Generation 2 is not released. This record adds no ruleset revision. It changes the generation 2 engine in place and regenerates the generation 2 golden logs.

## Decision

### Rule 6: directional Windways

A Windway carries the Explorer only when the Explorer enters the source tile while it moves in the Windway direction. Entry from any other direction is a plain Move onto the source tile. After a carry, `lastDirection` is the Windway direction.

A Warden never steps onto a Windway source. Each source joins the set of tiles that a Warden step refuses. Warden spawn tiles are already off the Windway sources, because placement skips every occupied tile. A Windway source is therefore a safe tile: while the Explorer stands on it, no Warden contact occurs.

Objective Reachability (ADR 0053) keys each Windway by source and direction, so the check models the same rule as the engine.

### Rule 7: seeded Tide Doors

The Tide phase is a function of the Move count: `open = Math.floor((moves + tideOffset) / tidePeriod) % 2 === 0`.

`createRun` draws `tidePeriod` from 2 and 3, and `tideOffset` from 0 to `2 * tidePeriod - 1`, with the seeded random. The draw comes after the Tide Door placement, so no other draw in the Run moves. The Run stores both values. The old toggle equals a period of 1. With a period of 2 or more, the Explorer reaches a door tile in either phase without a Pulse. The engine adds no wait action.

The event message keeps the suffix "Tide Doors are now open." or "Tide Doors are now sealed." when the phase changes.

### Refused bumps

A bump that does not move the Explorer adds no Move and does not change the Tide phase. This covers a wall bump, a refused Windway, and the bump into the open but sealed Gate that starts the Gate Warden Challenge. The Challenge still starts.

### Rule 15: Twist carry immunity

In an action where a Windway, an Echo Bridge, or a Tide Door carries the Explorer, no Warden contact occurs. The Wardens still take their step, and a Warden can share the Explorer tile after the action. Echo collection and the Gate still resolve. The next action that moves the Explorer checks contact as before.

## Consequences

- The generation 2 golden logs for Windways and Tide Doors change. The golden bot follows a Windway only in its direction.
- The soft-lock search `scripts/sweep-e4-soft-lock.mjs` covers each tile, each set of collected Echoes, and each Move count modulo 12. It runs once per release and is not part of `npm run test`. A unit test runs it on small Labyrinths.
- A Run can end a turn with a Warden on the Explorer tile. A hunting Warden must step off in the next action, because the legal set holds only its neighbors.
- An allowlist entry now names a log id and its new hash. An entry that `main` holds names the hash on `main`, so it permits no later change. No reset of the allowlist on `main` is necessary between golden updates.
