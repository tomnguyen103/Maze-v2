import { applyAction, createRun } from "./engine-handle.js";
import { SUCCESSOR_BY_REVISION } from "./engine-gen2/successor-revisions.js";
import {
  CLASSIC_RULESET_REVISION,
  getClassicRunRuleset,
  getQuestRunRuleset,
  normalizeKnownRunRuleset
} from "./run-ruleset.js";

/** @typedef {Readonly<{ prompt: string, allowedActions: readonly string[], successSignal: string }>} TacticsDrillStep */
/** @typedef {Readonly<{ id: string, title: string, objective: string, seed: string, ruleset: string | readonly string[], twistIds?: readonly string[], steps: readonly TacticsDrillStep[] }>} TacticsDrill */
/** @typedef {Readonly<{ version: number, drillId: string, twistId: string | null, stepIndex: number, run: ReturnType<typeof createRun>, persisted: false }>} TacticsLabSession */

export const TACTICS_DRILL_IDS = Object.freeze([
  "patrol",
  "hunt",
  "intercept",
  "trail-twists"
]);

export const TACTICS_TRAIL_TWIST_IDS = Object.freeze([
  "echo-hush-v1",
  "windways-v2",
  "echo-bridges-v1",
  "tide-doors-v1",
  "warden-bells-v1"
]);

/** @type {Readonly<Record<string, number>>} */
export const TRAIL_TWIST_LABYRINTHS = Object.freeze({
  "echo-hush-v1": 1,
  "windways-v2": 5,
  "echo-bridges-v1": 9,
  "tide-doors-v1": 13,
  "warden-bells-v1": 17
});

/** @type {readonly TacticsDrill[]} */
const DRILLS = Object.freeze([
  Object.freeze({
    id: "patrol",
    title: "Read Patrol",
    objective: "See how a distant Warden chooses a route.",
    seed: "TACTICS-PATROL-V1",
    ruleset: CLASSIC_RULESET_REVISION,
    steps: Object.freeze([
      Object.freeze({
        prompt: "Choose one legal move, then read the Warden report.",
        allowedActions: Object.freeze(["move"]),
        successSignal: "The Warden moved one step and remains readable."
      })
    ])
  }),
  Object.freeze({
    id: "hunt",
    title: "Read Hunt",
    objective: "See how a Warden closes distance on a nearby Explorer.",
    seed: "TACTICS-HUNT-V1",
    ruleset: CLASSIC_RULESET_REVISION,
    steps: Object.freeze([
      Object.freeze({
        prompt: "Choose a legal move, then read the closing-distance report.",
        allowedActions: Object.freeze(["move"]),
        successSignal: "The Warden chooses a route toward the Explorer."
      })
    ])
  }),
  Object.freeze({
    id: "intercept",
    title: "Read Intercept",
    objective: "See how an eligible Warden predicts your last direction.",
    seed: "TACTICS-INTERCEPT-007",
    ruleset: CLASSIC_RULESET_REVISION,
    steps: Object.freeze([
      Object.freeze({
        prompt: "Move once, then read the Warden's predicted route.",
        allowedActions: Object.freeze(["move"]),
        successSignal: "The Warden anticipates the Explorer's last direction."
      })
    ])
  }),
  Object.freeze({
    id: "trail-twists",
    title: "Read Trail Twists",
    objective: "Walk one fixed example of each regional Trail Twist.",
    seed: "TACTICS-TRAIL-TWISTS-V1",
    ruleset: TACTICS_TRAIL_TWIST_IDS,
    twistIds: TACTICS_TRAIL_TWIST_IDS,
    steps: Object.freeze([
      Object.freeze({
        prompt: "Choose a regional rule, then make one legal move.",
        allowedActions: Object.freeze(["move"]),
        successSignal: "The production ruleset reports its visible Trail Twist."
      })
    ])
  })
]);

/** @type {Map<string, TacticsDrill>} */
const DRILL_BY_ID = new Map(DRILLS.map((drill) => [drill.id, drill]));
const TRAIL_TWIST_ID_SET = new Set(TACTICS_TRAIL_TWIST_IDS);
const TACTICS_ACTION_TYPES = new Set([
  "answer-question",
  "move",
  "pause",
  "provide-question",
  "pulse",
  "restart",
  "reveal-hint",
  "ring-bell",
  "skip-question",
  "tick"
]);

const SESSION_CONFIG = Object.freeze({
  size: 11,
  echoCount: 0,
  wardenCount: 1,
  vitality: 3,
  pulses: 2
});

/**
 * @param {string} twist
 * @param {number} huntDistance
 * @param {number} count
 * @param {boolean} [questions]
 */
const rowRules = (twist, huntDistance, count, questions) => ({
  twist,
  windwayAcceptor: "current",
  twistCounts: { windways: count, tideDoors: count, signalBells: count },
  huntDistance,
  interceptRadius: huntDistance + 2,
  spawnMinimum: huntDistance + 3,
  ...(questions ? { questions } : {})
});

/**
 * The successor rows of Offer on (rule 13, ADR 0077). Each key is a drill id or a Trail Twist revision.
 * The seed generates on the first try, and the rules equal `successorConfigRow` for the Atlas Region (a test checks it).
 * A drill with no Twist sets the Question flag. `pulses` and `vitality` replace the Lab session values.
 */
/** @type {Readonly<Record<string, { seed: string, region: string, rules: ReturnType<typeof rowRules>, pulses?: number, vitality?: number }>>} */
export const TACTICS_SUCCESSOR_ROWS = Object.freeze({
  patrol: { seed: "TACTICS-PATROL-V1", region: "foundation", rules: rowRules("none", 8, 2, true) },
  hunt: { seed: "TACTICS-HUNT-V1", region: "foundation", rules: rowRules("none", 8, 2, true) },
  intercept: { seed: "TACTICS-INTERCEPT-007-2", region: "foundation", rules: rowRules("none", 8, 2, true) },
  "echo-hush-v1": { seed: "TACTICS-TWISTS-HUSH", region: "foundation", rules: rowRules("echo-hush", 8, 2) },
  "windways-v2": { seed: "TACTICS-TWISTS-WINDWAYS", region: "developing", rules: rowRules("windways", 7, 2) },
  "echo-bridges-v1": { seed: "TACTICS-TWISTS-BRIDGES-2", region: "capable", rules: rowRules("echo-bridges", 7, 3) },
  "tide-doors-v1": { seed: "TACTICS-TWISTS-TIDE-3", region: "advanced", rules: rowRules("tide-doors", 6, 3), pulses: 3 },
  "warden-bells-v1": { seed: "TACTICS-TWISTS-BELLS", region: "mastery", rules: rowRules("warden-bells", 6, 4), pulses: 3, vitality: 4 }
});

/** @returns {TacticsDrill[]} */
export function listTacticsDrills() {
  return DRILLS.map((drill) => ({
    ...drill,
    steps: drill.steps.map((step) => ({
      ...step,
      allowedActions: [...step.allowedActions]
    })),
    ...(Array.isArray(drill.ruleset)
      ? {
          ruleset: [...drill.ruleset],
          twistIds: [...(drill.twistIds ?? [])]
        }
      : {})
  }));
}

/**
 * The ruleset revision that the session of a drill runs on. Offer on moves it to the successor revision.
 *
 * @param {string} drillId
 * @param {string} [twistRevision]
 * @param {boolean} [offer]
 */
export function tacticsLabRevision(drillId, twistRevision, offer = false) {
  const revision = resolveTwist(drillId, twistRevision) ?? CLASSIC_RULESET_REVISION;
  return offer ? SUCCESSOR_BY_REVISION[/** @type {keyof typeof SUCCESSOR_BY_REVISION} */ (revision)] : revision;
}

/**
 * Offer off gives the generation 1 session. Offer on gives the successor row (N-07). The caller passes the Offer fact.
 *
 * @param {string} drillId
 * @param {string} [twistRevision]
 * @param {{ offer?: boolean }} [options]
 * @returns {TacticsLabSession}
 */
export function createTacticsLabSession(drillId, twistRevision, { offer = false } = {}) {
  const drill = DRILL_BY_ID.get(drillId);
  if (!drill) {
    throw new Error("Tactics Lab drill is not available.");
  }

  const selectedTwist = resolveTwist(drillId, twistRevision);
  const labyrinthNumber = selectedTwist
    ? TRAIL_TWIST_LABYRINTHS[selectedTwist]
    : 1;
  const ruleset = selectedTwist
    ? normalizeKnownRunRuleset(getQuestRunRuleset(labyrinthNumber))
    : normalizeKnownRunRuleset(getClassicRunRuleset(labyrinthNumber));
  if (!ruleset) {
    throw new Error("Tactics Lab ruleset is not available.");
  }

  const seed = selectedTwist
    ? `${drill.seed}-${selectedTwist}`
    : drill.seed;
  const config = {
    ...SESSION_CONFIG,
    wardenCount: drillId === "intercept" ? 2 : SESSION_CONFIG.wardenCount
  };
  const row = TACTICS_SUCCESSOR_ROWS[selectedTwist ?? drillId];
  const run = offer
    ? createRun(row.seed, /** @type {Parameters<typeof createRun>[1]} */ ({
        ...config,
        pulses: row.pulses ?? config.pulses,
        vitality: row.vitality ?? config.vitality,
        ruleset: { ...ruleset, revision: tacticsLabRevision(drillId, twistRevision, true) },
        rules: row.rules
      }))
    : createRun(seed, { ...config, ruleset });
  return Object.freeze({
    version: 1,
    drillId,
    twistId: selectedTwist ?? null,
    stepIndex: 0,
    run,
    persisted: false
  });
}

/**
 * @param {TacticsLabSession} session
 * @param {unknown} action
 */
export function applyTacticsLabAction(session, action) {
  if (!session || session.persisted !== false || !session.run) {
    throw new Error("Tactics Lab session is invalid.");
  }
  if (
    !action ||
    typeof action !== "object" ||
    Array.isArray(action) ||
    typeof /** @type {{ type?: unknown }} */ (action).type !== "string"
  ) {
    throw new Error("Tactics Lab action is not available.");
  }
  const actionType = /** @type {{ type: string }} */ (action).type;
  if (!TACTICS_ACTION_TYPES.has(actionType)) {
    throw new Error("Tactics Lab action is not available.");
  }

  const nextRun = applyAction(
    session.run,
    /** @type {Parameters<typeof applyAction>[1]} */ (action)
  );
  return Object.freeze({
    ...session,
    stepIndex: actionType === "restart" ? 0 : session.stepIndex + 1,
    run: nextRun,
    persisted: false
  });
}

/**
 * Return only state that a Lab presentation may render. Engine coordinates,
 * hidden map tiles, answer-bearing Question data, and persistence handles are
 * intentionally absent from this projection.
 *
 * @param {TacticsLabSession} session
 */
export function getTacticsLabPublicState(session) {
  if (!session || session.persisted !== false || !session.run) {
    throw new Error("Tactics Lab session is invalid.");
  }
  const run = session.run;
  return Object.freeze({
    version: 1,
    drillId: session.drillId,
    twistId: session.twistId,
    stepIndex: session.stepIndex,
    status: run.status,
    moves: run.moves,
    pulses: run.pulses,
    vitality: run.explorer.vitality,
    event: run.event ? { ...run.event } : null,
    wardens: run.wardens.map((warden) => ({
      id: warden.id,
      mode: warden.mode
    })),
    persisted: false
  });
}

/**
 * @param {string} drillId
 * @param {string} [twistRevision]
 */
function resolveTwist(drillId, twistRevision) {
  if (drillId !== "trail-twists") {
    if (twistRevision !== undefined) {
      throw new Error("Tactics Lab ruleset selection is invalid.");
    }
    return null;
  }
  const selected = twistRevision ?? TACTICS_TRAIL_TWIST_IDS[0];
  if (!TRAIL_TWIST_ID_SET.has(selected)) {
    throw new Error("Tactics Lab ruleset selection is invalid.");
  }
  return selected;
}
