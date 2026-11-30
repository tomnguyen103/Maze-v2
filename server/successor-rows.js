import { SUCCESSOR_REVISIONS, twistFamily } from "../src/game/engine-gen2/successor-table.js";
import { getDifficultyBand } from "../src/questions/quest-levels.js";
import { getQuestRunRuleset } from "../src/game/run-ruleset.js";

/** One Labyrinth Number for each Atlas Region. */
const REGION_LABYRINTHS = [1, 5, 9, 13, 17];

/**
 * Each successor revision with every Atlas Region it can fit: a classic
 * successor fits all, a twisted one fits the Region of its Twist. This is the
 * `successors` input of `acceptsRevision`.
 */
export const SUCCESSOR_ROWS = Object.freeze(
  SUCCESSOR_REVISIONS.flatMap((revision) =>
    REGION_LABYRINTHS.filter(
      (number) =>
        twistFamily(revision) === "none" ||
        twistFamily(getQuestRunRuleset(number).revision) === twistFamily(revision)
    ).map((number) => ({ atlasRegionId: getDifficultyBand(number).id, revision }))
  )
);
