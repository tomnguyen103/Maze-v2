import { pathToFileURL } from "node:url";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { planWardens } from "../src/game/engine-gen2/game-session.js";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

/**
 * The E3 telegraph sweep (ADR 0072). It plays seeded random legal actions on
 * gen2 Runs: Moves, Pulses, Bell rings, and Challenge answers. It checks:
 *
 * - N-02: after a Move or Pulse, each Warden stands on the tile that the
 *   Warden telegraphed before the action.
 * - N-28 and A-21: a Bell ring, an Echo Hush Echo pickup, and a direct contact
 *   (the Explorer steps onto a Warden tile) move no Warden.
 * - Staleness: after a Move or Pulse, the stored plan equals a fresh plan.
 * - Every Warden of an active or Challenge state carries a `next` tile.
 *
 * Run `node scripts/sweep-e3-telegraph.mjs [runs]`. The default is 10,000
 * Runs. It is not part of `npm run test`. It exits 1 on any mismatch.
 *
 * shortcut: the acted mode is not read, since the plan overwrites `mode` after
 * the step; the staleness check covers the plan instead.
 *
 * @typedef {import("../src/game/engine-gen2/entry.js").GameRun} Run
 */

// The first Labyrinth number of each revision band, as the E4 sweep reads it.
const FIRST_LABYRINTH = { classic: 1, "echo-hush": 1, windways: 5, "echo-bridges": 9, "tide-doors": 13, "warden-bells": 17 };
const LEVELS = ["bright-start", "trail-scout", "maze-master"];
const DIRECTIONS = /** @type {const} */ (["up", "right", "down", "left"]);
const ACTIONS_PER_RUN = 60;
const QUESTION = {
  id: "q-sweep",
  prompt: "Sweep question",
  choices: [
    { id: "a", label: "A" },
    { id: "b", label: "B" }
  ],
  answerId: "a",
  hint: "Hint",
  explanation: "Explanation",
  difficultyBand: "foundation",
  topicId: "t",
  learningObjectiveId: "l"
};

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

/** @param {{ row: number, col: number }} left @param {{ row: number, col: number }} right */
const same = (left, right) => left.row === right.row && left.col === right.col;

/** @param {Run} run @param {() => number} random */
function randomAction(run, random) {
  if (run.status === "challenge") {
    if (!run.challenge?.question) return { type: "provide-question", question: QUESTION };
    return { type: "answer-question", answerId: random() < 0.7 ? "a" : "b" };
  }
  const roll = random();
  if (roll < 0.1) return { type: "pulse" };
  if (roll < 0.2) return { type: "ring-bell" };
  return { type: "move", direction: DIRECTIONS[Math.floor(random() * 4)] };
}

/**
 * @param {number} runs
 * @returns {{ runs: number, actions: number, steps: number, rings: number, mismatches: string[] }}
 */
export function sweep(runs) {
  /** @type {string[]} */
  const mismatches = [];
  let actions = 0;
  let steps = 0;
  let rings = 0;
  for (let index = 0; index < runs; index += 1) {
    const revision = SUCCESSOR_REVISIONS[index % SUCCESSOR_REVISIONS.length];
    const level = LEVELS[Math.floor(index / SUCCESSOR_REVISIONS.length) % LEVELS.length];
    const label = `${revision} ${level} #${index}`;
    const random = mulberry32(index + 1);
    const family = revision.slice(0, revision.lastIndexOf("-v"));
    const number = FIRST_LABYRINTH[/** @type {keyof typeof FIRST_LABYRINTH} */ (family)] + (Math.floor(index / SUCCESSOR_REVISIONS.length) % 4);
    let run = createRun(`E3-SWEEP-${index}`, offlineReplayConfigFor(level, number, revision));
    for (let turn = 0; turn < ACTIONS_PER_RUN && (run.status === "active" || run.status === "challenge"); turn += 1) {
      const before = run;
      const action = /** @type {any} */ (randomAction(before, random));
      run = applyAction(before, action);
      actions += 1;
      const fail = (/** @type {string} */ rule) => mismatches.push(`${label} turn ${turn} ${action.type}: ${rule}`);
      if (run.status !== "active" && run.status !== "challenge") continue;
      if (run.wardensDefeated > run.config.wardenCount + (run.gateWarden ? 1 : 0)) fail("wardensDefeated over bound");
      if (run.wardens.some((warden) => !warden.next)) fail("missing next");
      if (before.status !== "active") continue;
      if (run.events.some((/** @type {any} */ event) => event.type === "warden-contact")) continue; // Rule 9: the Warden goes back to its spawn, not along its Telegraph.
      const spent = run.moves !== before.moves;
      const hushed = run.event.type === "echo-collected" && run.rules.twist === "echo-hush";
      const contact = run.status === "challenge" && (run.event.type === "gate-warden-challenge" || before.wardens.some((warden) => same(warden, run.explorer)));
      const idle = action.type === "ring-bell" || hushed || contact;
      if (action.type === "ring-bell" && run.event.type === "signal-bell-rung") rings += 1;
      if (idle && !before.wardens.every((warden, at) => run.wardens[at] && same(warden, run.wardens[at]))) fail("Warden moved");
      if (!spent || idle) continue;
      if (before.wardens.length !== run.wardens.length) continue;
      steps += before.wardens.length;
      for (const warden of before.wardens) {
        const after = run.wardens.find((candidate) => candidate.id === warden.id);
        if (!after || !same(after, warden.next)) fail(`Warden ${warden.id} left its telegraph`);
      }
      if (JSON.stringify(planWardens(run).wardens) !== JSON.stringify(run.wardens)) fail("stale plan");
    }
  }
  return { runs, actions, steps, rings, mismatches };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const runs = Number(process.argv[2] ?? 10000);
  if (!Number.isInteger(runs) || runs < 1) {
    console.error("Usage: node scripts/sweep-e3-telegraph.mjs [positive whole Run count]");
    process.exit(2);
  }
  const started = performance.now();
  const report = sweep(runs);
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  for (const line of report.mismatches.slice(0, 10)) console.log(line);
  console.log(
    `E3 sweep: ${report.runs} Runs, ${report.actions} actions, ${report.steps} Warden steps, ${report.rings} rings, mismatches ${report.mismatches.length}, ${seconds}s`
  );
  process.exit(report.mismatches.length === 0 ? 0 : 1);
}
