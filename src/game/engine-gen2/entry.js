import { createRun as createGenerationTwoRun } from "./game-session.js";
import { successorRules } from "./successor-rules.js";

export * from "./game-session.js";

/** @typedef {import("./game-session.js").RunConfigInput} RunConfigInput */

/**
 * The client loads this module as generation 2. A caller that knows only the
 * revision gets the rules row of that revision; a caller that passes a row
 * keeps it.
 *
 * @param {string} requestedSeed
 * @param {Omit<RunConfigInput, "rules" | "ruleset"> & {
 *   ruleset?: Omit<RunConfigInput["ruleset"], "label"> & { label?: string },
 *   rules?: RunConfigInput["rules"]
 * }} [input]
 */
export function createRun(requestedSeed, input = {}) {
  const revision = input.ruleset?.revision;
  // The generation 2 normalizer validates the ruleset and the row.
  return createGenerationTwoRun(
    requestedSeed,
    /** @type {RunConfigInput} */ (input.rules || !revision ? input : { ...input, rules: successorRules(revision) })
  );
}
