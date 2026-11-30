import * as generationOne from "../src/game/engine-gen1/game-session.js";
import * as generationTwo from "../src/game/engine-gen2/game-session.js";
import { QUEST_LEVELS, getLabyrinthConfig } from "../src/questions/quest-levels.js";
import { parityConfig } from "../tests/helpers/engine-parity-rules.js";
import { GOLDEN_QUESTION, goldenRuleset, hashRunState } from "./generate-golden-run-logs.mjs";

/**
 * Differential sweep: plays the same seeded action list on engine generation 1
 * and on generation 2 with the parity rules row, and compares the state hash
 * after every action. It exits 1 on the first mismatch.
 *
 * Not part of `npm run check`. Run `node scripts/engine-differential-sweep.mjs`
 * (10,000 seeds per revision) or pass `--seeds N`. E0e deletes this file.
 */

const MAX_ACTIONS = 400;
/** First Labyrinth Number of the Atlas Region that plays each revision. */
const REVISION_FIRST_LABYRINTH = {
  "classic-v1": 1,
  "echo-hush-v1": 1,
  "windways-v1": 5,
  "windways-v2": 5,
  "echo-bridges-v1": 9,
  "tide-doors-v1": 13,
  "warden-bells-v1": 17
};
const DIRECTIONS = /** @type {const} */ ([
  ["up", -1, 0],
  ["right", 0, 1],
  ["down", 1, 0],
  ["left", 0, -1]
]);

/** @param {string[]} argv */
function seedCount(argv) {
  const at = argv.indexOf("--seeds");
  if (at < 0) return 10_000;
  const count = Number(argv[at + 1]);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error("--seeds needs a positive integer.");
  }
  return count;
}

/** @param {string} text A 32-bit FNV-1a hash, so the PRNG seed comes from the seed string. */
function hashString(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

/** @param {number} seed Mulberry32: a small seeded PRNG that never reads entropy. */
function createRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** @typedef {ReturnType<typeof generationOne.createRun>} Run */

/**
 * First direction of a shortest passage path to the next Echo, else the Gate.
 * It ignores Twist shortcuts, so it is a hint that the random actions mix in.
 *
 * @param {Run} run
 * @returns {string | null}
 */
function guidedDirection(run) {
  const target = run.echoes.find((echo) => !echo.collected) ?? run.gate;
  const width = run.labyrinth[0].length;
  const keyOf = (/** @type {number} */ row, /** @type {number} */ col) => row * width + col;
  /** @type {Map<number, string | null>} */
  const first = new Map([[keyOf(run.explorer.row, run.explorer.col), null]]);
  const queue = [{ row: run.explorer.row, col: run.explorer.col }];
  for (let index = 0; index < queue.length; index += 1) {
    const at = queue[index];
    if (at.row === target.row && at.col === target.col) {
      return first.get(keyOf(at.row, at.col)) ?? null;
    }
    for (const [direction, dRow, dCol] of DIRECTIONS) {
      const row = at.row + dRow;
      const col = at.col + dCol;
      if (run.labyrinth[row]?.[col] !== 1 || first.has(keyOf(row, col))) continue;
      first.set(keyOf(row, col), index === 0 ? direction : first.get(keyOf(at.row, at.col)) ?? null);
      queue.push({ row, col });
    }
  }
  return null;
}

/**
 * @param {Run} run
 * @param {() => number} random
 * @returns {Record<string, unknown>}
 */
function nextAction(run, random) {
  const roll = random();
  if (run.status === "challenge") {
    return { type: "answer-question", answerId: roll < 0.7 ? "a" : "b" };
  }
  if (roll < 0.5) {
    const direction = guidedDirection(run);
    if (direction) return { type: "move", direction };
  }
  if (roll < 0.8) {
    return { type: "move", direction: DIRECTIONS[Math.floor(random() * 4)][0] };
  }
  if (roll < 0.87) return { type: "pulse" };
  if (roll < 0.94) return { type: "ring-bell" };
  return { type: "tick", deltaMs: 50 + Math.floor(random() * 4000) };
}

/** @param {Run} run */
const countBy = (run) => ({
  spent: run.signalBells.filter((bell) => bell.spent).length,
  open: run.echoBridges.filter((bridge) => bridge.open).length,
  doors: run.tideDoors.map((door) => door.open).join(),
  wardens: new Map(run.wardens.map((warden) => [warden.id, `${warden.row},${warden.col}`]))
});

/** @returns {Record<string, number>} */
const emptyCounts = () => ({
  bellRings: 0,
  tideFlips: 0,
  windwayCarries: 0,
  bridgeOpens: 0,
  challengesAnswered: 0,
  echoHushEvents: 0,
  huntMoves: 0,
  won: 0,
  lost: 0
});

/**
 * Adds the branch counts that one action produced, read from the generation 1 states.
 *
 * @param {Record<string, number>} counts
 * @param {Run} before
 * @param {Run} after
 * @param {Record<string, unknown>} action
 */
function tally(counts, before, after, action) {
  const was = countBy(before);
  const now = countBy(after);
  if (action.type === "ring-bell" && now.spent > was.spent) counts.bellRings += 1;
  if (was.doors !== now.doors) counts.tideFlips += 1;
  if (action.type === "move") {
    const distance = Math.abs(after.explorer.row - before.explorer.row) + Math.abs(after.explorer.col - before.explorer.col);
    if (distance > 1 && before.windways.length > 0) counts.windwayCarries += 1;
  }
  if (now.open > was.open) counts.bridgeOpens += 1;
  if (action.type === "answer-question" && before.status === "challenge") counts.challengesAnswered += 1;
  // A tick keeps the last event, so count Echo Hush only when an Echo is newly collected.
  const collected = (/** @type {Run} */ run) => run.echoes.filter((echo) => echo.collected).length;
  if (
    collected(after) > collected(before) &&
    after.event.type === "echo-collected" &&
    after.event.message.includes("Echo Hush")
  ) {
    counts.echoHushEvents += 1;
  }
  for (const warden of after.wardens) {
    if (warden.mode === "hunt" && now.wardens.get(warden.id) !== was.wardens.get(warden.id)) counts.huntMoves += 1;
  }
}

/**
 * @param {string} revision
 * @param {number} index
 */
function configFor(revision, index) {
  const labyrinthNumber = REVISION_FIRST_LABYRINTH[/** @type {keyof typeof REVISION_FIRST_LABYRINTH} */ (revision)] + (index % 4);
  const level = QUEST_LEVELS[index % QUEST_LEVELS.length];
  return {
    ...getLabyrinthConfig(level.id, labyrinthNumber),
    ruleset: goldenRuleset(revision, labyrinthNumber)
  };
}

/**
 * Runs one seed on both engines. Returns the counts, or throws on a mismatch.
 *
 * @param {string} revision
 * @param {number} index
 * @param {Record<string, number>} counts
 */
function playSeed(revision, index, counts) {
  // normalizeSeed keeps 24 characters, so the index comes first and never truncates.
  const seed = `D${index}-${revision}`;
  const config = configFor(revision, index);
  const random = createRandom(hashString(seed));
  let one = generationOne.createRun(seed, config);
  let two = generationTwo.createRun(seed, parityConfig(config));
  const check = (/** @type {number} */ step) => {
    if (hashRunState(one).hash !== hashRunState(two).hash) {
      throw new Error(`Mismatch: revision ${revision}, seed ${seed}, action index ${step}.`);
    }
  };
  check(-1);
  for (let step = 0; step < MAX_ACTIONS && one.status !== "won" && one.status !== "lost"; step += 1) {
    if (one.status === "challenge" && !one.challenge?.question) {
      const provide = { type: "provide-question", question: GOLDEN_QUESTION };
      one = generationOne.applyAction(one, /** @type {any} */ (provide));
      two = generationTwo.applyAction(two, /** @type {any} */ (provide));
      check(step);
    }
    const action = /** @type {any} */ (nextAction(one, random));
    const before = one;
    one = generationOne.applyAction(one, action);
    two = generationTwo.applyAction(two, action);
    check(step);
    tally(counts, before, one, action);
  }
  if (one.status === "won") counts.won += 1;
  if (one.status === "lost") counts.lost += 1;
}

function main() {
  const seeds = seedCount(process.argv.slice(2));
  for (const revision of Object.keys(REVISION_FIRST_LABYRINTH)) {
    const counts = emptyCounts();
    try {
      for (let index = 0; index < seeds; index += 1) playSeed(revision, index, counts);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
    console.log(
      `${revision}: ${seeds} seeds, ` +
        Object.entries(counts).map(([name, value]) => `${name} ${value}`).join(", ")
    );
  }
}

main();
