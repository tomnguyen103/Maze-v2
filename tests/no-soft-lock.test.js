import { describe, expect, it } from "vitest";
import { createRun } from "../src/game/engine-gen1/game-session.js";
import { everyReachableTileReachesObjectives } from "../src/game/engine-gen1/helpers.js";
import {
  getClassicRunRuleset,
  getQuestRunRuleset
} from "../src/game/run-ruleset.js";
import {
  getDifficultyBand,
  getLabyrinthConfig
} from "../src/questions/quest-levels.js";
import {
  LABYRINTH_COUNT,
  WINDWAYS_V1,
  engineCrossCheck,
  engineSampleConfigs,
  engineTrap,
  exploreStates,
  shippedConfigsBySize,
  sweep
} from "./sweep/no-soft-lock-helpers.js";
import { ENGINES } from "./helpers/engine-bindings.js";

/** @typedef {ReturnType<typeof createRun>} TestRun */
/** @typedef {[row: number, col: number, mask: number, phase: number]} OracleState */

// Gate sample: 20 seeds per size. The real engine search keeps the Wardens. It
// takes the first configuration per size up to 15 cells and one Gate Warden
// milestone per revision, and plays 1 seed of each.
// `npm run sweep` runs 300 seeds, every configuration and every size
// (tests/sweep/no-soft-lock.sweep.test.js). The whole file runs both engines and stays under 60 s.
const SEEDS_PER_SIZE = 20;
// The real engine search keeps the Wardens and plays this many seeds per configuration.
const ENGINE_SEEDS_PER_CONFIG = 1;

describe("US-01 no trapped Labyrinth", () => {
  const questGroups = shippedConfigsBySize(getQuestRunRuleset);
  const questRevisions = [...new Set(questGroups.map((group) => group.ruleset.revision))];

  describe.each(ENGINES)("$name", (engine) => {
    it.each(questRevisions)(
      "US-01.1/US-01.2: every reachable state of %s reaches the Gate with every Echo",
      (revision) => {
        const groups = questGroups.filter((group) => group.ruleset.revision === revision);
        const { traps, runs } = sweep(groups, SEEDS_PER_SIZE, engine);
        expect(runs).toBe(groups.length * SEEDS_PER_SIZE);
        expect(traps).toEqual([]);
      },
      30_000
    );
  });

  it(
    "US-01.1/US-01.2: every reachable state of classic-v1 reaches the Gate with every Echo",
    () => {
      const groups = shippedConfigsBySize(getClassicRunRuleset);
      const sizes = new Set(groups.map((group) => group.size));
      const { traps } = sweep(groups, SEEDS_PER_SIZE);
      expect([...sizes].sort((a, b) => a - b)).toEqual([11, 13, 15, 17, 19, 21, 23]);
      expect(traps).toEqual([]);
    },
    30_000
  );

  it("US-01.2: the sweep covers every Atlas Region at its shipped sizes", () => {
    for (let labyrinthNumber = 1; labyrinthNumber <= LABYRINTH_COUNT; labyrinthNumber += 1) {
      const band = getDifficultyBand(labyrinthNumber);
      expect(questGroups.some((group) => group.ruleset.atlasRegionId === band.id)).toBe(true);
    }
    expect(questRevisions).toHaveLength(5);
  });

  // windways-v1 is a generation 1 ruleset. Generation 2 has no legacy Windway acceptor (ADR 0071).
  describe.each(ENGINES.slice(0, 1))("$name", ({ createRun, applyAction }) => {
    it("US-01.3: the pinned seed traps under windways-v1 and not under the current ruleset", () => {
      const seed = "WINDWAY-TRAP-7";
      const config = getLabyrinthConfig("bright-start", 5);
      expect(WINDWAYS_V1).not.toBeNull();
      if (!WINDWAYS_V1) throw new Error("windways-v1 must stay known");

      const legacy = createRun(seed, { ...config, ruleset: WINDWAYS_V1 });
      const legacyResult = exploreStates(legacy);
      expect(legacyResult.trap).toEqual([1, 3, 2, 0]);

      // Wardens never change which tiles a Move reaches, so the walk removes them.
      /** @type {TestRun} */
      let walked = { ...legacy, wardens: [] };
      for (const direction of legacyResult.path) {
        walked = applyAction(walked, {
          type: "move",
          direction: /** @type {import("../src/game/engine-gen1/game-session.js").Direction} */ (direction)
        });
      }
      expect(walked.status).toBe("active");
      expect({ row: walked.explorer.row, col: walked.explorer.col }).toEqual({ row: 1, col: 3 });

      const current = createRun(seed, { ...config, ruleset: getQuestRunRuleset(5) });
      expect(exploreStates(current).trap).toBeNull();
    });
  });
});

describe("US-01 shortcut placement check", () => {
  // Row 1: Gate (1,1), passage (1,2), wall (1,3), pocket (1,4).
  const labyrinth = [
    [0, 0, 0, 0, 0, 0],
    [0, 1, 1, 0, 1, 0],
    [0, 0, 0, 0, 0, 0]
  ];
  const start = { row: 1, col: 1 };
  const gate = { row: 1, col: 1 };

  it("US-01.1: accepts the Labyrinth when no crossing leads into the pocket", () => {
    expect(
      everyReachableTileReachesObjectives(labyrinth, start, [gate], [], [])
    ).toBe(true);
  });

  it("US-01.1: rejects a crossing whose far side has no base-graph path to the Gate", () => {
    const shortcut = { from: { row: 1, col: 2 }, to: { row: 1, col: 4 } };
    expect(
      everyReachableTileReachesObjectives(labyrinth, start, [gate], [], [shortcut])
    ).toBe(false);
  });
});

describe("US-01 sampled engine cross-check", () => {
  const revisions = [
    ...shippedConfigsBySize(getQuestRunRuleset),
    ...shippedConfigsBySize(getClassicRunRuleset)
  ];

  describe.each(ENGINES)("$name", (engine) => {
    it.each([...new Set(revisions.map((group) => group.ruleset.revision))])(
      "US-01.1: the sampled engine cross-check finds no trapped state in %s",
      (revision) => {
        const results = engineSampleConfigs(
          revisions.filter((item) => item.ruleset.revision === revision)
        ).map(({ group, configs }) => engineCrossCheck(group, configs, ENGINE_SEEDS_PER_CONFIG, engine));
        expect(results.flatMap((result) => result.traps)).toEqual([]);
        // Each revision ships Gate Warden milestones, so the sample reaches the Challenge branch.
        // A generation 2 Classic Run holds no Question (rule 9), so it never starts a Challenge.
        const challenges = results.reduce((sum, result) => sum + result.challenges, 0);
        if (engine.name === "generation 2" && revision === "classic-v1") expect(challenges).toBe(0);
        else expect(challenges).toBeGreaterThan(0);
      },
      30_000
    );
  });

  // Generation 2 carries only along the Windway direction (ADR 0070), so the
  // legacy trap of windways-v1 does not exist there.
  describe.each(ENGINES.slice(0, 1))("$name", (engine) => {
    it("US-01.3: applyAction traps the pinned seed under windways-v1", () => {
      if (!WINDWAYS_V1) throw new Error("windways-v1 must stay known");
      const run = engine.createRun("WINDWAY-TRAP-7", {
        ...getLabyrinthConfig("bright-start", 5),
        ruleset: WINDWAYS_V1
      });
      expect(engineTrap({ ...run, wardens: [] }, engine).trap).not.toBeNull();
    });
  });

  it("US-01.2: windways-v2 places two Windways on every shipped Developing Labyrinth", () => {
    for (const group of shippedConfigsBySize(getQuestRunRuleset)) {
      if (group.ruleset.revision !== "windways-v2") continue;
      for (const { levelId, labyrinthNumber, config } of group.configs) {
        const run = createRun(`YIELD-${levelId}-${labyrinthNumber}`, {
          ...config,
          ruleset: group.ruleset
        });
        expect(run.windways).toHaveLength(2);
      }
    }
  });
});
