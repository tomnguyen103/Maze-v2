/**
 * Rule 12 values of the successor revisions (E0e, ADR 0069 addendum).
 *
 * A caller passes the Quest Level counts of one Labyrinth. This module adds
 * what the revision and the Difficulty Band set: the rules row, the pulses,
 * and the vitality. `size`, `echoCount` and `wardenCount` stay as given, so
 * they equal the generation 1 row (N-31).
 */

/** Atlas Region ids in Difficulty Band order. A test keeps the list equal to `DIFFICULTY_BANDS`. */
const BAND_IDS = ["foundation", "developing", "capable", "advanced", "mastery"];

/** Warden hunt distance by band. Later bands start the hunt sooner. */
const HUNT_DISTANCE = [8, 7, 7, 6, 6];

/** Count of each Twist piece by band. Later bands hold more pieces. */
const TWIST_COUNT = [2, 2, 3, 3, 4];

/**
 * @param {string} revision
 * @param {string} atlasRegionId
 * @param {{ vitality: number, pulses: number }} base The Quest Level values of the Run.
 */
export function successorConfigRow(revision, atlasRegionId, base) {
  const band = BAND_IDS.indexOf(atlasRegionId);
  if (band < 0) {
    throw new Error(`Unknown Atlas Region ${atlasRegionId}.`);
  }
  const twist = /** @type {import("../twist-family.js").TwistFamily} */ (
    revision === "classic-v2" ? "none" : revision.slice(0, revision.lastIndexOf("-v"))
  );
  const count = TWIST_COUNT[band];
  const huntDistance = HUNT_DISTANCE[band];
  return {
    rules: {
      twist,
      windwayAcceptor: /** @type {"current"} */ ("current"),
      twistCounts: { windways: count, tideDoors: count, signalBells: count },
      huntDistance,
      // Rule 4 (ADR 0072): odd Wardens intercept two tiles past the hunt; a spawn starts beyond that.
      interceptRadius: huntDistance + 2,
      spawnMinimum: huntDistance + 3
    },
    // A twisted revision adds one pulse from the Advanced band.
    pulses: Math.min(5, base.pulses + (twist !== "none" && band >= 3 ? 1 : 0)),
    // Warden Bells adds one vitality from the Advanced band, so a hunt costs less.
    vitality: Math.min(9, base.vitality + (twist === "warden-bells" && band >= 3 ? 1 : 0))
  };
}
