import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  offlineReplayConfigFor,
  verifyOfflineRunReplay,
  verifyRunReplay
} from "../server/run-replay.js";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { successorConfigRow } from "../src/game/engine-gen2/config-rows.js";
import { successorRules } from "../src/game/engine-gen2/successor-rules.js";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { twistFamily } from "../src/game/twist-family.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import {
  FIXTURE_DIR,
  GOLDEN_QUESTION,
  goldenRuleset
} from "../scripts/generate-golden-run-logs.mjs";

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
  it("replays a Daily log on generation 2 to the generation 1 result", () => {
    const golden = loadGolden("classic-v1-1");
    const trusted = (/** @type {string} */ revision) => ({
      seed: golden.seed,
      config: {
        ...getLabyrinthConfig(golden.levelId, golden.labyrinthNumber),
        ruleset: successorRuleset(revision, golden.labyrinthNumber)
      },
      questionFor: () => GOLDEN_QUESTION
    });
    const successor = verifyRunReplay(golden.log, trusted("classic-v2"));
    expect(successor).toEqual(verifyRunReplay(golden.log, trusted("classic-v1")));
  });

  it("replays an offline log on generation 2 to the generation 1 result", () => {
    const golden = loadGolden("echo-hush-v1-1");
    const replay = (/** @type {string} */ revision) =>
      verifyOfflineRunReplay(golden.log, {
        seed: golden.seed,
        config: {
          ...offlineReplayConfigFor(golden.levelId, golden.labyrinthNumber, "classic-v1"),
          ruleset: {
            ...goldenRuleset("echo-hush-v1", golden.labyrinthNumber),
            revision
          }
        },
        questionForRevision: (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null)
      });
    expect(replay("echo-hush-v2")).toEqual(replay("echo-hush-v1"));
  });
});
