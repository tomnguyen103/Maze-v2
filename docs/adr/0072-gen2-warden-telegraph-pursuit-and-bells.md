# 0072: Gen2 Warden telegraph, pursuit, and Signal Bells

- Status: Accepted
- Date: 2026-11-30

The rebuild plan names this decision ADR 0060. That number is not in the ADR
set. This ADR takes 0072.

## Context

Gen2 Wardens choose their next tile inside the same action that moves them. The
Explorer cannot read the next Warden step before the step happens. A Warden also
may stay still while it patrols. A Bell ring moves a Warden in the same action as
the ring.

Rules 4, 5, and the Pulse part of Rule 15 ask for a readable pursuit. The player
must see what each Warden will do before the player acts.

## Decision

### Telegraph

- Each Warden carries `mode` and `next: {row, col}`. Both fields are the plan for
  the next Warden step. A Warden step moves the Warden to `next`. A Warden step
  never plans.
- `planWardens(run, bell)` splits planning from stepping. It runs at the end of
  `applyAction`, after `resolveTidePhase`, on every path that leaves the Run
  active: `createRun`, restart, Move, Pulse, Bell ring, Echo Hush, and a Challenge
  exit. A Tide Door keeps one phase through an action, so a plan stays valid at
  the next step.
- A Pulse sets `lastDirection` to `null` (N-24). Intercept then aims at the
  Explorer tile, not at a stale heading.

### Mode order (A-54)

1. Hunt, when the Warden distance to the Explorer is at most `huntDistance`.
2. Intercept, for an odd Warden id, when the distance is at most `interceptRadius`.
3. Patrol, in every other case.

The old `lastDirection !== null` condition is gone.

### Patrol, distance, and reserved tiles

- A Patrol Warden has no stay option while a free neighbor exists (N-26). A
  Warden stays only when it has no free neighbor.
- Distances come from a BFS that does not enter a reserved tile. The start tile is
  exempt (N-27). Reserved tiles are the Gate, Windway sources, and uncollected
  Echoes.
- A telegraph targets the locked Gate only while the Explorer stands on it
  (A-49). The Warden acts its telegraph, so N-02 holds. A Warden that stands on
  the Gate plans off it at the next action.
- The A-49 one-action Gate stand case: the Explorer steps onto the Gate and the
  Gate is open for that tile. The plan treats the Gate as free. One action later
  the Explorer leaves or the Run ends. A Warden that moved onto the Gate leaves it
  in the next plan.

### Signal Bell and Lured (A-21, N-12)

- A Bell rings when it is the nearest unspent Bell on an in-sight tile. Manhattan
  distance decides, then the Bell id.
- The ring action moves no Warden (Round 9 Low #11). It spends the Bell, ends the
  Pulse, and re-plans visible Wardens as Lured. The next Move or Pulse carries out
  the Lured step.
- A Lured Warden never decreases its distance to the Explorer (N-12). The ring
  measures that distance from the Explorer tile at ring time. The telegraph then
  stays fixed (N-02), so an Explorer Move toward the Warden can still close the gap.
  Candidates are free neighbors that keep or raise that distance, plus staying. They sort by
  distance to the Bell, then by the seeded tie key.
- The Lure lasts one Warden step. The next plan clears it.

### Rule 12 row

The rules row gains two integers. `normalizeRuleset` keeps both and rejects a row
with `spawnMinimum <= interceptRadius`.

| Field | Meaning |
| --- | --- |
| `interceptRadius` | Largest distance at which an odd-id Warden intercepts. |
| `spawnMinimum` | Smallest base-graph distance from the start for an ordinary Warden spawn. |

Chosen values: `interceptRadius = huntDistance + 2` and
`spawnMinimum = interceptRadius + 1`. By band, `interceptRadius` is 10, 9, 9, 8, 8 and `spawnMinimum` is 11, 10, 10, 9, 9. The default row (hunt 7) holds 9 and 10. The smallest shipped Labyrinth is 13 tiles wide and holds these spawns.

### R-17

`createRun` spawns ordinary Wardens at `spawnMinimum`, which exceeds
`interceptRadius`. The validator reports R-17 when a Warden stands within
`interceptRadius` of the start. A fallback Run is never validated, so it stays
exempt.

## Consequences

- The Readout can show the plan. No new input is needed.
- Replay and Action Log v2 stay derived, so `next` is derived too. No migration is
  needed. Gen2 is not released (ADR 0070), so no stored pre-E3 gen2 Run exists. An
  old checkpoint without `next` fails the recovery divergence compare and the
  caller discards it.
- Wider spawn distance raises the E2 retry rate. A sweep of 10,000 Runs per band
  measures the N-19 fallback rate. The sweep of 10,000 seeds per revision reports 0 fallbacks per 10,000 in all six revisions. The E4 soft-lock sweep reports 0 locks. A synthetic size 9 Labyrinth cannot hold a spawn beyond the radius, so the B-133 limit test uses size 11.
- `scripts/sweep-e3-telegraph.mjs` plays 10,000 random Runs. It asserts that each
  Warden step equals the prior telegraph and that a ring or Echo Hush moves no
  Warden.
