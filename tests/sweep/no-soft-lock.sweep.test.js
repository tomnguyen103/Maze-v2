import { describe, expect, it } from "vitest";
import {
  getClassicRunRuleset,
  getQuestRunRuleset
} from "../../src/game/run-ruleset.js";
import {
  engineCrossCheck,
  shippedConfigsBySize,
  sweep
} from "./no-soft-lock-helpers.js";

// The exhaustive US-01 cases. `npm run sweep` runs them; the gate runs a
// sample of the same cases in tests/no-soft-lock.test.js.
const SEEDS_PER_SIZE = 300;
// The real engine search keeps the Wardens and plays one seed per configuration.
// With Wardens kept, one tide-doors-v1 pass takes several minutes; more seeds
// belong in the gate sample (tests/no-soft-lock.test.js), which caps the board size.
const ENGINE_SEEDS_PER_CONFIG = 1;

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

describe("US-01 sweep: sampled engine cross-check", () => {
  const revisions = [
    ...shippedConfigsBySize(getQuestRunRuleset),
    ...shippedConfigsBySize(getClassicRunRuleset)
  ];

  it.each([...new Set(revisions.map((group) => group.ruleset.revision))])(
    "the sampled engine cross-check finds no trapped state in %s for every configuration",
    (revision) => {
      const traps = revisions
        .filter((item) => item.ruleset.revision === revision)
        .flatMap((group) => engineCrossCheck(group, group.configs, ENGINE_SEEDS_PER_CONFIG).traps);
      expect(traps).toEqual([]);
    },
    1_800_000
  );
});
