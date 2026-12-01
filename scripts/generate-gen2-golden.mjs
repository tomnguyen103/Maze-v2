import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";
import { GOLDEN_QUESTION, hashRunState } from "./generate-golden-run-logs.mjs";

export { GOLDEN_QUESTION };

/**
 * Records one golden Run Action Log per generation 2 revision under
 * tests/fixtures/gen2-golden-<revision>[-wardens].json, and the manifest of log ids and
 * final state hashes. Run `node scripts/generate-gen2-golden.mjs` only for a
 * deliberate rule change. `scripts/check-gen2-golden-allowlist.mjs` fails a
 * changed hash unless the allowlist names its id and the new hash. Since slice Z1
 * the manifest holds `frozen: true`, so a later rule change needs a new successor revision.
 *
 * @typedef {ReturnType<typeof createRun>} Run
 * @typedef {{ id: string, revision: string, levelId: string, labyrinthNumber: number, seed: string, wardens?: boolean }} Gen2GoldenSpec
 */

export const FIXTURE_DIR = fileURLToPath(new URL("../tests/fixtures/", import.meta.url));
export const MANIFEST_FILE = "gen2-golden-manifest.json";
export const ALLOWLIST_FILE = "gen2-golden-allowlist.json";

// shortcut: one Wardenless shortest-path play per revision, add a Challenge play when E6 changes Wardens
const FIRST_LABYRINTH = { foundation: 1, developing: 5, capable: 9, advanced: 13, mastery: 17 };
const BAND_OF = {
  "classic-v2": "foundation",
  "echo-hush-v2": "foundation",
  "windways-v3": "developing",
  "echo-bridges-v2": "capable",
  "tide-doors-v2": "advanced",
  "warden-bells-v2": "mastery"
};

/** @param {string} revision */
const labyrinthNumberOf = (revision) =>
  FIRST_LABYRINTH[/** @type {keyof typeof FIRST_LABYRINTH} */ (BAND_OF[/** @type {keyof typeof BAND_OF} */ (revision)])] + 1;

/**
 * A Warden seed other than `G2W-<REVISION>`. The first seed of a revision gives no Warden contact that the bot survives
 * with a Challenge. Classic holds no Question, so its log shows a contact as lost Vitality and holds no answer.
 * @type {Record<string, string>}
 */
const WARDEN_SEEDS = { "classic-v2": "G2W-CLASSIC-V2-2" };

/** @type {Gen2GoldenSpec[]} */
export const GEN2_GOLDEN_SPECS = [false, true].flatMap((wardens) =>
  SUCCESSOR_REVISIONS.map((revision) => ({
    id: `gen2-${revision}${wardens ? "-wardens" : ""}`,
    revision,
    levelId: "trail-scout",
    labyrinthNumber: labyrinthNumberOf(revision),
    seed: wardens ? (WARDEN_SEEDS[revision] ?? `G2W-${revision.toUpperCase()}`) : `G2-${revision.toUpperCase()}`,
    wardens
  }))
);

/** @param {Gen2GoldenSpec} spec */
export const fixtureName = (spec) => `gen2-golden-${spec.revision}${spec.wardens ? "-wardens" : ""}.json`;

/** @param {Gen2GoldenSpec} spec */
export function goldenConfig(spec) {
  const config = offlineReplayConfigFor(spec.levelId, spec.labyrinthNumber, spec.revision);
  // A Wardenless row keeps the log free of Questions.
  return spec.wardens ? config : { ...config, wardenCount: 0 };
}

const STEPS = /** @type {const} */ ([
  ["up", -1, 0],
  ["right", 0, 1],
  ["down", 1, 0],
  ["left", 0, -1]
]);

/**
 * The first direction on a shortest path to a goal. A Windway lands the
 * Explorer on its destination, so the search follows it.
 *
 * @param {Run} run
 * @param {{ row: number, col: number }[]} goals
 */
function firstStep(run, goals) {
  const key = (/** @type {{ row: number, col: number }} */ { row, col }) => `${row},${col}`;
  const open = (/** @type {{ row: number, col: number }} */ at) => run.labyrinth[at.row]?.[at.col] === 1;
  /** @type {Map<string, string | null>} */
  const first = new Map([[key(run.explorer), null]]);
  const queue = [{ row: run.explorer.row, col: run.explorer.col }];
  for (let index = 0; index < queue.length; index += 1) {
    const at = queue[index];
    if (index > 0 && goals.some((goal) => key(goal) === key(at))) return first.get(key(at)) ?? null;
    for (const [direction, dRow, dCol] of STEPS) {
      const target = { row: at.row + dRow, col: at.col + dCol };
      if (!open(target)) continue;
      const windway = run.windways.find(({ source, direction: wind }) => wind === direction && key(source) === key(target));
      if (windway && !open(windway.destination)) continue;
      const landing = windway?.destination ?? target;
      if (first.has(key(landing))) continue;
      first.set(key(landing), index === 0 ? direction : first.get(key(at)) ?? null);
      queue.push({ row: landing.row, col: landing.col });
    }
  }
  throw new Error(`No path from ${key(run.explorer)}.`);
}

/**
 * Plays one Run to a win and records its Run Action Log and final state hash.
 *
 * @param {Gen2GoldenSpec} spec
 * @param {ReturnType<typeof goldenConfig>} [config] Defaults to the Wardenless golden row.
 */
export function recordGen2Golden(spec, config = goldenConfig(spec)) {
  let run = createRun(spec.seed, config);
  const actions = [];
  while (run.status === "active" || run.status === "challenge") {
    if (actions.length > 2000) throw new Error(`Golden bot did not finish ${spec.id}.`);
    if (run.status === "challenge") {
      run = applyAction(run, { type: "provide-question", question: GOLDEN_QUESTION });
      actions.push({ type: "answer-question", answerId: GOLDEN_QUESTION.answerId, elapsedMs: Math.round(run.elapsedMs) });
      run = applyAction(run, { type: "answer-question", answerId: GOLDEN_QUESTION.answerId });
      continue;
    }
    const echoes = run.echoes.filter((echo) => !echo.collected);
    const direction = /** @type {"up" | "right" | "down" | "left"} */ (
      firstStep(run, echoes.length > 0 ? echoes : [run.gate])
    );
    run = applyAction(run, { type: "tick", deltaMs: 250 });
    actions.push({ type: "move", direction, elapsedMs: Math.round(run.elapsedMs) });
    run = applyAction(run, { type: "move", direction });
  }
  if (run.status !== "won") throw new Error(`Golden bot lost ${spec.id}.`);
  return { ...spec, log: { version: 1, actions }, hash: hashRunState(run).hash };
}

/** @param {unknown} value */
const formatJson = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Writes the fixtures and the manifest. The allowlist is never touched. */
export function writeGen2Goldens() {
  mkdirSync(FIXTURE_DIR, { recursive: true });
  const goldens = GEN2_GOLDEN_SPECS.map((spec) => recordGen2Golden(spec));
  for (const golden of goldens) {
    writeFileSync(`${FIXTURE_DIR}${fixtureName(golden)}`, formatJson(golden));
  }
  writeFileSync(
    `${FIXTURE_DIR}${MANIFEST_FILE}`,
    formatJson({ frozen: true, logs: goldens.map(({ id, hash }) => ({ id, hash })) })
  );
  return goldens;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeGen2Goldens();
}
