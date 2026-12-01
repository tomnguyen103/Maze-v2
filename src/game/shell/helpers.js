import {
  QUEST_LABYRINTH_COUNT,
  getDifficultyBand
} from "../../questions/quest-levels.js";
import {
  getClassicRunRuleset,
  normalizeRunRuleset
} from "../run-ruleset.js";
import { twistFamily } from "../twist-family.js";
import { linkSeed } from "../engine-gen1/helpers.js";

/** @param {unknown} error */
export function errorStatus(error) {
  return error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : 0;
}

/** @param {number} elapsedMs */
export function formatTime(elapsedMs) {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

export function createSeed() {
  const first = ["ASH", "CINDER", "EMBER", "LANTERN", "MOSS", "RUNE", "STONE"];
  const second = ["CHOIR", "HOLLOW", "KEEP", "PASSAGE", "VAULT", "WATCH"];
  const bytes = new Uint16Array(3);
  crypto.getRandomValues(bytes);
  return `${first[bytes[0] % first.length]}-${second[bytes[1] % second.length]}-${String(bytes[2] % 100).padStart(2, "0")}`;
}

/** @param {{ labyrinth: (string | number)[][] }} gameRun */
export function labyrinthFingerprint(gameRun) {
  return gameRun.labyrinth.map((row) => row.join("")).join("/");
}

/** @param {string} [href] */
export function seedFromLocation(href = window.location.href) {
  return new URL(href).searchParams.get("seed");
}

/** @param {string} [href] */
export function hasInvalidSharedParameters(href = window.location.href) {
  const url = new URL(href);
  const seed = url.searchParams.get("seed");
  const levelId = url.searchParams.get("level");
  const labyrinthNumber = Number(url.searchParams.get("labyrinth"));
  const ruleset = rulesetFromLocation(labyrinthNumber, href);
  const hasRegion = url.searchParams.has("region");
  const hasRules = url.searchParams.has("rules");
  return (
    !seed ||
    linkSeed(seed) !== seed ||
    !["bright-start", "trail-scout", "maze-master"].includes(levelId ?? "") ||
    !Number.isInteger(labyrinthNumber) ||
    labyrinthNumber < 1 ||
    labyrinthNumber > QUEST_LABYRINTH_COUNT ||
    hasRegion !== hasRules ||
    (hasRegion && ruleset === null)
  );
}

/**
 * @param {number} labyrinthNumber
 * @param {string} [href]
 */
export function rulesetFromLocation(
  labyrinthNumber,
  href = window.location.href
) {
  if (
    !Number.isInteger(labyrinthNumber) ||
    labyrinthNumber < 1 ||
    labyrinthNumber > QUEST_LABYRINTH_COUNT
  ) {
    return null;
  }
  const url = new URL(href);
  const atlasRegionId = url.searchParams.get("region");
  const revision = url.searchParams.get("rules");
  if (atlasRegionId === null && revision === null) {
    return getClassicRunRuleset(labyrinthNumber);
  }
  if (!atlasRegionId || !revision) {
    return null;
  }
  return normalizeRunRuleset({ atlasRegionId, revision }, labyrinthNumber);
}

/**
 * @param {{ atlasRegionId?: string, rulesetRevision?: string }} locator
 */
export function rulesetIdentityFromLocator(locator) {
  return locator.atlasRegionId === undefined &&
    locator.rulesetRevision === undefined
    ? undefined
    : {
        atlasRegionId: locator.atlasRegionId,
        revision: locator.rulesetRevision
      };
}

/**
 * @param {{ revision: string, label: string }} ruleset
 * @param {number} labyrinthNumber
 */
export function formatRunRulesetLabel(ruleset, labyrinthNumber) {
  const region = getDifficultyBand(labyrinthNumber);
  return twistFamily(ruleset.revision) === "none"
    ? `Atlas Region: ${region.label} · Classic Rules`
    : `Atlas Region: ${region.label} · Trail Twist: ${ruleset.label}`;
}

/** @param {string} [href] */
export function levelFromLocation(href = window.location.href) {
  return new URL(href).searchParams.get("level") ?? "trail-scout";
}

/** @param {string} [href] */
export function labyrinthFromLocation(href = window.location.href) {
  const rawValue = new URL(href).searchParams.get("labyrinth");
  if (rawValue === null) {
    return null;
  }
  const labyrinthNumber = Number(rawValue);
  return Number.isInteger(labyrinthNumber) &&
    labyrinthNumber >= 1 &&
    labyrinthNumber <= QUEST_LABYRINTH_COUNT
    ? labyrinthNumber
    : null;
}

/** @param {"patrol" | "hunt" | "intercept" | "lured" | "cleared"} mode */
export function wardenModeLabel(mode) {
  return {
    cleared: "Path clear",
    lured: "Lured to Bell",
    intercept: "Intercept active",
    hunt: "Hunt active",
    patrol: "Patrol"
  }[mode];
}

/**
 * @template {{ outcome: string }} T
 * @param {T[]} records
 * @returns {T | null}
 */
export function bestEscape(records) {
  return records.find((record) => record.outcome === "escaped") ?? null;
}

/** @param {EventTarget | null} target */
export function isNativeControl(target) {
  return (
    target instanceof HTMLElement &&
    Boolean(
      target.closest(
        "a, button, input, textarea, select, summary, [role='button'], [contenteditable='true']"
      )
    )
  );
}

/**
 * @template {Element} T
 * @param {string} id
 * @param {new () => T} type
 * @param {Document} [doc]
 * @returns {T}
 */
export function requiredElement(id, type, doc = document) {
  const element = doc.getElementById(id);
  if (!element || !(element instanceof type)) {
    throw new Error(`Missing required element #${id}`);
  }
  return element;
}

/** @param {number} count */
export function echoesRemain(count) {
  return `${count} ${count === 1 ? "Echo remains" : "Echoes remain"}.`;
}

/**
 * Rule 14: a generation 2 action reports each event in order. Generation 1 reports one.
 * @param {{ event: { message: string }, events?: { message: string }[] }} run
 */
export const runEventMessage = (run) => (run.events ?? [run.event]).map((event) => event.message).join(" ");

/**
 * Removes Quest point reward copy when showing an event inside First Light.
 * @param {string} message
 * @param {boolean} activeFirstLight
 */
export function formatShellEventMessage(message, activeFirstLight) {
  return activeFirstLight
    ? message.replace(/\s+You earned [^.]+\.$/, "")
    : message;
}
