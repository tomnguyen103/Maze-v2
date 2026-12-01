import { createRun } from "./engine-handle.js";
import { getBundledQuestion } from "../questions/question-bank.js";

export const FIRST_LIGHT_SEED = "FIRST-LIGHT-56";

const FIRST_LIGHT_STORAGE_KEY = "echo-maze:first-light:v1";
const FIRST_LIGHT_CONFIG = Object.freeze({
  size: 7,
  echoCount: 1,
  wardenCount: 1,
  vitality: 3,
  pulses: 1
});

/**
 * The successor row of Offer on (rule 13, ADR 0077): a 7 by 7 board, the Question flag, and a seed
 * the generator accepts on the first try. The rules equal the `foundation` row of `config-rows.js`.
 * The Question seed stays `FIRST_LIGHT_SEED`.
 */
export const FIRST_LIGHT_SUCCESSOR_ROW = Object.freeze({
  seed: "FIRST-LIGHT-56-8",
  ruleset: Object.freeze({ atlasRegionId: "foundation", revision: "classic-v2", label: "Classic Rules" }),
  rules: Object.freeze({
    twist: "none",
    windwayAcceptor: "current",
    twistCounts: Object.freeze({ windways: 2, tideDoors: 2, signalBells: 2 }),
    huntDistance: 8,
    interceptRadius: 10,
    spawnMinimum: 11,
    questions: true
  })
});

/**
 * @typedef {{
 *   getItem(key: string): string | null,
 *   setItem(key: string, value: string): void
 * }} FirstLightStorage
 */

/**
 * @param {FirstLightStorage | undefined} storage
 * @returns {FirstLightStorage | null}
 */
function resolveStorage(storage) {
  if (storage) {
    return storage;
  }
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Offer off gives the generation 1 Run. Offer on gives the successor row (N-07). The caller passes the Offer fact.
 *
 * @param {{ offer?: boolean }} [options]
 */
export function createFirstLightRun({ offer = false } = {}) {
  const { seed, ruleset, rules } = FIRST_LIGHT_SUCCESSOR_ROW;
  return offer
    // The handle types the generation 1 config; a generation 2 config adds the rules row.
    ? createRun(seed, /** @type {Parameters<typeof createRun>[1]} */ ({ ...FIRST_LIGHT_CONFIG, ruleset, rules }))
    : createRun(FIRST_LIGHT_SEED, FIRST_LIGHT_CONFIG);
}

/**
 * @param {{ wardenId: number, attempt: number } | null} challenge
 */
export function getFirstLightQuestion(challenge) {
  if (!challenge) {
    throw new Error("First Light needs an active Warden challenge.");
  }
  return getBundledQuestion({
    levelId: "bright-start",
    seed: FIRST_LIGHT_SEED,
    wardenId: challenge.wardenId,
    attempt: challenge.attempt,
    labyrinthNumber: 1,
    questionOrdinal: challenge.attempt + 1
  });
}

/**
 * @param {FirstLightStorage} [storage]
 */
export function shouldOfferFirstLight(storage) {
  const target = resolveStorage(storage);
  if (!target) {
    return true;
  }
  try {
    return target.getItem(FIRST_LIGHT_STORAGE_KEY) !== "seen";
  } catch {
    return true;
  }
}

/**
 * @param {FirstLightStorage} [storage]
 */
export function markFirstLightSeen(storage) {
  const target = resolveStorage(storage);
  if (!target) {
    return false;
  }
  try {
    target.setItem(FIRST_LIGHT_STORAGE_KEY, "seen");
    return true;
  } catch {
    return false;
  }
}
