import { DEFAULT_CONFIG, applyAction as applyCoreAction } from "./game-session.js";
import { successorConfigRow } from "./config-rows.js";
import { generateRun } from "./generator.js";
import { LABEL_BY_FAMILY, successorRules } from "./successor-rules.js";

export { DEFAULT_CONFIG, isCorrectAnswer } from "./game-session.js";

/**
 * @typedef {import("./game-session.js").RunConfigInput} RunConfigInput
 * @typedef {import("./game-session.js").GameRun} GameRun
 */

/**
 * The client loads this module as generation 2. A caller that knows only the
 * revision and the Quest Level counts gets the rules row, the pulses, the
 * vitality, and the label of that revision (rule 12). A caller that passes a
 * rules row keeps it, with its own pulses and vitality; a caller that passes a
 * label keeps it.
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
    return generateRun(requestedSeed, /** @type {RunConfigInput} */ (input));
  }
  const row = input.rules
    ? { rules: input.rules, pulses: input.pulses, vitality: input.vitality }
    : successorConfigRow(revision, ruleset.atlasRegionId, {
        pulses: input.pulses ?? DEFAULT_CONFIG.pulses,
        vitality: input.vitality ?? DEFAULT_CONFIG.vitality
      });
  // The label follows the revision, so a caller row cannot relabel a Run.
  // The generation 2 normalizer validates the ruleset and the row.
  return generateRun(requestedSeed, {
    ...input,
    ruleset: { ...ruleset, label: ruleset.label ?? LABEL_BY_FAMILY[successorRules(revision).twist] },
    ...row
  });
}

/**
 * The core restart reads the marks of the Run, and this wrapper puts them back
 * on the new Run, so a restart keeps the retry number and the fallback.
 *
 * @param {import("./game-session.js").GameRun} run
 * @param {import("./game-session.js").GameAction} action
 */
export function applyAction(run, action) {
  const next = applyCoreAction(run, action);
  return action.type === "restart"
    ? { ...next, ...(run.attempt ? { attempt: run.attempt } : {}), ...(run.fallback ? { fallback: run.fallback } : {}) }
    : next;
}
