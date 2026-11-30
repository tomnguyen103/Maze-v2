import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { terminalFacts, buildRunReplayTimeline } from "../src/game/run-replay.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import {
  offlineReplayConfigFor,
  verifyOfflineRunReplay,
  verifyRunReplay
} from "../server/run-replay.js";
import {
  CHECKPOINT_EVERY,
  CLASSIC_REVISION,
  FIXTURE_DIR,
  GOLDEN_QUESTION,
  GOLDEN_SPECS,
  PROJECTION_FIELDS,
  formatGoldenLog,
  generateGoldenLogs,
  goldenRuleset,
  hashRunState
} from "../scripts/generate-golden-run-logs.mjs";

/** @typedef {ReturnType<typeof generateGoldenLogs>[number]} Golden */
/** @typedef {import("../src/game/engine-gen1/game-session.js").GameRun} Run */

// The golden logs pin the rules. A rule change turns these tests red on
// purpose: regenerate with `node scripts/generate-golden-run-logs.mjs` and
// read the fixture diff as the rule change.

/** @returns {Golden[]} */
function loadGoldens() {
  return readdirSync(FIXTURE_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => JSON.parse(readFileSync(FIXTURE_DIR + file, "utf8")));
}

const goldens = loadGoldens();

/**
 * @param {Run} run
 * @param {{ at: number, hash: string, fields: string[] }} checkpoint
 * @returns {string | null} The first diverging projection field, or null.
 */
function firstDivergence(run, checkpoint) {
  const actual = hashRunState(run);
  if (actual.hash === checkpoint.hash) return null;
  const index = actual.fields.findIndex((hash, at) => hash !== checkpoint.fields[at]);
  return `action ${checkpoint.at}: projection field "${PROJECTION_FIELDS[index] ?? "unknown"}" diverges`;
}

/** @param {Golden} golden */
function trustedConfig(golden) {
  return golden.logVersion === 1
    ? {
        ...getLabyrinthConfig(golden.levelId, golden.labyrinthNumber),
        ruleset: goldenRuleset(golden.revision, golden.labyrinthNumber)
      }
    : offlineReplayConfigFor(golden.levelId, golden.labyrinthNumber, golden.revision);
}

/**
 * Runs the matching server verifier and returns the Run after each action.
 *
 * @param {Golden} golden
 * @returns {Run[]}
 */
function serverStates(golden) {
  /** @type {Run[]} */
  const states = [];
  /** @param {Run} run @param {{ type: string } | null} action */
  const onStep = (run, action) => {
    if (action) states.push(run);
  };
  const config = trustedConfig(golden);
  if (golden.logVersion === 1) {
    verifyRunReplay(golden.log, { seed: golden.seed, config, questionFor: () => GOLDEN_QUESTION, onStep });
  } else {
    verifyOfflineRunReplay(golden.log, {
      seed: golden.seed,
      config,
      questionForRevision: (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null),
      onStep
    });
  }
  return states;
}

/** @param {Record<string, unknown>} entry */
function deviceAction(entry) {
  const elapsedMs = /** @type {number} */ (entry.elapsedMs);
  switch (entry.type) {
    case "move":
      return { type: "move", direction: entry.direction, elapsedMs };
    case "answer-question":
      return {
        type: "challenge-outcome",
        outcome: (entry.answerId ?? entry.optionId) === GOLDEN_QUESTION.answerId ? "correct" : "wrong",
        elapsedMs
      };
    case "skip-question":
      return { type: "challenge-outcome", outcome: "skip", elapsedMs };
    case "reveal-hint":
      return { type: "hint", elapsedMs };
    default:
      return { type: entry.type, elapsedMs };
  }
}

describe("US-02 golden Run Action Logs", () => {
  it("US-02.1: records at least three logs for every revision, legacy windways-v1 included", () => {
    const revisions = new Set(GOLDEN_SPECS.map((spec) => spec.revision));
    expect([...revisions].sort()).toEqual([
      "classic-v1",
      "echo-bridges-v1",
      "echo-hush-v1",
      "tide-doors-v1",
      "warden-bells-v1",
      "windways-v1",
      "windways-v2"
    ]);
    for (const revision of revisions) {
      expect(goldens.filter((golden) => golden.revision === revision).length).toBeGreaterThanOrEqual(3);
    }
  });

  it("US-02.1: every Signal Bells log holds a ring-bell action", () => {
    const logs = goldens.filter((golden) => golden.revision === "warden-bells-v1");
    expect(logs.length).toBeGreaterThanOrEqual(3);
    for (const golden of logs) {
      expect(golden.log.actions.some((action) => action.type === "ring-bell")).toBe(true);
    }
  });

  it("US-02.2: stores a hash at each tenth action and at the end", () => {
    for (const golden of goldens) {
      const count = golden.log.actions.length;
      const expected = [];
      for (let at = CHECKPOINT_EVERY; at <= count; at += CHECKPOINT_EVERY) expected.push(at);
      if (count % CHECKPOINT_EVERY !== 0) expected.push(count);
      expect(golden.checkpoints.map((checkpoint) => checkpoint.at), golden.name).toEqual(expected);
      expect(["won", "lost"]).toContain(golden.outcome);
    }
    expect(goldens.some((golden) => golden.log.actions.length % CHECKPOINT_EVERY === 0)).toBe(true);
  });

  it.each(goldens.map((golden) => [golden.name, golden]))(
    "US-02.3: %s replays through the engine to every stored hash",
    (_name, golden) => {
      const states = serverStates(golden);
      expect(states).toHaveLength(golden.log.actions.length);
      for (const checkpoint of golden.checkpoints) {
        expect(firstDivergence(states[checkpoint.at - 1], checkpoint)).toBeNull();
      }
    }
  );

  it.each(goldens.map((golden) => [golden.name, golden]))(
    "US-02.4: %s replays on the device to the same hashes as on the server",
    (_name, golden) => {
      const server = serverStates(golden);
      const last = server[server.length - 1];
      const timeline = buildRunReplayTimeline({
        seed: golden.seed,
        questLevelId: golden.levelId,
        labyrinthNumber: golden.labyrinthNumber,
        atlasRegionId: golden.atlasRegionId,
        rulesetRevision: golden.revision,
        replay: {
          version: 1,
          actions: golden.log.actions.map(deviceAction),
          terminal: terminalFacts(last)
        }
      });
      expect(timeline.actionCount).toBe(golden.log.actions.length);
      for (const checkpoint of golden.checkpoints) {
        expect(firstDivergence(timeline.states[checkpoint.at], checkpoint)).toBeNull();
      }
    }
  );

  it("US-02.4: a Trail Twist revision log round-trips through the v2 verifier", () => {
    const twist = goldens.filter((golden) => golden.revision === "echo-bridges-v1");
    expect(twist.length).toBeGreaterThanOrEqual(3);
    for (const golden of twist) {
      expect(golden.logVersion).toBe(2);
      expect(serverStates(golden)).toHaveLength(golden.log.actions.length);
    }
    expect(goldens.filter((golden) => golden.revision === CLASSIC_REVISION).every((golden) => golden.logVersion === 1)).toBe(true);
  });

  it("US-02.3: names the first diverging field when one projection field changes", () => {
    const golden = goldens[0];
    const run = serverStates(golden)[golden.checkpoints[0].at - 1];
    const tampered = { ...run, score: run.score + 1 };
    expect(firstDivergence(tampered, golden.checkpoints[0])).toContain('field "score"');
  });

  it("US-02.5: the generator output matches the committed files", () => {
    const generated = generateGoldenLogs();
    const files = readdirSync(FIXTURE_DIR).filter((file) => file.endsWith(".json")).sort();
    expect(files).toEqual(generated.map((golden) => `${golden.name}.json`).sort());
    for (const golden of generated) {
      expect(formatGoldenLog(golden), golden.name).toBe(
        readFileSync(`${FIXTURE_DIR}${golden.name}.json`, "utf8").replace(/\r\n/g, "\n")
      );
    }
  });
});
