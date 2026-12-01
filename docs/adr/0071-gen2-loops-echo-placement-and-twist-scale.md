# 0071: Generation 2 loops, Echo placement, Gate seat, and Twist scale

- Status: Accepted
- Date: 2026-11-30

## Context

The audit of the generation 1 generator found five weak points. A Labyrinth with many loops has short routes (N-16). An Echo can stand next to the start (N-03). Echoes can lie on the direct route to the Gate, so the best play collects them for free (N-17). The Gate sits in a dead end too often (N-29). A Bridge can save only a few tiles (N-30). The par of a Run, the fewest Moves that collect each Echo and reach the Gate, had no band (N-01).

Generation 2 is not released. This record adds no ruleset revision. It changes the generation 2 generator in place and regenerates the generation 2 golden logs.

## Decision

### Calibration

`scripts/sweep-e2-generator.mjs` builds 10,000 Labyrinths per successor revision with the validator off. The seeds are `E2-SWEEP-<n>`. The oracle test uses other seeds. The sweep records the 1st and 99th percentile of each measure. The band constants of `validator.js` come from these values, rounded outward.

| Revision | Par share p1 | Par share p99 | Loops share | Gate dead-end share |
| --- | --- | --- | --- | --- |
| classic-v2 | 0.1607 | 0.3846 | 0.0222 to 0.0249 | 0.28 |
| echo-hush-v2 | 0.1538 | 0.3846 | 0.0237 | 0.28 |
| windways-v3 | 0.1644 | 0.3867 | 0.0222 | 0.29 |
| echo-bridges-v2 | 0.1511 | 0.3600 | 0.0222 | 0.29 |
| tide-doors-v2 | 0.1557 | 0.3460 | 0.0242 | 0.27 |
| warden-bells-v2 | 0.1717 | 0.3712 | 0.0249 | 0.27 |

A share is the measure divided by the Labyrinth area, which is the size squared.

### Rules

- N-01: par lies between 0.15 and 0.39 of the area. One band covers every revision.
- N-16: a Labyrinth holds floor(area / 40) loops. A loop is an open tile beyond the open tiles of a perfect maze, which are (size - 1)^2 / 2 - 1. The generator opens exactly this count of walls, so the band holds one value for each size. The share is 0.0222 to 0.0249 across the sizes 13 to 19.
- N-17: par is more than 1.1 times the direct route, which is the par with each Echo already collected. The route share is 0.1. The calibration p1 is 0 for the revisions without a Bridge or Tide Door, so the share comes from the pass rate and not from p1. About 70 percent of the Runs of the weakest revision pass on the first try.
- N-03: the tiles next to the start are occupied, so no Echo stands next to the start. The minimum Echo distance of 4 already kept every Echo away when enough far tiles exist. The occupied tiles make the rule hold when the generator relaxes that distance on a board with too few far tiles.
- N-29: the Gate sits in a dead end only when a seeded draw gives less than 0.4. The measured share is 0.27 to 0.29, because a Gate in a dead end by chance adds to the share. The validator cannot check a share for one Run. The sweep and a unit test check the share.
- N-30: a Bridge or Tide Door joins two tiles whose distance on the base Labyrinth is more than 4. Each shortcut then saves more than 3 tiles.

`validateRun` checks N-01, N-16, and N-17 for each Run. N-03 and N-30 hold by construction. N-29 holds by the seeded draw.

### Fallback exemption

The fallback Labyrinth is a perfect maze with the Twist `none` (ADR 0073). It has no loop, so N-16 does not apply to it. The Echoes of a fallback Run have no route share, so N-17 does not apply. A fallback Run skips N-01 as well, because the validator never runs on it. R-30 and the Gate seat rule do not apply either. A fallback Run never throws, so a seed never blocks a Run.

### Retry rate

A first seed fails the validator more often now, because N-17 and N-01 reject a share of the Runs. The retry test of `engine-gen2-validator.test.js` allows at most 20 failures in 40 first seeds of each revision. The generator tries 17 seeds. A fail rate of q on each try gives a fallback rate of q to the power 17.

### Sweep result

The sweep with the validator on counts the Runs that reach the fallback Labyrinth. N-19 allows at most 1 in 10,000 Runs for each revision.

| Revision | Fallback Runs in 10,000 |
| --- | --- |
| classic-v2 | 0 |
| echo-hush-v2 | 0 |
| windways-v3 | 0 |
| echo-bridges-v2 | 0 |
| tide-doors-v2 | 0 |
| warden-bells-v2 | 0 |

## Consequences

- The generation 2 golden logs change. The allowlist of `tests/fixtures/gen2-golden-allowlist.json` names the new hashes.
- The generation 1 golden logs no longer replay on generation 2. The test that compared them is gone. The generation 2 golden logs cover replay.
- The Windway acceptor `legacy` has no use in generation 2. The Run rules row must name `current`.
- `createRun` of generation 2 refuses an unknown option, a non-finite number, and a non-boolean `gateWarden` with one message: `createRun option "<name>" is invalid.`
- `findPar(run, mask)` in `helpers.js` is the par search. A test checks it against an independent search over 200 seeds of each revision.
- The sweep takes about 7 minutes for 10,000 seeds of each revision. It is not part of `npm run test`.
