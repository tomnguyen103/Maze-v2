import { createRun as createGenerationTwoRun } from "./game-session.js";
import { LABEL_BY_FAMILY, successorRules } from "./successor-rules.js";

export * from "./game-session.js";

/** @typedef {import("./game-session.js").RunConfigInput} RunConfigInput */

/**
 * The client loads this module as generation 2. A caller that knows only the
 * revision gets the rules row and the label of that revision; a caller that
 * passes a row or a label keeps it.
 *
 * @param {string} requestedSeed
 * @param {Omit<RunConfigInput, "rules" | "ruleset"> & {
 *   ruleset?: Omit<RunConfigInput["ruleset"], "label"> & { label?: string },
 *   rules?: RunConfigInput["rules"]
 * }} [input]
 */
export function createRun(requestedSeed, input = {}) {
  const { ruleset } = input;
  const revision = ruleset?.revision;
  if (!revision) {
    // The generation 2 normalizer refuses a config with no ruleset.
    return createGenerationTwoRun(requestedSeed, /** @type {RunConfigInput} */ (input));
  }
  const rules = input.rules ?? successorRules(revision);
  // The label follows the revision, so a caller row cannot relabel a Run.
  // The generation 2 normalizer validates the ruleset and the row.
  return createGenerationTwoRun(requestedSeed, {
    ...input,
    ruleset: { ...ruleset, label: ruleset.label ?? LABEL_BY_FAMILY[successorRules(revision).twist] },
    rules
  });
}
