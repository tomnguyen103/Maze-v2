import { pathToFileURL } from "node:url";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

/**
 * The E4 soft-lock sweep (R-03, ADR 0070). A Run is soft-locked when the
 * Explorer can reach a state from which no Move sequence wins: a Windway that
 * carries the Explorer away from an objective for good, or a Tide phase that
 * seals the only way. The search covers every state of a Run: the Explorer
 * tile, the set of collected Echoes, and the Move count modulo 12, which holds
 * every Tide phase (the period is 2 or 3, so 2 * period divides 12).
 *
 * Run `node scripts/sweep-e4-soft-lock.mjs [seeds]`. The default is 10,000
 * seeds across all six revisions. It is not part of `npm run test`.
 *
 * shortcut: Wardens and the Gate Warden are absent, since a Challenge never
 * blocks the Explorer for good; add them if a rule lets a Warden seal a tile.
 *
 * @typedef {import("../src/game/engine-gen2/entry.js").GameRun} Run
 * @typedef {{ key: number, won: boolean, row: number, col: number, mask: number, moves: number, run?: Run }} State
 */

const DIRECTIONS = /** @type {const} */ ([
  ["up", -1, 0],
  ["right", 0, 1],
  ["down", 1, 0],
  ["left", 0, -1]
]);
const PHASES = 12;

/** @param {Run} run */
const maskOf = (run) => run.echoes.reduce((mask, echo, index) => (echo.collected ? mask | (1 << index) : mask), 0);

/**
 * @param {Run} run
 * @param {{ row: number, col: number, mask: number, moves: number }} at
 */
const keyOf = (run, { row, col, mask, moves }) =>
  (((row * run.labyrinth[0].length + col) << run.echoes.length) + mask) * PHASES + (moves % PHASES);

/**
 * The Move rules of the engine, written again over a compact state. The unit
 * test checks that this model and the engine agree on small Labyrinths.
 *
 * @param {Run} run
 * @returns {(state: State) => State[]}
 */
function modelExpand(run) {
  const open = (/** @type {number} */ row, /** @type {number} */ col) => run.labyrinth[row]?.[col] === 1;
  const full = (1 << run.echoes.length) - 1;
  const period = /** @type {number} */ (run.tidePeriod ?? 2);
  const offset = /** @type {number} */ (run.tideOffset ?? 0);
  return (state) => {
    /** @type {State[]} */
    const out = [];
    for (const [name, dRow, dCol] of DIRECTIONS) {
      const target = { row: state.row + dRow, col: state.col + dCol };
      const wall = !open(target.row, target.col);
      let landing = target;
      const crossing = [...run.echoBridges.map((b) => ({ ...b, on: b.open || (state.mask >> b.echoIndex) & 1 })), ...run.tideDoors.map((d) => ({ ...d, on: Math.floor((state.moves + offset) / period) % 2 === 0 }))]
        .filter((shortcut) => shortcut.on && (shortcut.from.row + shortcut.to.row) / 2 === target.row && (shortcut.from.col + shortcut.to.col) / 2 === target.col)
        .map((shortcut) =>
          shortcut.from.row === state.row && shortcut.from.col === state.col ? shortcut.to : shortcut.to.row === state.row && shortcut.to.col === state.col ? shortcut.from : null
        )
        .find(Boolean);
      if (crossing) {
        landing = crossing;
      } else if (wall) {
        continue;
      } else {
        const windway = run.windways.find(({ source, direction }) => source.row === target.row && source.col === target.col && direction === name);
        if (windway) {
          if (!open(windway.destination.row, windway.destination.col)) continue;
          landing = windway.destination;
        }
      }
      let mask = state.mask;
      const echo = run.echoes.findIndex((e) => e.row === landing.row && e.col === landing.col);
      if (echo >= 0) mask |= 1 << echo;
      const moves = state.moves + 1;
      const next = { row: landing.row, col: landing.col, mask, moves };
      const won = landing.row === run.gate.row && landing.col === run.gate.col && mask === full;
      out.push({ ...next, key: keyOf(run, next), won });
    }
    return out;
  };
}

/**
 * Plays each Move with the real engine instead of the model.
 *
 * @param {Run} run
 * @param {(run: Run, action: { type: "move", direction: string }) => Run} engine
 * @returns {(state: State) => State[]}
 */
function engineExpand(run, engine) {
  return (state) =>
    DIRECTIONS.flatMap(([direction]) => {
      const next = engine(/** @type {Run} */ (state.run), { type: "move", direction });
      if (next.moves === /** @type {Run} */ (state.run).moves) return [];
      const at = { row: next.explorer.row, col: next.explorer.col, mask: maskOf(next), moves: next.moves };
      return [{ ...at, key: keyOf(run, at), won: next.status === "won", run: next }];
    });
}

/**
 * The first reachable state that cannot reach a win, or null.
 *
 * @param {Run} run
 * @param {(run: any, action: any) => Run} [engine] When given, the search plays the real engine.
 * @returns {{ row: number, col: number, mask: number, moves: number } | null}
 */
export function findSoftLock(run, engine) {
  const expand = engine ? engineExpand(run, engine) : modelExpand(run);
  const at = { row: run.explorer.row, col: run.explorer.col, mask: maskOf(run), moves: run.moves };
  /** @type {State} */
  const start = { ...at, key: keyOf(run, at), won: false, ...(engine ? { run } : {}) };
  /** @type {Map<number, State>} */
  const seen = new Map([[start.key, start]]);
  /** @type {Map<number, number[]>} */
  const reverse = new Map();
  /** @type {number[]} */
  const wins = [];
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    for (const next of expand(queue[index])) {
      const back = reverse.get(next.key);
      if (back) back.push(queue[index].key);
      else reverse.set(next.key, [queue[index].key]);
      if (seen.has(next.key)) continue;
      seen.set(next.key, next);
      if (next.won) {
        wins.push(next.key);
        continue;
      }
      queue.push(next);
    }
  }
  const canWin = new Set(wins);
  const stack = [...wins];
  while (stack.length > 0) {
    for (const previous of reverse.get(/** @type {number} */ (stack.pop())) ?? []) {
      if (!canWin.has(previous)) {
        canWin.add(previous);
        stack.push(previous);
      }
    }
  }
  const stuck = [...seen.values()].find((state) => !canWin.has(state.key));
  return stuck ? { row: stuck.row, col: stuck.col, mask: stuck.mask, moves: stuck.moves } : null;
}

// The first Labyrinth number of each revision band, as the golden script reads it.
const FIRST_LABYRINTH = { classic: 1, "echo-hush": 1, windways: 5, "echo-bridges": 9, "tide-doors": 13, "warden-bells": 17 };

/** @param {number} seeds */
export function sweep(seeds) {
  /** @type {Record<string, { boards: number, locks: number }>} */
  const report = {};
  for (let index = 0; index < seeds; index += 1) {
    const revision = SUCCESSOR_REVISIONS[index % SUCCESSOR_REVISIONS.length];
    const family = revision.slice(0, revision.lastIndexOf("-v"));
    const number = FIRST_LABYRINTH[/** @type {keyof typeof FIRST_LABYRINTH} */ (family)] + (Math.floor(index / SUCCESSOR_REVISIONS.length) % 4);
    const run = createRun(`E4-SWEEP-${index}`, { ...offlineReplayConfigFor("trail-scout", number, revision), wardenCount: 0 });
    const row = (report[revision] ??= { boards: 0, locks: 0 });
    row.boards += 1;
    const lock = findSoftLock(run);
    if (lock) {
      row.locks += 1;
      console.error(`soft-lock ${revision} seed E4-SWEEP-${index} at ${lock.row},${lock.col} mask ${lock.mask}`);
    }
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const seeds = Number(process.argv[2] ?? 10000);
  const started = Date.now();
  const report = sweep(seeds);
  const locks = Object.values(report).reduce((sum, { locks }) => sum + locks, 0);
  console.log(JSON.stringify({ seeds, locks, report, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
  process.exit(locks === 0 ? 0 : 1);
}
