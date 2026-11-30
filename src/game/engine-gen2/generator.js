import { createRun } from "./game-session.js";
import { validateRun } from "./validator.js";

/** @typedef {import("./game-session.js").RunConfigInput} RunConfigInput */

/** The first seed and 16 derived seeds (ADR 0073). */
export const MAX_ATTEMPTS = 17;

/**
 * Build a Run that passes the validator. A failed seed retries with the
 * derived seed `<seed>:try:<n>`. After the last try the generator returns the
 * plain fallback Labyrinth: a perfect maze with the Twist "none" and `fallback: true`.
 * The generator marks the Run with the retry number or `fallback`, and a restart reads the mark. The fallback needs no validation and never throws, so a seed never blocks a
 * Run on the client or in a server replay.
 *
 * @param {string} requestedSeed
 * @param {RunConfigInput} input
 */
export function generateRun(requestedSeed, input) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const run = createRun(requestedSeed, { ...input, attempt });
    if (validateRun(run).length === 0) {
      return attempt > 0 ? { ...run, attempt } : run;
    }
  }
  const run = createRun(requestedSeed, {
    ...input,
    fallback: true,
    rules: { ...input.rules, twist: "none" }
  });
  return { ...run, fallback: /** @type {const} */ (true) };
}
