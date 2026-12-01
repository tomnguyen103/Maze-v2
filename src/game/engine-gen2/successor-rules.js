import { SUCCESSOR_REVISIONS } from "./successor-revisions.js";

/** @typedef {import("../twist-family.js").TwistFamily} TwistFamily */

/** The ruleset label of each successor family. */
export const LABEL_BY_FAMILY = Object.freeze({
  none: "Classic Rules",
  "echo-hush": "Echo Hush",
  windways: "Windways",
  "echo-bridges": "Echo Bridges",
  "tide-doors": "Tide Doors",
  "warden-bells": "Warden Bells"
});

/**
 * The generation 2 rules row of a successor revision. E0d2 keeps the counts
 * of generation 1; E0e changes them.
 *
 * @param {string} revision
 */
export function successorRules(revision) {
  if (!SUCCESSOR_REVISIONS.includes(revision)) {
    throw new Error(`Unknown successor revision "${revision}".`);
  }
  return {
    // The id minus its version names the family, as in `twist-family.js`. Importing that table would pull it into the shared quest-rules chunk.
    twist: /** @type {TwistFamily} */ (revision === "classic-v2" ? "none" : revision.slice(0, revision.lastIndexOf("-v"))),
    windwayAcceptor: /** @type {"current"} */ ("current"),
    twistCounts: { windways: 2, tideDoors: 2, signalBells: 2 },
    huntDistance: 7,
    interceptRadius: 9,
    spawnMinimum: 10
  };
}
