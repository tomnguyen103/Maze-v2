import { getDifficultyBand } from "../questions/quest-levels.js";
import { isRunAccessConfig, lastRunAccessConfig } from "./access-config-cache.js";
import {
  SUCCESSOR_BY_REVISION,
  SUCCESSOR_REVISIONS
} from "./engine-gen2/successor-revisions.js";
import { LABEL_BY_FAMILY, successorRules } from "./engine-gen2/successor-rules.js";

export const CLASSIC_RULESET_REVISION = "classic-v1";

/** @type {Readonly<Record<string, Readonly<{ atlasRegionId: string, revision: string, label: string }>>>} */
const QUEST_RULESETS = Object.freeze({
  foundation: Object.freeze({
    atlasRegionId: "foundation",
    revision: "echo-hush-v1",
    label: "Echo Hush"
  }),
  developing: Object.freeze({
    atlasRegionId: "developing",
    revision: "windways-v2",
    label: "Windways"
  }),
  capable: Object.freeze({
    atlasRegionId: "capable",
    revision: "echo-bridges-v1",
    label: "Echo Bridges"
  }),
  advanced: Object.freeze({
    atlasRegionId: "advanced",
    revision: "tide-doors-v1",
    label: "Tide Doors"
  }),
  mastery: Object.freeze({
    atlasRegionId: "mastery",
    revision: "warden-bells-v1",
    label: "Warden Bells"
  })
});
/**
 * Earlier revisions that new runs no longer start on. Each stays known for
 * replay, Active Run Recovery, Run Records, and shared links (ADR 0053).
 *
 * @type {readonly Readonly<{ atlasRegionId: string, revision: string, label: string }>[]}
 */
const LEGACY_QUEST_RULESETS = Object.freeze([
  Object.freeze({
    atlasRegionId: "developing",
    revision: "windways-v1",
    label: "Windways"
  })
]);
const ATLAS_REGION_IDS = Object.freeze(Object.keys(QUEST_RULESETS));

/**
 * True for each Developing Region Twist revision, current or legacy. The
 * Windways Twist is the Developing Region Twist (ADR 0053).
 *
 * @param {string} revision
 */
export function isWindwaysRevision(revision) {
  return (
    revision === QUEST_RULESETS.developing.revision ||
    LEGACY_QUEST_RULESETS.some(
      (legacy) =>
        legacy.atlasRegionId === "developing" && legacy.revision === revision
    )
  );
}

/** @param {number} labyrinthNumber */
export function getClassicRunRuleset(labyrinthNumber) {
  return {
    atlasRegionId: getDifficultyBand(labyrinthNumber).id,
    revision: CLASSIC_RULESET_REVISION,
    label: "Classic Rules"
  };
}

/**
 * The ruleset of a Daily Run. Version 2 plays on the Classic Rules successor,
 * the same revision that the server replays (N-20).
 *
 * @param {number} labyrinthNumber
 * @param {1 | 2} version
 */
export function dailyRunRuleset(labyrinthNumber, version) {
  const classic = getClassicRunRuleset(labyrinthNumber);
  return version === 2
    ? { ...classic, revision: SUCCESSOR_BY_REVISION[CLASSIC_RULESET_REVISION] }
    : classic;
}

/** @param {number} labyrinthNumber */
export function getQuestRunRuleset(labyrinthNumber) {
  const region = getDifficultyBand(labyrinthNumber).id;
  const ruleset = QUEST_RULESETS[region];
  if (!ruleset) {
    throw new Error("Atlas Region ruleset is unavailable.");
  }
  return { ...ruleset };
}

/**
 * The Offer facts of the last access config read. Offer is on only when the
 * server reports ruleset generation 2 (ADR 0069). A malformed config gives
 * Offer off and no Daily facts.
 *
 * @returns {{ offer: boolean, dailyDate: string | null, dailyVersion: 1 | 2 }}
 */
export function offerFacts() {
  const c = lastRunAccessConfig();
  return isRunAccessConfig(c)
    ? {
        offer: c.rulesetGeneration === 2,
        dailyDate: c.dailyDate,
        dailyVersion: c.dailyVersion
      }
    : { offer: false, dailyDate: null, dailyVersion: 1 };
}

/**
 * The ruleset of a new Run. Offer on and a mapped successor revision select
 * generation 2; every other case stays on generation 1.
 *
 * @param {number} labyrinthNumber
 * @param {Readonly<Record<string, string>> | null} [successorTable]
 */
export function newRunRuleset(labyrinthNumber, successorTable = null) {
  const ruleset = getQuestRunRuleset(labyrinthNumber);
  const successor = offerFacts().offer ? successorTable?.[ruleset.revision] : null;
  return successor ? { ...ruleset, revision: successor } : ruleset;
}

/**
 * Admits the ruleset of a new Run. While Offer is off, a successor revision
 * gives the generation 1 ruleset of the same Labyrinth and `adjusted` true.
 * A Run with a Run ID (a resume) and a generation 1 revision pass. A null
 * ruleset (an invalid identity) throws.
 *
 * @template {{ revision: string }} T
 * @param {T | null} ruleset
 * @param {number} labyrinthNumber
 * @param {string} [runId] the Run ID of a resume; a new Run has none
 * @param {Readonly<Record<string, string>> | null} [successorTable]
 */
export function admitNewRunRuleset(
  ruleset,
  labyrinthNumber,
  runId,
  successorTable = null
) {
  if (!ruleset) {
    throw new Error("Run ruleset identity is invalid.");
  }
  const refused =
    !runId &&
    !offerFacts().offer &&
    Object.values(successorTable ?? {}).includes(ruleset.revision);
  if (!refused) return { ruleset, adjusted: false };
  // A refused successor keeps its Rules choice: Classic Rules stay Classic Rules.
  const classic =
    ruleset.revision === successorTable?.[CLASSIC_RULESET_REVISION];
  return {
    ruleset: classic
      ? getClassicRunRuleset(labyrinthNumber)
      : getQuestRunRuleset(labyrinthNumber),
    adjusted: true
  };
}

/**
 * The Daily contract version for `date`. The Daily does not follow Offer:
 * the remembered version applies to a fresh date with a mapped `classic-v1`.
 * A stale remembered date calls `onStale` only when a refresh can change the
 * version.
 *
 * @param {string} date
 * @param {Readonly<Record<string, string>> | null} [successorTable]
 * @param {() => void} [onStale]
 */
export function dailyVersionFor(date, successorTable = null, onStale) {
  const facts = offerFacts();
  if (!successorTable?.[CLASSIC_RULESET_REVISION]) return 1;
  if (facts.dailyDate === date) return facts.dailyVersion;
  if (facts.dailyDate !== null) onStale?.();
  return 1;
}

/**
 * The revision that a new Run starts on for the same Atlas Region and Rules
 * choice. A legacy Quest revision moves to the current one; Classic Rules and
 * current revisions stay as they are (ADR 0053).
 *
 * @param {Readonly<{ atlasRegionId: string, revision: string, label: string }>} ruleset
 */
export function currentRunRuleset(ruleset) {
  const legacy = LEGACY_QUEST_RULESETS.some(
    (entry) =>
      entry.atlasRegionId === ruleset.atlasRegionId &&
      entry.revision === ruleset.revision
  );
  return legacy ? { ...QUEST_RULESETS[ruleset.atlasRegionId] } : ruleset;
}

/**
 * Missing ruleset identity is legacy Classic Rules. Present identity must
 * describe the exact Atlas Region implied by the Labyrinth Number.
 *
 * @param {unknown} value
 * @param {number} labyrinthNumber
 */
export function normalizeRunRuleset(value, labyrinthNumber) {
  const classic = getClassicRunRuleset(labyrinthNumber);
  if (value === undefined || value === null) {
    return classic;
  }
  const normalized = normalizeKnownRunRuleset(value);
  return normalized?.atlasRegionId === classic.atlasRegionId
    ? normalized
    : null;
}

/** @param {unknown} value */
export function normalizeKnownRunRuleset(value) {
  if (!value || typeof value !== "object") {
    return null;
  }
  const candidate = /** @type {Record<string, unknown>} */ (value);
  if (
    typeof candidate.atlasRegionId !== "string" ||
    !ATLAS_REGION_IDS.includes(candidate.atlasRegionId)
  ) {
    return null;
  }
  if (candidate.revision === CLASSIC_RULESET_REVISION) {
    return {
      atlasRegionId: candidate.atlasRegionId,
      revision: CLASSIC_RULESET_REVISION,
      label: "Classic Rules"
    };
  }
  const quest = QUEST_RULESETS[candidate.atlasRegionId];
  if (SUCCESSOR_REVISIONS.includes(/** @type {string} */ (candidate.revision))) {
    // Classic Rules fit every Region. A twisted successor fits the Region of its family.
    const { twist } = successorRules(/** @type {string} */ (candidate.revision));
    return twist === "none" || quest.revision.startsWith(`${twist}-v`)
      ? {
          atlasRegionId: candidate.atlasRegionId,
          revision: /** @type {string} */ (candidate.revision),
          label: LABEL_BY_FAMILY[twist]
        }
      : null;
  }
  if (quest && candidate.revision === quest.revision) {
    return quest;
  }
  return LEGACY_QUEST_RULESETS.find(
    (legacy) =>
      legacy.atlasRegionId === candidate.atlasRegionId &&
      legacy.revision === candidate.revision
  ) ?? null;
}

/**
 * True when the remembered Daily date differs from `date`, so a Daily start
 * fetches the config once more (plan: The Daily).
 *
 * @param {string} date
 */
export const dailyDateIsStale = (date) => offerFacts().dailyDate !== date;
