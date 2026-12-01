# 0074: Generation 2 Fog line of sight and memory

- Status: Accepted
- Date: 2026-11-30

## Context

The generation 1 Fog reveals a radius-2 Manhattan diamond around the Explorer with no wall test (A-25, R-09). The Explorer sees passages and Wardens behind solid walls. A dead end shows before the player chooses a branch.

The generation 1 `revealed` set only grows. The renderer, the Trail Compass, and the Lure read each Warden at its live position on any revealed tile (A-05). Late in a Run, the Explorer sees every Warden in the explored area.

The rebuild plan gives slice E1 Rule 1: radius-2 line of sight that walls block, and a split between tiles in sight now and tiles the Explorer remembers. The slice ticket names this record ADR 0069. That number is taken by the ruleset generation 2 start check, so this record is 0074.

## Decision

### Rule 1: line of sight

The generation 2 engine reveals tiles in a radius-2 diamond around the Explorer, with a wall test. Let `d` be the Manhattan distance from the Explorer to a tile.

- `d` is 0 or 1: the tile is in sight. A wall next to the Explorer is in sight, so the player sees the wall face.
- `d` is 2 in a straight line: the tile is in sight only when the tile between is a passage.
- `d` is 2 on a diagonal: the tile is in sight when at least one of the two tiles between is a passage.

A tile behind a wall is therefore never revealed by a Move (N-10). The check is one pure helper in `src/game/engine-gen2/game-session.js`. The generation 1 engine does not change.

The Pulse keeps its radius-4 diamond with no wall test. The Pulse is a sonar, not sight, and it lasts two actions.

### In sight and remembered

A generation 2 Run holds two tile sets:

- `inSight`: the tiles in sight from the current Explorer tile. The engine replaces this set on each Move and at Run start.
- `revealed`: every tile that was ever in sight. This set only grows. It is the remembered tile state.

A tile that leaves line of sight stays in `revealed` and drops from `inSight` (A-05). Actions that do not move the Explorer (Pulse, Signal Bell, tick, Challenge) keep `inSight` unchanged.

### Who reads which set

| Reader | Generation 2 reads | Why |
|---|---|---|
| Fog on the canvas | `revealed` + `pulseVisible` | The player keeps the map of passages already seen. |
| Echo, Gate, Warden draw | `inSight` + `pulseVisible` | A remembered tile shows no live entity (R-05, R-06, R-07). |
| Trail Compass Echo, Gate, Warden lines | `inSight` + `pulseVisible` | The Compass describes only what the player sees (R-08). |
| Lure (Signal Bell) | `inSight` + `pulseVisible` | Only a Warden that the player sees hears the Bell (A-05). |
| Windway arrows | `revealed` + `pulseVisible` | A Windway is a fixed passage feature, not a live entity. |

The canvas and Compass filters are temporary guards, gated on the presence of `inSight`. Slices R2g and R5g replace them with the full remembered-tile render (the Memory dot and the Warden telegraph) and close #287.

### Recovery and replay

Run recovery and server replay rebuild a Run from its seed and actions, so `inSight` is recomputed on each replay. The recovery checkpoint does not store `inSight`. A generation 2 recovery envelope saved before this slice holds a diamond `revealed` set. Its replay gives a different checkpoint, and the existing divergence check drops that envelope. Generation 2 Runs start only behind the generation 2 start check (ADR 0069), so at most a test Run is lost.

### Golden logs

The `revealed` set and the Lure change the final state of each generation 2 golden log. This slice adds each changed log id to the allowlist and regenerates the logs.

## Consequences

- Fog now follows the Maze walls. A junction no longer shows its dead ends early.
- An Echo or the Gate that leaves sight disappears from the canvas until R2g adds the Memory dot. This is the intended interim state of the rebuild plan.
- The renderer guard costs bytes in the game JavaScript row. The prep change that shortens asset hashes to 7 characters pays for it.
