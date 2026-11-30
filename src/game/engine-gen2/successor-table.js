import { twistFamily } from "../twist-family.js";
import { getDifficultyBand, getLabyrinthConfig } from "../../questions/quest-levels.js";

/** @typedef {import("../twist-family.js").TwistFamily} TwistFamily */

export { twistFamily };

const LABEL_BY_FAMILY = Object.freeze({
  none: "Classic Rules",
  "echo-hush": "Echo Hush",
  windways: "Windways",
  "echo-bridges": "Echo Bridges",
  "tide-doors": "Tide Doors",
  "warden-bells": "Warden Bells"
});

export const SUCCESSOR_REVISIONS = Object.freeze([
  "classic-v2",
  "echo-hush-v2",
  "windways-v3",
  "echo-bridges-v2",
  "tide-doors-v2",
  "warden-bells-v2"
]);

/** Each current generation 1 revision, mapped to its successor. */
export const SUCCESSOR_BY_REVISION = Object.freeze({
  "classic-v1": "classic-v2",
  "echo-hush-v1": "echo-hush-v2",
  "windways-v1": "windways-v3",
  "windways-v2": "windways-v3",
  "echo-bridges-v1": "echo-bridges-v2",
  "tide-doors-v1": "tide-doors-v2",
  "warden-bells-v1": "warden-bells-v2"
});

/**
 * The Labyrinth config row of a successor revision. E0d2 keeps the counts of
 * generation 1; E0e changes them. A classic-v2 row needs no level.
 *
 * @param {string} revision
 * @param {string | undefined} levelId
 * @param {number} labyrinthNumber
 * @returns {import("./game-session.js").RunConfigInput}
 */
export function successorRulesRow(revision, levelId, labyrinthNumber) {
  if (!SUCCESSOR_REVISIONS.includes(revision)) {
    throw new Error(`Unknown successor revision "${revision}".`);
  }
  const twist = /** @type {TwistFamily} */ (twistFamily(revision));
  if (twist !== "none" && !levelId) {
    throw new Error(`Successor revision "${revision}" needs a level.`);
  }
  return {
    ruleset: {
      atlasRegionId: getDifficultyBand(labyrinthNumber).id,
      revision,
      label: LABEL_BY_FAMILY[twist]
    },
    rules: {
      twist,
      windwayAcceptor: "current",
      twistCounts: { windways: 2, tideDoors: 2, signalBells: 2 },
      huntDistance: 7
    },
    ...getLabyrinthConfig(twist === "none" ? "bright-start" : /** @type {string} */ (levelId), labyrinthNumber)
  };
}
