/** @typedef {"none" | "echo-hush" | "windways" | "echo-bridges" | "tide-doors" | "warden-bells"} TwistFamily */

/** Twist family of every current and successor revision id. */
const FAMILY_BY_REVISION = Object.freeze({
  "classic-v1": "none",
  "echo-hush-v1": "echo-hush",
  "windways-v1": "windways",
  "windways-v2": "windways",
  "echo-bridges-v1": "echo-bridges",
  "tide-doors-v1": "tide-doors",
  "warden-bells-v1": "warden-bells",
  "classic-v2": "none",
  "echo-hush-v2": "echo-hush",
  "windways-v3": "windways",
  "echo-bridges-v2": "echo-bridges",
  "tide-doors-v2": "tide-doors",
  "warden-bells-v2": "warden-bells"
});

/**
 * @param {string} revision
 * @returns {TwistFamily | null} null for an unknown id
 */
export function twistFamily(revision) {
  return Object.hasOwn(FAMILY_BY_REVISION, revision)
    ? /** @type {TwistFamily} */ (FAMILY_BY_REVISION[/** @type {keyof typeof FAMILY_BY_REVISION} */ (revision)])
    : null;
}
