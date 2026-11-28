import { describe, expect, it } from "vitest";
import { createRun } from "../../src/game/game-session.js";
import {
  getClassicRunRuleset,
  getQuestRunRuleset
} from "../../src/game/run-ruleset.js";
import {
  engineTrap,
  shippedConfigsBySize,
  sweep
} from "./no-soft-lock-helpers.js";

// The exhaustive US-01 cases. `npm run sweep` runs them; the gate runs a
// sample of the same cases in tests/no-soft-lock.test.js.
const SEEDS_PER_SIZE = 300;

describe("US-01 sweep: no trapped Labyrinth", () => {
  const questGroups = shippedConfigsBySize(getQuestRunRuleset);
  const questRevisions = [...new Set(questGroups.map((group) => group.ruleset.revision))];

  it.each(questRevisions)(
    "every reachable state of %s reaches the Gate with every Echo",
    (revision) => {
      const groups = questGroups.filter((group) => group.ruleset.revision === revision);
      const { traps, runs } = sweep(groups, SEEDS_PER_SIZE);
      expect(runs).toBe(groups.length * SEEDS_PER_SIZE);
      expect(traps).toEqual([]);
    },
    300_000
  );

  it(
    "every reachable state of classic-v1 reaches the Gate with every Echo",
    () => {
      const { traps } = sweep(shippedConfigsBySize(getClassicRunRuleset), SEEDS_PER_SIZE);
      expect(traps).toEqual([]);
    },
    300_000
  );
});

describe("US-01 sweep: real engine cross-check", () => {
  const revisions = [
    ...shippedConfigsBySize(getQuestRunRuleset),
    ...shippedConfigsBySize(getClassicRunRuleset)
  ];

  it.each([...new Set(revisions.map((group) => group.ruleset.revision))])(
    "applyAction leaves no trapped state in %s for every configuration",
    (revision) => {
      /** @type {string[]} */
      const traps = [];
      for (const group of revisions.filter((item) => item.ruleset.revision === revision)) {
        for (const { levelId, labyrinthNumber, config } of group.configs) {
          const seed = `ENGINE-${levelId}-${labyrinthNumber}`;
          const run = createRun(seed, { ...config, ruleset: group.ruleset });
          const result = engineTrap({ ...run, wardens: [] });
          expect(result.won).toBe(true);
          if (result.trap) traps.push(`${revision} size ${group.size} seed ${seed} ${result.trap}`);
        }
      }
      expect(traps).toEqual([]);
    },
    600_000
  );
});
