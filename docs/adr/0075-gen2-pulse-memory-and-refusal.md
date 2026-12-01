# 0075: Generation 2 Pulse memory, scale, and refusal

- Status: Accepted
- Date: 2026-12-01

## Context

The generation 2 Fog (ADR 0074) lets walls block sight. A Move never reveals a tile behind a wall (N-10). The Pulse keeps a radius-4 diamond with no wall test, and it lasts two actions.

Rule 8 makes the Pulse the tool that fills the map. The Pulse must leave a lasting mark, or the player must redraw what the Pulse showed. A-24 asks that Pulse tiles join the map memory.

A fixed radius 4 fits an 11 x 11 Labyrinth and covers little of a 23 x 23 Labyrinth (A-28). A Pulse that shows nothing new wastes a Pulse and a Move (A-29, N-14). N-21 asks that the median unknown share stays at or below 70 percent after 8 Moves and 1 Pulse.

The slice ticket names this record ADR 0073. That number is taken by the generator and fallback record, and 0074 holds the Fog record, so this record is 0075.

## Decision

### Memory (Rule 8, A-24)

A generation 2 Pulse adds every tile of its diamond to `revealed`, also behind walls. The Pulse applies no wall test.

`pulseVisible` and `pulseExpiresAt` keep the two-action live window. Warden visibility, the canvas, the Trail Compass, and the shell guards read the same fields as before.

### Scale (Rule 8)

The Pulse radius is `floor(size / 2) - 1`, where `size` is the Labyrinth row count. The radius is 4 at size 11, 5 at 13, 6 at 15, 7 at 17, 8 at 19, 9 at 21, and 10 at 23.

One pure helper in `src/game/engine-gen2/helpers.js` holds the formula. Generation 1 keeps radius 4.

### Refusal (N-14, A-29)

A generation 2 Pulse whose diamond adds no tile to `revealed` is refused. The refused Pulse spends no Pulse, adds no Move, and steps no Warden.

The refused Pulse changes only `event`. The event is `{ type: "pulse-refused", message: "The Pulse finds no new tile." }`.

A Pulse at 0 Pulses still gives `pulse-empty`. The 0-Pulse check runs first.

### Pulse count (A-28)

The Pulse count of each Run comes from the successor config row of E0e. This record adds no count logic.

### Replay

A refused Pulse adds no Move. The action log skips it, as it skips `pulse-empty`. The replay check treats a logged no-op action as impossible, so replay needs no change.

## Consequences

- A Pulse tile stays on the map after the Pulse ends.
- A Pulse tile now joins `revealed`, so the canvas flap and the Trail Compass "In range" note compare the Pulse with `inSight`. The flap marks each Pulse tile out of sight while the Pulse is live.
- A Move can change `inSight` and leave `revealed` the same. While a Pulse is live, the Fog cache key includes `inSight`, so the flaps repaint.
- A remembered Windway keeps no "seen by Pulse" label, as ADR 0074 decides.
- The Pulse covers a stable share of each size, so a large Labyrinth has a useful Pulse.
- A player cannot waste a Pulse on a known area. The refusal event gives the reason.
- The generation 2 golden logs carry no Pulse, so the refusal changes no golden hash.
- Generation 1 Runs and replays do not change.
