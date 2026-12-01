import { pathToFileURL } from "node:url";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

/**
 * The E5 Pulse sweep (ADR 0075, N-21). For each Quest Level, Labyrinth, and
 * seed, a seeded walker takes 8 non-reversing Moves and then 1 Pulse. The
 * result is the median share of tiles that stay unknown, pooled over all Runs.
 * A Run that leaves the active status before the Pulse is excluded from the
 * median and counted separately. N-21 holds when the median is at most 0.70.
 *
 * Run `node scripts/sweep-e5-pulse.mjs [seeds per Labyrinth]`. The default is
 * 25 seeds. It exits 1 when the median is above 0.70.
 */

const LEVELS = ["bright-start", "trail-scout", "maze-master"];
const REVISIONS = ["classic-v2", "windways-v3", "echo-bridges-v2", "tide-doors-v2", "warden-bells-v2"];
const DIRECTIONS = /** @type {const} */ (["up", "right", "down", "left"]);
const OFFSET = { up: [-1, 0], right: [0, 1], down: [1, 0], left: [0, -1] };
export const N21_LIMIT = 0.7;

/** @param {number} seed */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The unknown share of one Run after 8 non-reversing Moves and 1 Pulse, or
 * null when the Run leaves the active status before the Pulse.
 *
 * @param {string} level
 * @param {number} number Labyrinth number, 1 to 20.
 * @param {number} seed
 */
export function unknownShare(level, number, seed) {
  const revision = REVISIONS[Math.floor((number - 1) / 4)];
  const random = mulberry32(seed * 31 + number);
  let run = createRun(`E5-${LEVELS.indexOf(level)}-${number}-${seed}`, offlineReplayConfigFor(level, number, revision));
  /** @type {{ row: number, col: number }} */
  let previous = run.explorer;
  for (let moves = 0; moves < 8 && run.status === "active"; ) {
    const open = DIRECTIONS.filter((name) => {
      const [dRow, dCol] = OFFSET[name];
      return run.labyrinth[run.explorer.row + dRow]?.[run.explorer.col + dCol] === 1;
    });
    const forward = open.filter((name) => {
      const [dRow, dCol] = OFFSET[name];
      return run.explorer.row + dRow !== previous.row || run.explorer.col + dCol !== previous.col;
    });
    const pool = forward.length > 0 ? forward : open;
    const from = { row: run.explorer.row, col: run.explorer.col };
    run = applyAction(run, { type: "move", direction: pool[Math.floor(random() * pool.length)] });
    if (run.explorer.row !== from.row || run.explorer.col !== from.col) {
      previous = from;
      moves += 1;
    }
  }
  if (run.status !== "active") return null;
  run = applyAction(run, { type: "pulse" });
  return 1 - run.revealed.length / (run.labyrinth.length * run.labyrinth[0].length);
}

/**
 * @param {number} seeds
 * @param {string[]} [levels]
 * @returns {{ runs: number, interrupted: number, median: number }}
 */
export function pooledMedian(seeds, levels = LEVELS) {
  /** @type {number[]} */
  const shares = [];
  let interrupted = 0;
  for (const level of levels) {
    for (let number = 1; number <= 20; number += 1) {
      for (let seed = 1; seed <= seeds; seed += 1) {
        const share = unknownShare(level, number, seed);
        if (share === null) interrupted += 1;
        else shares.push(share);
      }
    }
  }
  shares.sort((left, right) => left - right);
  return { runs: shares.length, interrupted, median: shares[Math.floor(shares.length / 2)] };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const seeds = Number(process.argv[2] ?? 25);
  if (!Number.isInteger(seeds) || seeds < 1) {
    console.error("Usage: node scripts/sweep-e5-pulse.mjs [positive whole seed count]");
    process.exit(2);
  }
  const started = performance.now();
  const { runs, interrupted, median } = pooledMedian(seeds);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`E5 sweep: ${runs} Runs (${interrupted} interrupted, excluded), median unknown share ${median.toFixed(3)} (limit ${N21_LIMIT}), ${seconds}s`);
  process.exit(median <= N21_LIMIT ? 0 : 1);
}
