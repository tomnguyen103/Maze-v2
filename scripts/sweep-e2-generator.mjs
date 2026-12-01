import { pathToFileURL } from "node:url";
import { createRun as createCoreRun } from "../src/game/engine-gen2/game-session.js";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { findPar } from "../src/game/engine-gen2/helpers.js";
import { validateRun } from "../src/game/engine-gen2/validator.js";
import { SUCCESSOR_REVISIONS, successorRulesRow, twistFamily } from "../src/game/engine-gen2/successor-table.js";
import { getQuestRunRuleset } from "../src/game/run-ruleset.js";

/**
 * The E2 generator sweep (ADR 0071). Per successor revision it does two passes
 * over the seeds `E2-SWEEP-<n>`. The oracle test uses other seeds. Seed n takes
 * the Quest Level `LEVELS[n % 3]` and the Labyrinth number `numbers[floor(n / 3) % count]`,
 * so each revision covers every shipped size and Difficulty Band.
 *
 * Calibration pass: the core `createRun` builds each Labyrinth with the
 * validator off. The pass records the 1st and 99th percentile of par and loop
 * count (shares of the area, size squared), of the route share
 * (Echo tour over direct route, minus 1), and of the Gate dead-end share (one
 * share per block of 100 seeds). The band constants of `validator.js` come from it.
 * It also counts the first-try failures: the Runs whose first seed fails the validator.
 *
 * Fallback pass: the entry `createRun` builds each Run whose first try failed.
 * The pass counts the Runs that hit the fallback Labyrinth (N-19: at most 1 per 10,000).
 *
 * Run `node scripts/sweep-e2-generator.mjs [seeds]`. The default is 10,000 seeds
 * per revision. It is not part of `npm run test`.
 */

/** @param {number[]} sorted */
const percentile = (sorted, /** @type {number} */ p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
/** @param {number[]} values */
const band = (values) => {
  // A run with fewer than 100 seeds per revision has no complete block to measure.
  if (values.length === 0) return { p1: "n/a", p99: "n/a" };
  const sorted = [...values].sort((a, b) => a - b);
  return { p1: +percentile(sorted, 1).toFixed(4), p99: +percentile(sorted, 99).toFixed(4) };
};

/** The Labyrinth numbers whose Region holds the Twist of a revision. */
const numbersOf = (/** @type {string} */ revision) =>
  Array.from({ length: 20 }, (_, index) => index + 1).filter(
    (number) => twistFamily(revision) === "none" || twistFamily(getQuestRunRuleset(number).revision) === twistFamily(revision)
  );

const LEVELS = ["bright-start", "trail-scout", "maze-master"];

/**
 * @param {string} revision
 * @param {number} index
 */
export function sweepRow(revision, index) {
  const numbers = numbersOf(revision);
  return successorRulesRow(revision, LEVELS[index % LEVELS.length], numbers[Math.floor(index / LEVELS.length) % numbers.length]);
}

/** @param {number} seeds */
export function sweep(seeds) {
  /** @type {Record<string, unknown>} */
  const report = {};
  for (const revision of SUCCESSOR_REVISIONS) {
    const par = [];
    const loops = [];
    const route = [];
    /** @type {number[]} */
    const deadEnd = [];
    /** @type {Record<number, { seeds: number, firstTryFailures: number, fallbacks: number, par: number[], loops: number[], route: number[] }>} */
    const sizes = {};
    /** @type {Record<string, number>} */
    const failedRules = {};
    let unreachable = 0;
    let fallbacks = 0;
    for (let index = 0; index < seeds; index += 1) {
      const row = sweepRow(revision, index);
      const run = createCoreRun(`E2-SWEEP-${index}`, row);
      const size = run.config.size;
      const area = size ** 2;
      const bySize = (sizes[size] ??= { seeds: 0, firstTryFailures: 0, fallbacks: 0, par: [], loops: [], route: [] });
      bySize.seeds += 1;
      const tour = findPar(run, 0);
      const direct = findPar(run, (1 << run.echoes.length) - 1);
      if (!Number.isFinite(tour)) {
        unreachable += 1;
        continue;
      }
      const loopShare = (run.labyrinth.flat().reduce((/** @type {number} */ sum, /** @type {number} */ tile) => sum + tile, 0) - (size - 1) ** 2 / 2 + 1) / area;
      par.push(tour / area);
      loops.push(loopShare);
      route.push(tour / direct - 1);
      bySize.par.push(tour / area);
      bySize.loops.push(loopShare);
      bySize.route.push(tour / direct - 1);
      const near = [[0, 1], [1, 0], [0, -1], [-1, 0]].filter(([dRow, dCol]) => run.labyrinth[run.gate.row + dRow][run.gate.col + dCol] === 1);
      deadEnd.push(near.length === 1 ? 1 : 0);
      const failures = validateRun({ ...run, par: tour });
      if (failures.length === 0) continue;
      bySize.firstTryFailures += 1;
      for (const id of failures) failedRules[id] = (failedRules[id] ?? 0) + 1;
      if (createRun(`E2-SWEEP-${index}`, row).fallback) {
        fallbacks += 1;
        bySize.fallbacks += 1;
      }
    }
    const blocks = Array.from({ length: Math.floor(deadEnd.length / 100) }, (_, block) => deadEnd.slice(block * 100, block * 100 + 100).reduce((a, b) => a + b, 0) / 100);
    report[revision] = {
      seeds,
      unreachable,
      par: band(par),
      loops: band(loops),
      routeShare: band(route),
      gateDeadEndShare: { overall: +(deadEnd.reduce((a, b) => a + b, 0) / deadEnd.length).toFixed(4), ...band(blocks) },
      firstTryFailedRules: failedRules,
      bySize: Object.fromEntries(
        Object.entries(sizes).map(([size, row]) => [
          size,
          {
            seeds: row.seeds,
            firstTryFailureShare: +(row.firstTryFailures / row.seeds).toFixed(4),
            fallbacks: row.fallbacks,
            par: band(row.par),
            loops: band(row.loops),
            routeShare: band(row.route)
          }
        ])
      ),
      fallbacks,
      fallbackRate: `${fallbacks} per ${seeds}`
    };
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const seeds = Number(process.argv[2] ?? 10000);
  const started = Date.now();
  const report = sweep(seeds);
  const worst = Math.max(...Object.values(report).map((row) => /** @type {{ fallbacks: number }} */ (row).fallbacks));
  console.log(JSON.stringify({ seeds, report, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
  process.exit(worst <= (seeds / 10000) * 1 ? 0 : 1);
}
