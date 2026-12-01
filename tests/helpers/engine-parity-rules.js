/**
 * Test-only parity rows for engine generation 2. Each row reproduces one
 * generation 1 revision, so a test can run the same Run on both engines.
 * E0e deletes this file when generation 1 retires.
 */
import { getClassicRunRuleset } from "../../src/game/run-ruleset.js";

/** @typedef {import("../../src/game/engine-gen2/game-session.js").RunRules} RunRules */

const TWIST_BY_REVISION = Object.freeze({
  "classic-v1": "none",
  "echo-hush-v1": "echo-hush",
  "windways-v1": "windways",
  "windways-v2": "windways",
  "echo-bridges-v1": "echo-bridges",
  "tide-doors-v1": "tide-doors",
  "warden-bells-v1": "warden-bells"
});

/**
 * @param {string} revision A generation 1 ruleset revision id.
 * @returns {RunRules}
 */
export function parityRules(revision) {
  const twist = /** @type {Record<string, RunRules["twist"]>} */ (TWIST_BY_REVISION)[revision];
  if (!twist) {
    throw new Error(`No parity rules row for revision "${revision}".`);
  }
  return {
    twist,
    windwayAcceptor: "current",
    twistCounts: { windways: 2, tideDoors: 2, signalBells: 2 },
    huntDistance: 7,
    interceptRadius: 9,
    spawnMinimum: 10
  };
}

/**
 * Adds the parity row to a generation 1 config. Generation 1 defaults a
 * missing ruleset to Classic Rules, so this does the same.
 *
 * @param {Record<string, any> | undefined} gen1Config
 */
export function parityConfig(gen1Config) {
  const ruleset = gen1Config?.ruleset ?? getClassicRunRuleset(1);
  return { ...gen1Config, ruleset, rules: parityRules(ruleset.revision) };
}
