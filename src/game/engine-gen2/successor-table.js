import { twistFamily } from "../twist-family.js";
import { SUCCESSOR_BY_REVISION, SUCCESSOR_REVISIONS } from "./successor-revisions.js";
import { successorConfigRow } from "./config-rows.js";
import { LABEL_BY_FAMILY, successorRules } from "./successor-rules.js";
import { getDifficultyBand, getLabyrinthConfig } from "../../questions/quest-levels.js";
import { getQuestRunRuleset } from "../run-ruleset.js";

export { SUCCESSOR_BY_REVISION, SUCCESSOR_REVISIONS, twistFamily };

/**
 * The Labyrinth config row of a successor revision (rule 12). Size, echoes and
 * Wardens equal generation 1; the rules, pulses and vitality follow the
 * revision and the band. A twisted successor needs a level and must
 * fit the Atlas Region of its Labyrinth, as the normalizer requires. A
 * classic-v2 row fits every Region and uses bright-start when no level is given.
 *
 * @param {string} revision
 * @param {string | undefined} levelId
 * @param {number} labyrinthNumber
 * @returns {import("./game-session.js").RunConfigInput}
 */
export function successorRulesRow(revision, levelId, labyrinthNumber) {
  const { twist } = successorRules(revision);
  if (twist !== "none" && !levelId) {
    throw new Error(`Successor revision "${revision}" needs a level.`);
  }
  if (twist !== "none" && twistFamily(getQuestRunRuleset(labyrinthNumber).revision) !== twist) {
    throw new Error(`Successor revision "${revision}" does not fit Labyrinth ${labyrinthNumber}.`);
  }
  const atlasRegionId = getDifficultyBand(labyrinthNumber).id;
  const base = getLabyrinthConfig(levelId || "bright-start", labyrinthNumber);
  return {
    ruleset: { atlasRegionId, revision, label: LABEL_BY_FAMILY[twist] },
    ...base,
    ...successorConfigRow(revision, atlasRegionId, base)
  };
}
