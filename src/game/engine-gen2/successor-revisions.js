// A leaf module: it imports nothing from `run-ruleset.js`, so the ruleset
// normalizer can import it without a cycle (ADR 0069).
export const SUCCESSOR_REVISIONS = Object.freeze([
  "classic-v2",
  "echo-hush-v2",
  "windways-v3",
  "echo-bridges-v2",
  "tide-doors-v2",
  "warden-bells-v2"
]);

/** Each current generation 1 revision, mapped to its successor. The PURE mark lets a build drop the map from a chunk that does not use it. */
export const SUCCESSOR_BY_REVISION = /*#__PURE__*/ Object.freeze({
  "classic-v1": "classic-v2",
  "echo-hush-v1": "echo-hush-v2",
  "windways-v1": "windways-v3",
  "windways-v2": "windways-v3",
  "echo-bridges-v1": "echo-bridges-v2",
  "tide-doors-v1": "tide-doors-v2",
  "warden-bells-v1": "warden-bells-v2"
});
