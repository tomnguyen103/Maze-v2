import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verifyOfflineRunReplay, verifyRunReplay } from "../server/run-replay.js";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { escapeScore } from "../src/game/engine-gen2/helpers.js";
import { successorConfigRow } from "../src/game/engine-gen2/config-rows.js";
import { successorRules } from "../src/game/engine-gen2/successor-rules.js";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { twistFamily } from "../src/game/twist-family.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import { FIXTURE_DIR, GEN2_GOLDEN_SPECS, goldenConfig } from "../scripts/generate-gen2-golden.mjs";
import { GOLDEN_QUESTION, goldenRuleset } from "../scripts/generate-golden-run-logs.mjs";

// Until PR g2 the Run ruleset normalizer does not know a successor revision, so
// the test builds the successor ruleset from the Classic one.
/** @param {string} revision @param {number} labyrinthNumber */
const successorRuleset = (revision, labyrinthNumber) => ({
  ...goldenRuleset("classic-v1", labyrinthNumber),
  revision
});

/** @param {string} name */
const loadGolden = (name) =>
  JSON.parse(readFileSync(`${FIXTURE_DIR}${name}.json`, "utf8"));

describe("E0c (g) generation 2 entry rules row", () => {
  const config = getLabyrinthConfig("level-1", 1);

  it("adds the rules row of the revision when the caller passes none", () => {
    const run = createRun("SEED-A", {
      ...config,
      ruleset: successorRuleset("echo-hush-v2", 1)
    });
    expect(run.ruleset.revision).toBe("echo-hush-v2");
    expect(run.rules).toEqual(
      successorConfigRow("echo-hush-v2", run.ruleset.atlasRegionId, config).rules
    );
  });

  it("names the same twist family as the twist family table for every successor", () => {
    for (const revision of SUCCESSOR_REVISIONS) {
      expect(successorRules(revision).twist).toBe(twistFamily(revision));
    }
  });

  it("adds the label of the revision when the caller passes none, as Active Run Recovery does", () => {
    const { atlasRegionId } = successorRuleset("tide-doors-v2", 1);
    const run = createRun("SEED-A", {
      ...config,
      ruleset: /** @type {any} */ ({ atlasRegionId, revision: "tide-doors-v2" })
    });
    expect(run.ruleset.label).toBe("Tide Doors");
  });

  it("labels a Run from its revision when the caller row names another family", () => {
    const run = createRun("SEED-A", {
      ...config,
      ruleset: /** @type {any} */ ({ ...successorRuleset("tide-doors-v2", 1), label: undefined }),
      rules: { ...successorRules("classic-v2") }
    });
    expect(run.ruleset.label).toBe("Tide Doors");
  });

  it("keeps a rules row the caller passes", () => {
    const rules = { ...successorRules("classic-v2"), huntDistance: 3 };
    const run = createRun("SEED-A", {
      ...config,
      ruleset: successorRuleset("classic-v2", 1),
      rules
    });
    expect(run.rules.huntDistance).toBe(3);
  });
});

describe("E0c (g) server replay of a successor Run", () => {
  /** @param {string} revision */
  const goldenOf = (revision) => {
    const spec = GEN2_GOLDEN_SPECS.find((entry) => entry.revision === revision);
    return { spec: /** @type {NonNullable<typeof spec>} */ (spec), golden: loadGolden(`gen2-golden-${revision}`) };
  };

  // The golden bot spends one Move per action and collects each Echo. A Wardenless win scores by rule 11: Vitality and par.
  /** @param {{ seed: string, log: { actions: unknown[] } }} golden @param {any} config */
  const wonBy = (golden, config) => ({
    status: "won",
    moves: golden.log.actions.length,
    score: escapeScore(config.vitality, golden.log.actions.length, createRun(golden.seed, config).par),
    echoesCollected: config.echoCount,
    wardensDefeated: 0
  });

  // Generation 2 lays out each Labyrinth by its own rules (ADR 0071), so a generation 1 log cannot replay on it.
  // These tests replay the generation 2 golden log of the revision.
  it("replays a Daily log on generation 2 to a win", () => {
    const { spec, golden } = goldenOf("classic-v2");
    const config = goldenConfig(spec);
    const result = verifyRunReplay(golden.log, { seed: golden.seed, config, questionFor: () => GOLDEN_QUESTION });
    expect(result).toMatchObject(wonBy(golden, config));
  });

  it("replays an offline log on generation 2 to a win", () => {
    const { spec, golden } = goldenOf("echo-hush-v2");
    const config = goldenConfig(spec);
    const replay = verifyOfflineRunReplay({ ...golden.log, version: 2 }, {
      seed: golden.seed,
      config,
      questionForRevision: (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null)
    });
    expect(replay).toMatchObject(wonBy(golden, config));
  });
});
