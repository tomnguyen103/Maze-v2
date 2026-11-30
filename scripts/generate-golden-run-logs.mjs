import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyAction, createRun } from "../src/game/engine-gen1/game-session.js";
import { isWindwaysRevision, normalizeKnownRunRuleset } from "../src/game/run-ruleset.js";
import { getDifficultyBand, getLabyrinthConfig } from "../src/questions/quest-levels.js";

/**
 * Records the golden Run Action Logs under tests/fixtures/golden-run-logs.
 * Run `node scripts/generate-golden-run-logs.mjs` only for a deliberate rule
 * change: the committed logs pin the engine, so a regenerated fixture that
 * differs is a rule change that a reviewer must read.
 *
 * The hash projection lives here and in tests, never in `src/`.
 *
 * @typedef {ReturnType<typeof createRun>} Run
 * @typedef {{ row: number, col: number }} Position
 * @typedef {"correct" | "wrong-once" | "skip-once" | "hint-first" | "defeat"} ChallengePolicy
 * @typedef {{
 *   name: string,
 *   revision: string,
 *   levelId: string,
 *   labyrinthNumber: number,
 *   seed: string,
 *   policy: ChallengePolicy,
 *   bells: number
 * }} GoldenSpec
 * @typedef {{ at: number, hash: string, fields: string[] }} Checkpoint
 * @typedef {Record<string, unknown>} LogEntry
 */

export const FIXTURE_DIR = fileURLToPath(
  new URL("../tests/fixtures/golden-run-logs/", import.meta.url)
);
export const CLASSIC_REVISION = "classic-v1";
export const CHECKPOINT_EVERY = 10;

/** The one trusted Question that every golden Challenge resolves to. */
export const GOLDEN_QUESTION = Object.freeze({
  id: "golden-question",
  prompt: "Which golden answer is right?",
  choices: [
    { id: "a", label: "Right" },
    { id: "b", label: "Wrong" }
  ],
  answerId: "a",
  hint: "Choose the first answer.",
  explanation: "The first answer is right.",
  difficultyBand: "foundation",
  difficultyRank: 1,
  topicId: "golden",
  learningObjectiveId: "golden"
});

// shortcut: one shortest-path policy plays every log, add a policy when a rule family lacks coverage
const BAND_FIRST_LABYRINTH = { foundation: 1, developing: 5, capable: 9, advanced: 13, mastery: 17 };
const REVISION_BAND = {
  [CLASSIC_REVISION]: "foundation",
  "echo-hush-v1": "foundation",
  "windways-v2": "developing",
  "echo-bridges-v1": "capable",
  "tide-doors-v1": "advanced",
  "warden-bells-v1": "mastery",
  "windways-v1": "developing"
};

/** @type {GoldenSpec[]} */
export const GOLDEN_SPECS = Object.entries(REVISION_BAND).flatMap(
  ([revision, band]) => {
    const first = BAND_FIRST_LABYRINTH[/** @type {keyof typeof BAND_FIRST_LABYRINTH} */ (band)];
    const v1 = revision === CLASSIC_REVISION;
    const bells = revision === "warden-bells-v1";
    /** @type {Array<[string, number, ChallengePolicy, number]>} */
    const plays = [
      ["bright-start", first, "correct", bells ? 1 : 0],
      ["trail-scout", first + 1, "wrong-once", bells ? 2 : 0],
      // The last Labyrinth of a band holds a Gate Warden.
      ["maze-master", first + 3, v1 ? "skip-once" : "hint-first", bells ? 1 : 0],
      ...(v1 ? [/** @type {[string, number, ChallengePolicy, number]} */ (["trail-scout", first + 2, "defeat", 0])] : [])
    ];
    return plays.map(([levelId, labyrinthNumber, policy, ringCount], index) => ({
      name: `${revision}-${index + 1}`,
      revision,
      levelId,
      labyrinthNumber,
      seed: `GOLDEN-${revision.toUpperCase()}-${index + 1}`,
      policy,
      bells: ringCount
    }));
  }
);

/** @param {unknown} value @returns {string} */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = /** @type {Record<string, unknown>} */ (value);
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** @param {string} text */
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/**
 * The rule state that a golden hash covers. It leaves out messages, events,
 * the Labyrinth, and Question text, so a harmless refactor keeps the hash.
 *
 * @param {Run} run
 */
export function projectRunState(run) {
  return {
    explorer: { row: run.explorer.row, col: run.explorer.col },
    vitality: run.explorer.vitality,
    maxVitality: run.explorer.maxVitality,
    lastDirection: run.lastDirection,
    revealed: [...run.revealed].sort(),
    pulses: { left: run.pulses, visible: [...run.pulseVisible].sort(), expiresAt: run.pulseExpiresAt },
    echoes: run.echoes.map((echo) => [echo.row, echo.col, echo.collected]),
    wardens: run.wardens.map((warden) => [warden.id, warden.row, warden.col, warden.mode]),
    twist: {
      bridges: run.echoBridges.map((bridge) => bridge.open),
      doors: run.tideDoors.map((door) => door.open),
      bells: run.signalBells.map((bell) => bell.spent)
    },
    gate: { row: run.gate.row, col: run.gate.col, open: run.gate.open, sealed: run.gate.sealed ?? false },
    gateWarden: run.gateWarden ? { id: run.gateWarden.id, defeated: run.gateWarden.defeated } : null,
    windways: run.windways.map((windway) => [
      windway.source.row,
      windway.source.col,
      windway.destination.row,
      windway.destination.col,
      windway.direction
    ]),
    challenge: run.challenge
      ? {
          kind: run.challenge.kind,
          wardenId: run.challenge.wardenId,
          attempt: run.challenge.attempt,
          asked: run.challenge.question !== null,
          hint: run.challenge.hintRevealed,
          feedback: run.challenge.feedback?.kind ?? null
        }
      : null,
    skips: run.freeQuestionSkipAvailable,
    progress: { moves: run.moves, wardensDefeated: run.wardensDefeated },
    score: run.score,
    status: run.status,
    elapsedMs: Math.round(run.elapsedMs)
  };
}

/** The projection field names, in hash order. */
export const PROJECTION_FIELDS = Object.keys(
  projectRunState(createRun("FIELDS", { size: 9, echoCount: 1, wardenCount: 0 }))
);

/**
 * @param {Run} run
 * @returns {{ hash: string, fields: string[] }}
 */
export function hashRunState(run) {
  const projection = /** @type {Record<string, unknown>} */ (projectRunState(run));
  return {
    hash: sha256(canonicalJson(projection)),
    fields: PROJECTION_FIELDS.map((field) => sha256(canonicalJson(projection[field])).slice(0, 8))
  };
}

/** @param {string} revision @param {number} labyrinthNumber */
export function goldenRuleset(revision, labyrinthNumber) {
  const ruleset = normalizeKnownRunRuleset({
    atlasRegionId: getDifficultyBand(labyrinthNumber).id,
    revision
  });
  if (!ruleset) throw new Error(`Golden revision ${revision} is not known.`);
  return ruleset;
}

/** @param {Run} run @param {Position} position */
const isPassage = (run, position) => run.labyrinth[position.row]?.[position.col] === 1;

const STEPS = /** @type {const} */ ([
  ["up", -1, 0],
  ["right", 0, 1],
  ["down", 1, 0],
  ["left", 0, -1]
]);

/**
 * First direction on a shortest Move path from the Explorer to a goal tile.
 * A Windway lands the Explorer on its destination, so the search follows it.
 *
 * @param {Run} run
 * @param {(position: Position) => boolean} isGoal
 */
function firstStepToward(run, isGoal) {
  const width = run.labyrinth[0].length;
  const keyOf = (/** @type {Position} */ { row, col }) => row * width + col;
  const windways = isWindwaysRevision(run.ruleset.revision) ? run.windways : [];
  /** @type {Map<number, string | null>} */
  const first = new Map([[keyOf(run.explorer), null]]);
  /** @type {Position[]} */
  const queue = [{ row: run.explorer.row, col: run.explorer.col }];
  for (let index = 0; index < queue.length; index += 1) {
    const at = queue[index];
    if (index > 0 && isGoal(at)) return first.get(keyOf(at)) ?? null;
    for (const [direction, dRow, dCol] of STEPS) {
      const target = { row: at.row + dRow, col: at.col + dCol };
      if (!isPassage(run, target)) continue;
      const windway = windways.find(({ source }) => keyOf(source) === keyOf(target));
      if (windway && !isPassage(run, windway.destination)) continue;
      const landing = windway?.destination ?? target;
      if (first.has(keyOf(landing))) continue;
      first.set(keyOf(landing), index === 0 ? direction : first.get(keyOf(at)) ?? null);
      queue.push({ row: landing.row, col: landing.col });
    }
  }
  throw new Error(`Golden bot found no path from ${run.explorer.row},${run.explorer.col}.`);
}

/** @param {Run} run @returns {{ row: number, col: number } | undefined} */
const unspentBell = (run) => run.signalBells.find((bell) => !bell.spent);

/**
 * Plays one Run to a terminal state with the deterministic bot and records the
 * Run Action Log with a hash at each tenth action and at the end.
 *
 * @param {GoldenSpec} spec
 */
export function recordGoldenLog(spec) {
  const classic = spec.revision === CLASSIC_REVISION;
  const ruleset = goldenRuleset(spec.revision, spec.labyrinthNumber);
  let run = createRun(spec.seed, { ...getLabyrinthConfig(spec.levelId, spec.labyrinthNumber), ruleset });
  /** @type {LogEntry[]} */
  const actions = [];
  /** @type {Checkpoint[]} */
  const checkpoints = [];
  let decisions = 0;
  let rung = 0;
  let challenges = 0;

  /** @param {Parameters<typeof applyAction>[1]} action */
  const record = (action) => {
    const entry = logEntry(action, classic, Math.round(run.elapsedMs));
    run = applyAction(run, action);
    actions.push(entry);
    if (actions.length % CHECKPOINT_EVERY === 0) {
      checkpoints.push({ at: actions.length, ...hashRunState(run) });
    }
  };
  const provide = () => {
    run = applyAction(run, { type: "provide-question", question: GOLDEN_QUESTION });
  };

  while (run.status === "active" || run.status === "challenge") {
    if (decisions > 4000) throw new Error(`Golden bot did not finish ${spec.name}.`);
    decisions += 1;
    if (run.status === "challenge") {
      const first = challenges === 0;
      challenges += 1;
      answerChallenge(first ? spec.policy : "correct");
      continue;
    }
    // Time passes between actions, so each log holds elapsed values.
    run = applyAction(run, { type: "tick", deltaMs: 250 + (decisions % 4) * 150 });
    if (decisions % 8 === 3 && run.pulses > 0) {
      record({ type: "pulse" });
      continue;
    }
    const bell = rung < spec.bells ? unspentBell(run) : undefined;
    const echoes = run.echoes.filter((echo) => !echo.collected);
    if (bell) {
      const distance = Math.abs(bell.row - run.explorer.row) + Math.abs(bell.col - run.explorer.col);
      if (distance === 1) {
        rung += 1;
        record({ type: "ring-bell" });
        continue;
      }
      const direction = firstStepToward(
        run,
        (at) => Math.abs(bell.row - at.row) + Math.abs(bell.col - at.col) === 1
      );
      record({ type: "move", direction: /** @type {"up" | "right" | "down" | "left"} */ (direction) });
      continue;
    }
    const goals = echoes.length > 0 ? echoes : [run.gate];
    const direction = firstStepToward(run, (at) =>
      goals.some((goal) => goal.row === at.row && goal.col === at.col)
    );
    record({ type: "move", direction: /** @type {"up" | "right" | "down" | "left"} */ (direction) });
  }

  /** @param {ChallengePolicy} policy */
  function answerChallenge(policy) {
    provide();
    if (policy === "hint-first") {
      record({ type: "reveal-hint" });
    } else if (policy === "skip-once") {
      record({ type: "skip-question" });
      provide();
    } else if (policy === "wrong-once" || policy === "defeat") {
      record({ type: "answer-question", answerId: "b" });
      while (policy === "defeat" && run.status === "challenge") {
        provide();
        record({ type: "answer-question", answerId: "b" });
      }
      if (run.status !== "challenge") return;
      provide();
    }
    record({ type: "answer-question", answerId: GOLDEN_QUESTION.answerId });
  }

  if (actions.length % CHECKPOINT_EVERY !== 0) {
    checkpoints.push({ at: actions.length, ...hashRunState(run) });
  }
  return {
    name: spec.name,
    revision: spec.revision,
    levelId: spec.levelId,
    labyrinthNumber: spec.labyrinthNumber,
    atlasRegionId: ruleset.atlasRegionId,
    seed: spec.seed,
    logVersion: classic ? 1 : 2,
    policy: spec.policy,
    outcome: run.status,
    log: { version: classic ? 1 : 2, actions },
    checkpoints
  };
}

/**
 * @param {Parameters<typeof applyAction>[1]} action
 * @param {boolean} classic Run Action Log version 1 names answers, version 2 names revisions
 * @param {number} elapsedMs
 * @returns {LogEntry}
 */
function logEntry(action, classic, elapsedMs) {
  const revision = { questionRevisionId: GOLDEN_QUESTION.id };
  if (action.type === "move") return { type: "move", direction: action.direction, elapsedMs };
  if (action.type === "answer-question") {
    return classic
      ? { type: action.type, answerId: action.answerId, elapsedMs }
      : { type: action.type, ...revision, optionId: action.answerId, elapsedMs };
  }
  if (action.type === "skip-question" || action.type === "reveal-hint") {
    return classic ? { type: action.type, elapsedMs } : { type: action.type, ...revision, elapsedMs };
  }
  return { type: action.type, elapsedMs };
}

export function generateGoldenLogs() {
  return GOLDEN_SPECS.map(recordGoldenLog);
}

/**
 * One action per line keeps the fixtures readable and their diffs small.
 *
 * @param {ReturnType<typeof recordGoldenLog>} golden
 */
export function formatGoldenLog(golden) {
  const { log, checkpoints, ...head } = golden;
  const rows = (/** @type {unknown[]} */ items) =>
    items.map((item) => `      ${JSON.stringify(item)}`).join(",\n");
  const body = JSON.stringify(head, null, 2).slice(0, -2);
  return `${body},\n  "log": {\n    "version": ${log.version},\n    "actions": [\n${rows(log.actions)}\n    ]\n  },\n  "checkpoints": [\n${rows(checkpoints)}\n  ]\n}\n`;
}

function main() {
  mkdirSync(FIXTURE_DIR, { recursive: true });
  const logs = generateGoldenLogs();
  const names = new Set(logs.map((golden) => `${golden.name}.json`));
  for (const file of readdirSync(FIXTURE_DIR)) {
    if (file.endsWith(".json") && !names.has(file)) unlinkSync(resolve(FIXTURE_DIR, file));
  }
  for (const golden of logs) {
    writeFileSync(resolve(FIXTURE_DIR, `${golden.name}.json`), formatGoldenLog(golden));
  }
  console.log(`Wrote ${logs.length} golden Run Action Logs to tests/fixtures/golden-run-logs.`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
