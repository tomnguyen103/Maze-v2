# 0071: Generation 2 loops, Echo placement, Gate seat, and Twist scale

- Status: Accepted
- Date: 2026-11-30

## Context

The audit of the generation 1 generator found five weak points. A Labyrinth with many loops has short routes (N-16). An Echo can stand next to the start (N-03). Echoes can lie on the direct route to the Gate, so the best play collects them for free (N-17). The Gate sits in a dead end too often (N-29). A Bridge can save only a few tiles (N-30). The par of a Run, the fewest Moves that collect each Echo and reach the Gate, had no band (N-01).

Generation 2 is not released. This record adds no ruleset revision. It changes the generation 2 generator in place and regenerates the generation 2 golden logs.

## Decision

### Calibration

`scripts/sweep-e2-generator.mjs` builds 10,000 Labyrinths per successor revision with the validator off. The seeds are `E2-SWEEP-<n>`. Seed n takes the Quest Level `n mod 3`, so the sweep covers every Quest Level and every shipped size of each revision. The oracle test uses other seeds. The sweep records the 1st and 99th percentile of each measure. The band constants of `validator.js` come from these values, rounded outward.

| Revision | Par share p1 | Par share p99 | Loops share | Gate dead-end share |
| --- | --- | --- | --- | --- |
| classic-v2 | 0.1600 | 0.3822 | 0.0222 to 0.0249 | 0.277 |
| echo-hush-v2 | 0.1488 | 0.3846 | 0.0222 to 0.0248 | 0.279 |
| windways-v3 | 0.1557 | 0.3822 | 0.0222 to 0.0248 | 0.271 |
| echo-bridges-v2 | 0.1479 | 0.3511 | 0.0222 to 0.0249 | 0.276 |
| tide-doors-v2 | 0.1479 | 0.3379 | 0.0237 to 0.0249 | 0.265 |
| warden-bells-v2 | 0.1701 | 0.3778 | 0.0222 to 0.0249 | 0.271 |

A share is the measure divided by the Labyrinth area, which is the size squared. Across the sizes the par p1 is at least 0.142 and the par p99 is at most 0.391. The size 11 Labyrinths have the lowest p1 values (0.1488), so the band edge of 0.15 rejects about 1 in 100 of them.

### Rules

- N-01: par lies between 0.15 and 0.39 of the area. One band covers every revision and every size.
- N-16: a Labyrinth holds floor(area / 40) loops. A loop is an open tile beyond the open tiles of a perfect maze, which are (size - 1)^2 / 2 - 1. The generator opens exactly this count of walls, so the band holds one value for each size. The share is 0.0222 to 0.0249 across the sizes 11 to 23.
- N-17: par is more than 1.1 times the direct route, which is the par with each Echo already collected. The route share is 0.1. The calibration p1 is 0 for the revisions without a Bridge or Tide Door, so the share comes from the pass rate and not from p1. The first-try failure share depends on the size (see Retry rate).
- N-03: the tiles next to the start are occupied, so no Echo stands next to the start. The minimum Echo distance of 4 already kept every Echo away when enough far tiles exist. The occupied tiles make the rule hold when the generator relaxes that distance on a board with too few far tiles.
- N-29: the Gate sits in a dead end only when a seeded draw gives less than 0.4. The measured share is 0.27 to 0.29, because a Gate in a dead end by chance adds to the share. The validator cannot check a share for one Run. The sweep and a unit test check the share.
- N-30: a Bridge or Tide Door joins two tiles whose distance on the base Labyrinth is more than 4. Each shortcut then saves more than 3 tiles.

`validateRun` checks N-01, N-16, and N-17 for each Run. N-03 and N-30 hold by construction. N-29 holds by the seeded draw.

### Fallback exemption

After 17 attempts, `generateRun` rebuilds the Run with the core `createRun`, the option `fallback: true`, and the Twist `none`. The core builds 0 loops, so the Labyrinth is a perfect maze (ADR 0073). The Echo count, the Warden count, and the Gate dead-end draw (`random() < 0.4`) stay as in a normal Run. The generator marks the Run `fallback: true`. The validator never runs on a fallback Run, so N-01, N-16, N-17, R-30, and the Gate seat rule do not apply to it. `generateRun` never throws, so a seed never blocks a Run.

### Retry rate

N-17 and N-01 reject a share of the first seeds, and the share falls as the size grows. The sweep counts a first-try failure when `validateRun` rejects the first seed. The table gives the share for each revision and size, with the number of sweep seeds in brackets.

| Revision | 11 | 13 | 15 | 17 | 19 | 21 | 23 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| classic-v2 | 0.372 (1336) | 0.216 (2002) | 0.120 (2668) | 0.053 (1333) | 0.029 (1332) | 0.015 (665) | 0.014 (664) |
| echo-hush-v2 | 0.392 (3334) | 0.222 (3333) | 0.128 (3333) | - | - | - | - |
| windways-v3 | 0.387 (3334) | - | 0.130 (3333) | 0.056 (3333) | - | - | - |
| echo-bridges-v2 | - | 0.039 (3334) | 0.017 (3333) | - | 0.005 (3333) | - | - |
| tide-doors-v2 | - | 0.072 (3334) | - | 0.020 (3333) | - | 0.005 (3333) | - |
| warden-bells-v2 | - | - | 0.116 (3334) | - | 0.029 (3333) | - | 0.006 (3333) |

Size 11 has the worst share, 0.39. N-17 causes most failures and N-01 causes 1 to 2 percent of them. The generator tries 17 seeds, so a fail rate of q on each try gives a fallback rate of q to the power 17. At q = 0.39 this is about 1 in 10 million. The retry test of `engine-gen2-validator.test.js` allows at most 24 failures in 40 first seeds at each Quest Level of each revision. This bound holds for the worst share of 0.39 with a margin of about 2.7 standard deviations.

### Sweep result

The sweep counts the Runs that reach the fallback Labyrinth. It runs the validator on every first seed and runs the full generator on each failed one. N-19 allows at most 1 in 10,000 Runs for each revision and each size.

| Revision | Fallback Runs in 10,000 | First-try failures |
| --- | --- | --- |
| classic-v2 | 0 | 0.138 |
| echo-hush-v2 | 0 | 0.247 |
| windways-v3 | 0 | 0.191 |
| echo-bridges-v2 | 0 | 0.020 |
| tide-doors-v2 | 0 | 0.032 |
| warden-bells-v2 | 0 | 0.051 |

No size has a fallback Run. No band constant changes.

## Consequences

- The generation 2 golden logs change. The allowlist of `tests/fixtures/gen2-golden-allowlist.json` names the new hashes.
- The generation 1 golden logs no longer replay on generation 2. The test that compared them is gone. The generation 2 golden logs cover replay.
- The Windway acceptor `legacy` has no use in generation 2. The Run rules row must name `current`.
- `createRun` of generation 2 refuses an unknown option, a non-finite number, and a non-boolean `gateWarden` with one message: `createRun option "<name>" is invalid.`
- `findPar(run, mask)` in `helpers.js` is the par search. A test checks it against an independent breadth-first search over 8 seeds of each revision. The search plays the real `applyAction`. A Pulse costs one Move and moves the Tide phase. On a Tide Door Run a Pulse can act as a wait, so the real par can be 1 to 4 Moves lower than `findPar`. The par band tolerates this difference, and no other revision shows it in the checked seeds.
- The sweep takes about 16 minutes for 10,000 seeds of each revision. It is not part of `npm run test`.
