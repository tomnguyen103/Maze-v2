import { twistFamily } from "../twist-family.js";
import { SUCCESSOR_BY_REVISION, SUCCESSOR_REVISIONS } from "./successor-revisions.js";
import { successorRules } from "./successor-rules.js";
import { getDifficultyBand, getLabyrinthConfig } from "../../questions/quest-levels.js";
import { getQuestRunRuleset } from "../run-ruleset.js";

export { SUCCESSOR_BY_REVISION, SUCCESSOR_REVISIONS, twistFamily };

const LABEL_BY_FAMILY = Object.freeze({
  none: "Classic Rules",
  "echo-hush": "Echo Hush",
  windways: "Windways",
  "echo-bridges": "Echo Bridges",
  "tide-doors": "Tide Doors",
  "warden-bells": "Warden Bells"
});

/**
 * The Labyrinth config row of a successor revision. E0d2 keeps the counts of
 * generation 1; E0e changes them. A twisted successor needs a level and must
 * fit the Atlas Region of its Labyrinth, as the normalizer requires. A
 * classic-v2 row fits every Region and uses bright-start when no level is given.
 *
 * @param {string} revision
 * @param {string | undefined} levelId
 * @param {number} labyrinthNumber
 * @returns {import("./game-session.js").RunConfigInput}
 */
export function successorRulesRow(revision, levelId, labyrinthNumber) {
  const rules = successorRules(revision);
  const { twist } = rules;
  if (twist !== "none" && !levelId) {
    throw new Error(`Successor revision "${revision}" needs a level.`);
  }
  if (twist !== "none" && twistFamily(getQuestRunRuleset(labyrinthNumber).revision) !== twist) {
    throw new Error(`Successor revision "${revision}" does not fit Labyrinth ${labyrinthNumber}.`);
  }
  return {
    ruleset: {
      atlasRegionId: getDifficultyBand(labyrinthNumber).id,
      revision,
      label: LABEL_BY_FAMILY[twist]
    },
    rules,
    ...getLabyrinthConfig(levelId || "bright-start", labyrinthNumber)
  };
}
