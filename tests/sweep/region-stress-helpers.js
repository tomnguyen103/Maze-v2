import { expect } from "vitest";
import { createRun } from "../../src/game/engine-gen1/game-session.js";
import { getQuestRunRuleset } from "../../src/game/run-ruleset.js";
import { getLabyrinthConfig } from "../../src/questions/quest-levels.js";

// Shared by tests/game-session.test.js (the gate sample) and
// tests/sweep/region-stress.sweep.test.js (the 2,000-seed loops).

const LEVELS = ["bright-start", "trail-scout", "maze-master"];

/**
 * Region stress cases. Seed `index` takes Labyrinth `first + index % 4` and the
 * level `index % 3`, so any multiple of 12 seeds covers every pairing.
 */
export const REGION_STRESS = {
  bridges: {
    title: "creates one Echo Bridge per Echo",
    prefix: "BRIDGE-STRESS",
    first: 9,
    /** @param {ReturnType<typeof createRun>} run @param {string} label */
    verify: (run, label) =>
      expect(run.echoBridges.length, label).toBe(run.echoes.length)
  },
  tideDoors: {
    title: "creates both Tide Doors",
    prefix: "TIDE-STRESS",
    first: 13,
    verify: (/** @type {ReturnType<typeof createRun>} */ run, /** @type {string} */ label) =>
      expect(run.tideDoors, label).toHaveLength(2)
  },
  signalBells: {
    title: "creates both Signal Bells",
    prefix: "BELL-STRESS",
    first: 17,
    verify: (/** @type {ReturnType<typeof createRun>} */ run, /** @type {string} */ label) =>
      expect(run.signalBells, label).toHaveLength(2)
  }
};

/**
 * @param {keyof typeof REGION_STRESS} kind
 * @param {number} seeds how many seeds to create, from index 0
 */
export function stressRegion(kind, seeds) {
  const { prefix, first, verify } = REGION_STRESS[kind];
  for (let index = 0; index < seeds; index += 1) {
    const levelId = LEVELS[index % LEVELS.length];
    const labyrinthNumber = first + (index % 4);
    const run = createRun(`${prefix}-${index}`, {
      ...getLabyrinthConfig(levelId, labyrinthNumber),
      ruleset: getQuestRunRuleset(labyrinthNumber)
    });
    verify(run, `${levelId} seed ${index}`);
  }
}
