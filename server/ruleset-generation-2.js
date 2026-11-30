const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @typedef {object} RulesetGeneration2Config
 * @property {string | null} from UTC date Accept opens, or null for off
 * @property {boolean} offerOff true when OFFER is `off`
 * @property {string | null} dailyFrom UTC date Daily version 2 starts, or null
 */

/** @typedef {"on" | "off" | "unknown"} GateState */

/**
 * Strict UTC `YYYY-MM-DD`. The round trip rejects `2026-02-30`.
 *
 * @param {unknown} value
 * @returns {value is string}
 */
function isUtcDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Reads the three ADR 0069 variables. Call it once per server instance: each
 * call logs one warning per invalid variable.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {{ logger?: { warn: (fields: object, message: string) => void } }} [options]
 * @returns {RulesetGeneration2Config}
 */
export function loadRulesetGeneration2Config(env = process.env, { logger } = {}) {
  /** @param {string} name */
  const readDate = (name) => {
    const raw = env[name];
    if (raw === undefined || raw === "") return null;
    if (isUtcDate(raw)) return raw;
    logger?.warn({ variable: name }, `${name} is not a UTC date YYYY-MM-DD, so it is off.`);
    return null;
  };
  const from = readDate("RULESET_GENERATION_2_FROM");
  const dailyFrom = readDate("RULESET_GENERATION_2_DAILY_FROM");
  // The rollback switch must not fail on case or stray spaces (`OFF`, ` off`).
  const offer = env.RULESET_GENERATION_2_OFFER?.trim().toLowerCase();
  const offerOff = offer === "off";
  if (offer !== undefined && offer !== "" && !offerOff) {
    logger?.warn(
      { variable: "RULESET_GENERATION_2_OFFER" },
      "RULESET_GENERATION_2_OFFER accepts only `off`, so it is unset."
    );
  }
  return { from, offerOff, dailyFrom };
}

/**
 * The Daily version of a UTC date. Pure: it reads no instance state.
 *
 * @param {string} dateString UTC `YYYY-MM-DD`
 * @param {Pick<RulesetGeneration2Config, "dailyFrom">} config
 * @returns {1 | 2}
 */
export function dailyVersion(dateString, config) {
  if (!isUtcDate(dateString)) {
    throw new TypeError("Daily date must be a UTC date YYYY-MM-DD.");
  }
  return config.dailyFrom !== null && dateString >= config.dailyFrom ? 2 : 1;
}

/**
 * Accept and Offer, evaluated in ADR 0069 order. Each step stops at the first
 * "no", so with FROM unset or not reached the start check never runs.
 *
 * @param {{
 *   config: RulesetGeneration2Config,
 *   startCheck: { read: () => Promise<"present" | "absent" | "unknown"> },
 *   now?: () => Date
 * }} options
 */
export function createRulesetGeneration2Gate({ config, startCheck, now = () => new Date() }) {
  /** @returns {Promise<GateState>} */
  async function accept() {
    if (config.from === null) return "off";
    if (now().toISOString().slice(0, 10) < config.from) return "off";
    const result = await startCheck.read();
    if (result === "present") return "on";
    return result === "absent" ? "off" : "unknown";
  }

  /** @returns {Promise<GateState>} */
  async function offer() {
    if (config.offerOff) return "off";
    return accept();
  }

  return { accept, offer };
}

/**
 * Decides whether the server takes a Score Entry or Run with this revision.
 * A generation 1 revision returns before any Accept read.
 *
 * @param {string} revision
 * @param {string} regionId Atlas Region of the Labyrinth
 * @param {{
 *   accept: () => Promise<GateState>,
 *   successors: ReadonlyArray<{ atlasRegionId: string, revision: string }>
 * }} context
 * @returns {Promise<"accept" | "refuse" | "retry">}
 */
export async function acceptsRevision(revision, regionId, { accept, successors }) {
  const rows = successors.filter((row) => row.revision === revision);
  if (rows.length === 0) return "accept";
  if (!rows.some((row) => row.atlasRegionId === regionId)) return "refuse";
  const state = await accept();
  if (state === "on") return "accept";
  return state === "unknown" ? "retry" : "refuse";
}

/** The one legal ruleset revision per Daily version (N-20). */
export const DAILY_RULESET_REVISIONS = Object.freeze({ 1: "classic-v1", 2: "classic-v2" });

/** @param {number} version */
export function dailyRulesetRevision(version) {
  if (version !== 1 && version !== 2) {
    throw new TypeError("Daily version must be 1 or 2.");
  }
  return DAILY_RULESET_REVISIONS[version];
}
