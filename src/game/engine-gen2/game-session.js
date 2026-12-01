import { compareKeys } from "../compare-keys.js";
import {
  DIRECTIONS,
  distancesFrom,
  escapeScore,
  everyReachableTileReachesObjectives,
  getOpenTiles,
  holdsQuestions,
  isPassage,
  normalizeSeed,
  openShortcutAcrossWall,
  passageNeighbors,
  positionKey,
  pulseRadius,
  samePosition,
  tidePhaseOpen
} from "./helpers.js";

/**
 * @typedef {"up" | "right" | "down" | "left"} Direction
 * @typedef {{ row: number, col: number }} Position
 * @typedef {Position & { collected: boolean }} Echo
 * @typedef {{ from: Position, to: Position }} Shortcut
 * @typedef {{
 *   source: Position,
 *   destination: Position,
 *   direction: Direction
 * }} Windway
 * @typedef {{
 *   echoIndex: number,
 *   from: Position,
 *   to: Position,
 *   open: boolean
 * }} EchoBridge
 * @typedef {{
 *   id: number,
 *   from: Position,
 *   to: Position,
 *   open: boolean
 * }} TideDoor
 * @typedef {Position & {
 *   id: number,
 *   spent: boolean
 * }} SignalBell
 * @typedef {"patrol" | "hunt" | "intercept" | "lured"} WardenMode
 * @typedef {Position & { id: number, mode: WardenMode, next: Position, spawn: Position, defeated?: true }} Warden
 * @typedef {{
 *   id: string,
 *   prompt: string,
 *   choices: readonly { id: string, label: string }[],
 *   answerId: string,
 *   hint: string,
 *   explanation: string,
 *   difficultyBand: string,
 *   topicId: string,
 *   learningObjectiveId: string,
 *   reviewedRevisionId?: string
 * }} WardenQuestion
 * @typedef {{
 *   kind: "wrong" | "skipped",
 *   message: string,
 *   explanation: string
 * }} ChallengeFeedback
 * @typedef {{
 *   kind?: "gate-warden",
 *   wardenId: number,
 *   question: WardenQuestion | null,
 *   attempt: number,
 *   feedback: ChallengeFeedback | null,
 *   hintRevealed: boolean
 * }} WardenChallenge
 * @typedef {{
 *   twist: "none" | "echo-hush" | "windways" | "echo-bridges" | "tide-doors" | "warden-bells",
 *   windwayAcceptor: "current",
 *   twistCounts: { windways: number, tideDoors: number, signalBells: number },
 *   huntDistance: number,
 *   interceptRadius: number,
 *   spawnMinimum: number
 * }} RunRules
 * @typedef {{
 *   size?: number,
 *   echoCount?: number,
 *   wardenCount?: number,
 *   vitality?: number,
 *   pulses?: number,
 *   gateWarden?: boolean,
 *   attempt?: number,
 *   fallback?: boolean,
 *   ruleset: {
 *     atlasRegionId: string,
 *     revision: string,
 *     label: string
 *   },
 *   rules: RunRules
 * }} RunConfigInput
 * @typedef {{
 *   size: number,
 *   echoCount: number,
 *   wardenCount: number,
 *   vitality: number,
 *   pulses: number,
 *   gateWarden?: true,
 *   ruleset: {
 *     atlasRegionId: string,
 *     revision: string,
 *     label: string
 *   },
 *   rules: RunRules
 * }} RunConfig
 * @typedef {"active" | "paused" | "challenge" | "won" | "lost"} RunStatus
 * @typedef {{
 *   type: string,
 *   message: string
 * }} RunEvent
 * @typedef {{
 *   version: 1,
 *   seed: string,
 *   config: RunConfig,
 *   ruleset: RunConfig["ruleset"],
 *   rules: RunRules,
 *   labyrinth: number[][],
 *   explorer: Position & { vitality: number, maxVitality: number },
 *   echoes: Echo[],
 *   gate: Position & { open: boolean, sealed?: boolean },
 *   wardens: Warden[],
 *   windways: Windway[],
 *   echoBridges: EchoBridge[],
 *   tideDoors: TideDoor[],
 *   tidePeriod?: number,
 *   tideOffset?: number,
 *   signalBells: SignalBell[],
 *   gateWarden?: { id: number, defeated: boolean },
 *   par: number,
 *   events: RunEvent[],
 *   attempt?: number,
 *   fallback?: true,
 *   challenge: WardenChallenge | null,
 *   revealed: string[],
 *   inSight: string[],
 *   pulseVisible: string[],
 *   pulseExpiresAt: number | null,
 *   pulses: number,
 *   score: number,
 *   wardensDefeated: number,
 *   freeQuestionSkipAvailable: boolean,
 *   moves: number,
 *   lastDirection: Direction | null,
 *   elapsedMs: number,
 *   status: RunStatus,
 *   event: RunEvent
 * }} GameRun
 * @typedef {{
 *   type: "move",
 *   direction: Direction
 * } | {
 *   type: "pulse"
 * } | {
 *   type: "ring-bell"
 * } | {
 *   type: "pause"
 * } | {
 *   type: "restart"
 * } | {
 *   type: "tick",
 *   deltaMs: number
 * } | {
 *   type: "provide-question",
 *   question: WardenQuestion
 * } | {
 *   type: "answer-question",
 *   answerId: string
 * } | {
 *   type: "reveal-hint"
 * } | {
 *   type: "skip-question"
 * }} GameAction
 */

const DIRECTION_BY_NAME = new Map(
  DIRECTIONS.map((direction) => [direction.name, direction])
);

export const DEFAULT_CONFIG = Object.freeze({
  size: 15,
  echoCount: 3,
  wardenCount: 2,
  vitality: 3,
  pulses: 2
});

const INTERCEPT_STEPS = 2;

/**
 * Create one deterministic run.
 *
 * @param {string} requestedSeed
 * @param {RunConfigInput} [input]
 * @returns {GameRun}
 */
export function createRun(requestedSeed, input = /** @type {RunConfigInput} */ ({})) {
  const seed = normalizeSeed(requestedSeed);
  if (!seed) {
    throw new Error("createRun needs a seed.");
  }
  const config = normalizeConfig(input);
  // The generator marks (ADR 0073): the retry number and the plain fallback.
  const attempt = clampInteger(input.attempt, 0, 0, 16);
  const fallback = input.fallback === true;
  // A retry reads a derived stream, so the next try names a new Labyrinth.
  const random = createRandom(attempt > 0 ? `${seed}:try:${attempt}` : seed);
  const labyrinth = generateLabyrinth(config.size, random, fallback ? 0 : Math.floor(config.size * config.size / 40));
  const explorerPosition = { row: 1, col: 1 };
  const distances = distancesFrom(labyrinth, explorerPosition);
  const openTiles = getOpenTiles(labyrinth);
  const deadEnds = random() < 0.4;
  const gatePosition = farthestAvailable(
    openTiles.filter((tile) => deadEnds || passageNeighbors(labyrinth, tile).length > 1),
    distances,
    new Set()
  );
  // N-03: no Echo next to the start.
  const occupied = new Set([positionKey(explorerPosition), positionKey(gatePosition), "1,2", "2,1"]);

  const echoes = pickEntities(
    openTiles,
    distances,
    occupied,
    config.echoCount,
    random,
    Math.max(4, Math.floor(config.size * 0.45))
  ).map((position) => ({ ...position, collected: false }));

  /** @type {Warden[]} */
  const generatedWardens = pickEntities(
    openTiles,
    distances,
    occupied,
    config.wardenCount,
    random,
    config.rules.spawnMinimum
  ).map((position, id) => ({ ...position, id, mode: "patrol", next: { ...position }, spawn: { ...position } }));
  // Rule 10 (ADR 0076): the Gate Warden is extra to the count and exists only in a Question Run.
  const gateWarden = config.gateWarden && holdsQuestions(config)
    ? { id: config.wardenCount, defeated: false }
    : undefined;
  const wardens = generatedWardens;
  const objectives = [gatePosition, ...echoes];
  /** @param {Windway[]} candidate */
  const acceptsWindways = (candidate) =>
    everyReachableTileReachesObjectives(
      labyrinth,
      explorerPosition,
      objectives,
      candidate,
      []
    );
  /** @param {Shortcut[]} candidate */
  const acceptsShortcuts = (candidate) =>
    everyReachableTileReachesObjectives(
      labyrinth,
      explorerPosition,
      objectives,
      [],
      candidate
    );
  const { rules } = config;
  const windways = rules.twist === "windways"
    ? createWindways(
        labyrinth,
        occupied,
        random,
        rules.twistCounts.windways,
        acceptsWindways
      )
    : [];
  const echoBridges = rules.twist === "echo-bridges"
    ? selectShortcutEdges(labyrinth, occupied, echoes.length, random, acceptsShortcuts)
        .map(({ from, to }, echoIndex) => ({ echoIndex, from, to, open: false }))
    : [];
  const tideDoors = rules.twist === "tide-doors"
    ? selectShortcutEdges(labyrinth, occupied, rules.twistCounts.tideDoors, random, acceptsShortcuts)
        .map(({ from, to }, id) => ({ id, from, to, open: true }))
    : [];
  // Rule 7 (ADR 0070): the seed draws the Tide period and offset after the doors, so no other draw moves.
  const tidePeriod = rules.twist === "tide-doors" ? 2 + Math.floor(random() * 2) : 0;
  const tideOffset = tidePeriod ? Math.floor(random() * 2 * tidePeriod) : 0;
  for (const door of tideDoors) door.open = tidePhaseOpen(0, tidePeriod, tideOffset);
  const signalBells = rules.twist === "warden-bells"
    ? createSignalBells(openTiles, distances, occupied, rules.twistCounts.signalBells, random)
    : [];

  const explorer = {
    ...explorerPosition,
    vitality: config.vitality,
    maxVitality: config.vitality
  };
  const inSight = revealKeys(labyrinth, explorer, 2, true);

  /** @type {GameRun} */
  const run = {
    version: 1,
    seed,
    config,
    ruleset: config.ruleset,
    rules,
    labyrinth,
    explorer,
    echoes,
    gate: gateWarden
      ? { ...gatePosition, open: config.echoCount === 0, sealed: true }
      : { ...gatePosition, open: config.echoCount === 0 },
    wardens,
    windways,
    echoBridges,
    tideDoors,
    ...(tidePeriod ? { tidePeriod, tideOffset } : {}),
    signalBells,
    ...(gateWarden ? { gateWarden } : {}),
    par: 0,
    challenge: null,
    revealed: inSight,
    inSight,
    pulseVisible: [],
    pulseExpiresAt: null,
    pulses: config.pulses,
    score: 0,
    wardensDefeated: 0,
    freeQuestionSkipAvailable: false,
    moves: 0,
    lastDirection: null,
    elapsedMs: 0,
    status: "active",
    event: {
      type: "started",
      message:
        `Recover ${config.echoCount} ${config.echoCount === 1 ? "Echo" : "Echoes"}, then reach the Gate.`
    },
    events: []
  };
  run.events = [run.event];
  return planWardens(run);
}

/**
 * An answer is correct only when it is a non-empty string equal to the Question answerId.
 * @param {{ answerId: string }} question
 * @param {unknown} answerId
 */
export function isCorrectAnswer(question, answerId) {
  return (
    typeof answerId === "string" &&
    answerId !== "" &&
    answerId === question.answerId
  );
}

/**
 * Resolve one player intent into the next complete run state.
 *
 * @param {GameRun} run
 * @param {GameAction} action
 * @returns {GameRun}
 */
export function applyAction(run, action) {
  const base = { ...run, events: [] };
  const resolved = resolveAction(base, action);
  // A refusal keeps the object, so the replay sees no advance.
  if (resolved === base) return run;
  // Rule 14: each action lists its events in order; `event` is the last.
  const next = { ...resolved, events: [...resolved.events, resolved.event] };
  // Rule 4 (ADR 0072): a spent turn or an answer (a Warden returns to its post) changes the plan. A restart and a ring plan inside.
  const replan = next.moves !== run.moves || action.type === "answer-question";
  return replan && action.type !== "ring-bell" && (next.status === "active" || next.status === "challenge")
    ? planWardens(next)
    : next;
}

/**
 * @param {GameRun} run
 * @param {GameAction} action
 * @returns {GameRun}
 */
function resolveAction(run, action) {
  if (action.type === "restart") {
    return { ...createRun(run.seed, { ...run.config, attempt: run.attempt, fallback: run.fallback }), par: run.par, events: [] };
  }

  if (action.type === "pause") {
    if (run.status === "active") {
      return {
        ...run,
        status: "paused",
        event: { type: "paused", message: "Run paused." }
      };
    }
    if (run.status === "paused") {
      return {
        ...run,
        status: "active",
        event: { type: "resumed", message: "Run resumed." }
      };
    }
    return run;
  }

  if (action.type === "tick") {
    if (run.status !== "active" || !Number.isFinite(action.deltaMs)) {
      return run;
    }
    return {
      ...run,
      elapsedMs: run.elapsedMs + Math.max(0, action.deltaMs)
    };
  }

  if (
    action.type === "provide-question" &&
    run.status === "challenge" &&
    run.challenge &&
    !run.challenge.question
  ) {
    return {
      ...run,
      challenge: {
        ...run.challenge,
        question: {
          ...action.question,
          choices: action.question.choices.map((choice) => ({ ...choice }))
        }
      },
      event: {
        type: "question-ready",
        message: "The Warden asks its Question."
      }
    };
  }

  if (
    action.type === "reveal-hint" &&
    run.status === "challenge" &&
    run.challenge?.question &&
    !run.challenge.hintRevealed
  ) {
    return {
      ...run,
      challenge: {
        ...run.challenge,
        hintRevealed: true
      },
      event: {
        type: "hint-revealed",
        message: "A Question Hint is revealed."
      }
    };
  }

  const question = run.status === "challenge" ? run.challenge?.question : null;
  const skip = action.type === "skip-question";
  if (question && run.challenge && (skip || (action.type === "answer-question" && !isCorrectAnswer(question, action.answerId)))) {
    // A-07: a wrong answer and a paid Skip each cost 1 Vitality and give a fresh Question.
    const vitality = run.explorer.vitality - 1;
    const explorer = { ...run.explorer, vitality };
    if (!vitality) {
      return lose(
        run,
        explorer,
        `${skip ? "Question skipped." : `Not this time. ${question.explanation}`} No Vitality remains.`
      );
    }
    const feedback = {
      kind: /** @type {"skipped" | "wrong"} */ (skip ? "skipped" : "wrong"),
      message: `${skip ? "Question skipped" : "Good try"}. ${vitality} Vitality ${vitality === 1 ? "remains" : "remain"}.`,
      explanation: skip ? "The Warden prepares a different Question." : question.explanation
    };
    return {
      ...run,
      explorer,
      challenge: { ...run.challenge, question: null, attempt: run.challenge.attempt + 1, feedback, hintRevealed: false },
      event: {
        type: skip ? "question-skipped-paid" : "wrong-answer",
        message: `${feedback.message} ${feedback.explanation}`
      }
    };
  }

  if (action.type === "answer-question" && question && run.challenge) {
    // A-20: a correct answer gives no Pulse and no score. A Warden goes back to its post (rule 9).
    const gate = run.challenge.kind === "gate-warden";
    const answered = {
      ...run,
      challenge: null,
      status: /** @type {const} */ ("active"),
      event: {
        type: gate ? "gate-warden-defeated" : "warden-defeated",
        message: `Correct! ${question.explanation} ${gate ? "The Gate Warden yields." : "The Warden returns to its post."}`
      }
    };
    const done = gate
      ? { ...answered, gate: { ...run.gate, sealed: false }, gateWarden: { id: run.challenge.wardenId, defeated: true } }
      : returnToPost(answered, run.challenge.wardenId, { defeated: true });
    // B-128: each distinct Warden counts once, and the Gate Warden counts once.
    return { ...done, wardensDefeated: [...done.wardens, done.gateWarden].filter((warden) => warden?.defeated).length };
  }

  if (run.status === "paused") {
    return {
      ...run,
      event: { type: "paused", message: "Resume the run before moving." }
    };
  }

  if (run.status !== "active") {
    return run;
  }

  if (action.type === "pulse") {
    return resolveTidePhase(run, resolvePulse(run));
  }

  if (action.type === "ring-bell") {
    return resolveRingBell(run);
  }

  if (action.type !== "move") {
    return run;
  }

  return resolveTidePhase(run, resolveMove(run, action.direction));
}

/**
 * Tide Doors keep one visible phase for the entire action, including Warden
 * movement, and change only after a Move or Pulse spends a turn.
 *
 * @param {GameRun} previous
 * @param {GameRun} next
 * @returns {GameRun}
 */
function resolveTidePhase(previous, next) {
  if (
    previous.rules.twist !== "tide-doors" ||
    next.moves === previous.moves ||
    next.tideDoors.length === 0
  ) {
    return next;
  }
  const open = tidePhaseOpen(next.moves, /** @type {number} */ (previous.tidePeriod), /** @type {number} */ (previous.tideOffset));
  const phased = {
    ...next,
    tideDoors: next.tideDoors.map((door) => ({ ...door, open }))
  };
  return next.status !== "active" || open === previous.tideDoors[0].open
    ? phased
    : {
        ...phased,
        event: {
          ...next.event,
          message: `${next.event.message} Tide Doors are now ${open ? "open" : "sealed"}.`
        }
      };
}

/**
 * @param {GameRun} run
 * @param {Direction} directionName
 * @returns {GameRun}
 */
function resolveMove(run, directionName) {
  const direction = DIRECTION_BY_NAME.get(directionName);
  if (!direction) {
    return {
      ...run,
      event: { type: "blocked", message: "That direction is unknown." }
    };
  }

  const directTarget = {
    row: run.explorer.row + direction.row,
    col: run.explorer.col + direction.col
  };
  const echoBridge = run.rules.twist === "echo-bridges"
    ? openShortcutAcrossWall(run.echoBridges, run.explorer, directTarget)
    : undefined;
  const tideDoor = run.rules.twist === "tide-doors"
    ? openShortcutAcrossWall(run.tideDoors, run.explorer, directTarget)
    : undefined;
  if (!isPassage(run.labyrinth, directTarget) && !echoBridge && !tideDoor) {
    return {
      ...run,
      event: { type: "blocked", message: "Wall. Choose another direction." }
    };
  }

  const windway = run.rules.twist === "windways"
    ? run.windways.find(
        ({ source, direction }) => direction === directionName && samePosition(source, directTarget)
      )
    : undefined;
  if (windway && !isPassage(run.labyrinth, windway.destination)) {
    return {
      ...run,
      event: {
        type: "blocked",
        message: "That Windway has no safe destination."
      }
    };
  }
  const destination =
    echoBridge?.destination ??
    tideDoor?.destination ??
    windway?.destination ??
    directTarget;
  const nextMoves = run.moves + 1;
  if (
    samePosition(destination, run.gate) &&
    run.gate.open &&
    run.gate.sealed &&
    run.gateWarden &&
    !run.gateWarden.defeated
  ) {
    // A bump does not move the Explorer, so it adds no Move (rule 7, R-29).
    return expirePulse({
      ...run,
      status: "challenge",
      challenge: {
        kind: "gate-warden",
        wardenId: run.gateWarden.id,
        question: null,
        attempt: 0,
        feedback: null,
        hintRevealed: false
      },
      event: {
        type: "gate-warden-challenge",
        message: "The Gate is open but sealed. Defeat its Warden to pass."
      }
    });
  }

  /** @type {GameRun} */
  let next = {
    ...run,
    explorer: { ...run.explorer, ...destination },
    moves: nextMoves,
    lastDirection: directionName,
    event: echoBridge
      ? {
          type: "echo-bridge-travel",
          message: "Echo Bridge carried you across the sealed wall."
        }
      : tideDoor
        ? {
            type: "tide-door-travel",
            message: "The open Tide Door carried you across the wall."
          }
      : windway
        ? {
          type: "windway-travel",
          message: `Windway carried you ${windway.direction}.`
        }
        : { type: "moved", message: `Moved ${directionName}.` }
  };
  next = expirePulse(next);
  next = revealExplorerArea(next);
  next = collectEcho(next);

  // Rule 15 (ADR 0070): a Twist carry skips Warden contact for this action.
  const carried = echoBridge ?? tideDoor ?? windway;
  const directContact = carried ? next : resolveWardenContact(next);
  if (directContact.status !== "active") {
    return directContact;
  }
  next = directContact;

  if (samePosition(next.explorer, next.gate)) {
    if (next.gate.open) {
      const score = escapeScore(next.explorer.vitality, next.moves, next.par);
      return {
        ...next,
        score,
        status: "won",
        events: logged(next),
        event: {
          type: "escaped",
          message: `Run complete. Gate reached. You earned ${score} score.`
        }
      };
    }
    next = {
      ...next,
      events: logged(next),
      event: {
        type: "gate-locked",
        message: `${remainingEchoes(next)} Echo${remainingEchoes(next) === 1 ? " remains" : "es remain"}. Gate locked.`
      }
    };
  }

  if (
    next.event.type === "echo-collected" &&
    next.rules.twist === "echo-hush"
  ) {
    return {
      ...next,
      event: {
        ...next.event,
        message: `${next.event.message} Echo Hush keeps ordinary Wardens still for this action.`
      }
    };
  }

  next = stepWardens(next);
  return carried ? next : resolveWardenContact(next);
}

/**
 * @param {GameRun} run
 * @returns {GameRun}
 */
function resolvePulse(run) {
  if (run.pulses <= 0) {
    return {
      ...run,
      event: {
        type: "pulse-empty",
        message: "No Pulses remain."
      }
    };
  }

  const pulseVisible = revealKeys(run.labyrinth, run.explorer, pulseRadius(run.labyrinth.length));
  // N-14: a Pulse that shows no new tile costs nothing.
  if (pulseVisible.every((key) => run.revealed.includes(key))) {
    return { ...run, event: { type: "pulse-refused", message: "The Pulse finds no new tile." } };
  }

  const moves = run.moves + 1;
  /** @type {GameRun} */
  let next = {
    ...run,
    pulses: run.pulses - 1,
    moves,
    // A-24: the Pulse tiles join the map memory, also behind walls.
    revealed: [...new Set([...run.revealed, ...pulseVisible])],
    pulseVisible,
    pulseExpiresAt: moves + 2,
    // N-24: a Pulse clears the heading, so Intercept aims at the Explorer tile.
    lastDirection: null,
    event: {
      type: "pulse",
      message: "Pulse reveals nearby tiles briefly."
    }
  };
  next = stepWardens(next);
  return resolveWardenContact(next);
}

/**
 * Rule 5 (ADR 0072): the nearest unspent Bell on an in-sight tile rings. The
 * ring moves no Warden. It plans the visible Wardens as Lured for the next step.
 *
 * @param {GameRun} run
 * @returns {GameRun}
 */
function resolveRingBell(run) {
  if (run.rules.twist !== "warden-bells") {
    return run;
  }
  /** @param {SignalBell} bell */
  const reach = (bell) => Math.abs(bell.row - run.explorer.row) + Math.abs(bell.col - run.explorer.col);
  const bell = run.signalBells
    .filter((candidate) => !candidate.spent && run.inSight.includes(positionKey(candidate)))
    .sort((left, right) => reach(left) - reach(right) || left.id - right.id)[0];
  if (!bell) {
    return run;
  }
  // The plan reads the Pulse-revealed Wardens first; then the ring ends the Pulse.
  return {
    ...planWardens(
      {
        ...run,
        signalBells: run.signalBells.map((candidate) =>
          candidate.id === bell.id ? { ...candidate, spent: true } : candidate
        ),
        moves: run.moves + 1,
        event: {
          type: "signal-bell-rung",
          message: "Signal Bell rung. Revealed Wardens are Lured."
        }
      },
      bell
    ),
    pulseVisible: [],
    pulseExpiresAt: null
  };
}

/**
 * @param {GameRun} run
 * @returns {GameRun}
 */
function expirePulse(run) {
  if (run.pulseExpiresAt === null || run.moves < run.pulseExpiresAt) {
    return run;
  }
  return {
    ...run,
    pulseVisible: [],
    pulseExpiresAt: null
  };
}

/**
 * @param {GameRun} run
 * @returns {GameRun}
 */
function revealExplorerArea(run) {
  const inSight = revealKeys(run.labyrinth, run.explorer, 2, true);
  return { ...run, revealed: [...new Set([...run.revealed, ...inSight])], inSight };
}

/**
 * @param {GameRun} run
 * @returns {GameRun}
 */
function collectEcho(run) {
  const echoIndex = run.echoes.findIndex(
    (echo) => !echo.collected && samePosition(echo, run.explorer)
  );
  if (echoIndex === -1) {
    return run;
  }

  const echoes = run.echoes.map((echo, index) =>
    index === echoIndex ? { ...echo, collected: true } : echo
  );
  const allCollected = echoes.every((echo) => echo.collected);
  const echoBridges = run.echoBridges.map((bridge) =>
    bridge.echoIndex === echoIndex ? { ...bridge, open: true } : bridge
  );
  const bridgeOpened = echoBridges.some(
    (bridge, index) => bridge.open && !run.echoBridges[index]?.open
  );
  const bridgeMessage = bridgeOpened ? " Bridge opened." : "";
  return {
    ...run,
    echoes,
    echoBridges,
    gate: { ...run.gate, open: allCollected },
    events: logged(run),
    event: {
      type: "echo-collected",
      message: allCollected
        ? run.gate.sealed
          ? `Final Echo recovered.${bridgeMessage} The Gate is open but sealed. The Gate Warden waits.`
          : `Final Echo recovered.${bridgeMessage} The Gate is open.`
        : `Echo recovered.${bridgeMessage} ${remainingEchoes({ echoes })} remain.`
    }
  };
}

/**
 * Each Warden steps to the tile it telegraphed. A step never plans.
 *
 * @param {GameRun} run
 * @returns {GameRun}
 */
function stepWardens(run) {
  return { ...run, wardens: run.wardens.map((warden) => ({ ...warden, ...warden.next })) };
}

/**
 * Rule 4 (ADR 0072): store the mode and the next tile of each Warden. The
 * engine plans at the end of an action, so the next step only reads the plan.
 * A given bell plans the visible Wardens as Lured (rule 5).
 *
 * @param {GameRun} run
 * @param {SignalBell | null} [bell]
 * @returns {GameRun}
 */
export function planWardens(run, bell = null) {
  const shortcuts = [...run.echoBridges, ...run.tideDoors];
  // Rule 6 (ADR 0070): a Warden never steps onto a Windway source. A locked Gate is
  // free only while the Explorer stands on it (A-49). Reserved tiles also bound every distance (N-27).
  const reserved = new Set([
    ...(samePosition(run.explorer, run.gate) ? [] : [positionKey(run.gate)]),
    ...run.windways.map(({ source }) => positionKey(source)),
    ...run.echoes.filter((echo) => !echo.collected).map((echo) => positionKey(echo))
  ]);
  const explorerDistances = distancesFrom(run.labyrinth, run.explorer, shortcuts, reserved);
  const bellDistances = bell ? distancesFrom(run.labyrinth, bell, shortcuts, reserved) : null;
  const visible = new Set([...run.inSight, ...run.pulseVisible]);
  const originalWardenPositions = new Set(run.wardens.map(positionKey));
  /** @type {Set<string>} */
  const chosenTiles = new Set();
  /** @param {Map<string, number>} distances @param {Position} position */
  const at = (distances, position) => distances.get(positionKey(position)) ?? Infinity;
  /** @type {Warden[]} */
  const wardens = [];

  for (const warden of run.wardens) {
    const free = passageNeighbors(run.labyrinth, warden, shortcuts).filter((position) => {
      const tile = positionKey(position);
      return !reserved.has(tile) && !originalWardenPositions.has(tile) && !chosenTiles.has(tile);
    });
    // N-27 leaves a reserved tile out of the BFS, so a Warden that stands on one reads its distance from its neighbors.
    const distance = explorerDistances.has(positionKey(warden))
      ? at(explorerDistances, warden)
      : Math.min(...passageNeighbors(run.labyrinth, warden, shortcuts).map((position) => at(explorerDistances, position))) + 1;
    /** @type {WardenMode} */
    let mode;
    /** @type {Position[]} */
    let ordered;
    if (bellDistances && visible.has(positionKey(warden))) {
      // N-12: a Lured Warden never gets closer to the Explorer. It may stay.
      mode = "lured";
      const legal = [warden, ...free.filter((position) => at(explorerDistances, position) >= distance)];
      const best = Math.min(...legal.map((position) => at(bellDistances, position)));
      // Code-unit order, not localeCompare: every device picks the same tile.
      ordered = legal
        .filter((position) => at(bellDistances, position) === best)
        .sort((left, right) => compareKeys(positionKey(left), positionKey(right)));
    } else {
      // A-54: Hunt, then Intercept for an odd id, then Patrol.
      mode =
        distance <= run.rules.huntDistance
          ? "hunt"
          : warden.id % 2 === 1 && distance <= run.rules.interceptRadius
            ? "intercept"
            : "patrol";
      const targetDistances =
        mode === "hunt"
          ? explorerDistances
          : distancesFrom(
              run.labyrinth,
              mode === "intercept" ? predictedExplorerPosition(run) : patrolTarget(run, warden),
              shortcuts,
              reserved
            );
      // N-26: a Warden stays only when it has no free neighbor.
      const legal = free.length > 0 ? free : [warden];
      const best = Math.min(...legal.map((position) => at(targetDistances, position)));
      ordered = legal.filter((position) => at(targetDistances, position) === best);
    }
    const random = createRandom(`${run.seed}:warden:${warden.id}:turn:${run.moves}`);
    const next = ordered[Math.floor(random() * ordered.length)];
    chosenTiles.add(positionKey(next));
    wardens.push({ ...warden, mode, next: { row: next.row, col: next.col } });
  }

  return { ...run, wardens };
}

/**
 * @param {GameRun} run
 * @returns {GameRun}
 */
function resolveWardenContact(run) {
  const warden = run.wardens.find((candidate) => samePosition(candidate, run.explorer));
  if (!warden) {
    return run;
  }
  const events = logged(run);
  if (holdsQuestions(run)) {
    return {
      ...run,
      status: "challenge",
      challenge: {
        wardenId: warden.id,
        question: null,
        attempt: 0,
        feedback: null,
        hintRevealed: false
      },
      events,
      event: {
        type: "challenge-started",
        message: "A Warden blocks the path. Answer its Question."
      }
    };
  }
  // Rule 9 (N-04): contact costs exactly 1 Vitality, and the Warden goes back to its post.
  const vitality = run.explorer.vitality - 1;
  const explorer = { ...run.explorer, vitality };
  return vitality
    ? {
        ...returnToPost({ ...run, explorer, events }, warden.id),
        event: { type: "warden-contact", message: "A Warden caught you. 1 Vitality lost. The Warden returns to its post." }
      }
    : lose({ ...run, events }, explorer, "A Warden caught you. No Vitality remains.");
}

/**
 * Rule 14: moves the current event into the action's list before a later step replaces it. A plain Move is not listed.
 * @param {GameRun} run
 */
const logged = (run) => (run.event.type === "moved" ? run.events : [...run.events, run.event]);

/**
 * @param {GameRun} run
 * @param {GameRun["explorer"]} explorer
 * @param {string} message
 * @returns {GameRun}
 */
const lose = (run, explorer, message) => ({ ...run, explorer, challenge: null, status: "lost", event: { type: "defeated", message } });

/**
 * Rule 9 (ADR 0076): a Warden goes back to its spawn. The spawn tile may hold the
 * Explorer, another Warden, or the next tile of another Warden. Then the Warden takes the nearest free tile of the
 * spawn (breadth-first, ties in DIRECTIONS order).
 *
 * @param {GameRun} run
 * @param {number} id
 * @param {{ defeated?: true }} [mark]
 * @returns {GameRun}
 */
function returnToPost(run, id, mark = {}) {
  const warden = /** @type {Warden} */ (run.wardens.find((candidate) => candidate.id === id));
  // Another Warden still steps to its next tile in this action, so that tile counts as taken.
  const taken = new Set([run.explorer, ...run.wardens.flatMap((other) => (other === warden ? [] : [other, other.next]))].map(positionKey));
  const key = [...distancesFrom(run.labyrinth, warden.spawn).keys()].find((tile) => !taken.has(tile));
  const [row, col] = /** @type {string} */ (key).split(",").map(Number);
  return {
    ...run,
    wardens: run.wardens.map((candidate) =>
      candidate === warden ? { ...warden, row, col, next: { row, col }, ...mark } : candidate
    )
  };
}

/**
 * @param {GameRun} run
 * @returns {Position}
 */
function predictedExplorerPosition(run) {
  const direction = run.lastDirection
    ? DIRECTION_BY_NAME.get(run.lastDirection)
    : undefined;
  if (!direction) {
    return run.explorer;
  }

  let target = /** @type {Position} */ (run.explorer);
  for (let step = 0; step < INTERCEPT_STEPS; step += 1) {
    const next = {
      row: target.row + direction.row,
      col: target.col + direction.col
    };
    if (!isPassage(run.labyrinth, next)) {
      break;
    }
    target = next;
  }
  return target;
}

/**
 * @param {GameRun} run
 * @param {Warden} warden
 * @returns {Position}
 */
function patrolTarget(run, warden) {
  const targets = run.echoes.filter((echo) => !echo.collected);
  if (targets.length === 0) {
    return run.gate;
  }

  const distances = distancesFrom(
    run.labyrinth,
    warden,
    [...run.echoBridges, ...run.tideDoors]
  );
  return targets.sort(
    (left, right) =>
      (distances.get(positionKey(left)) ?? Infinity) -
      (distances.get(positionKey(right)) ?? Infinity)
  )[0];
}

const NUMERIC_RUN_OPTIONS = ["size", "echoCount", "wardenCount", "vitality", "pulses", "attempt"];
const RUN_OPTION_KEYS = new Set([...NUMERIC_RUN_OPTIONS, "gateWarden", "ruleset", "rules", "fallback"]);

/** @param {unknown} input */
function validateRunOptions(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("createRun options must be an object.");
  }
  for (const [name, value] of Object.entries(input)) {
    if (
      !RUN_OPTION_KEYS.has(name) ||
      (value !== undefined &&
        (NUMERIC_RUN_OPTIONS.includes(name) ? !Number.isFinite(value) : name === "gateWarden" && typeof value !== "boolean"))
    ) {
      throw new Error(`createRun option "${name}" is invalid.`);
    }
  }
}

/**
 * @param {RunConfigInput} input
 * @returns {RunConfig}
 */
function normalizeConfig(input) {
  validateRunOptions(input);
  let size = clampInteger(input.size, DEFAULT_CONFIG.size, 9, 25);
  if (size % 2 === 0) {
    size += size === 25 ? -1 : 1;
  }
  const config = {
    size,
    echoCount: clampInteger(input.echoCount, DEFAULT_CONFIG.echoCount, 0, 8),
    wardenCount: clampInteger(input.wardenCount, DEFAULT_CONFIG.wardenCount, 0, 6),
    vitality: clampInteger(input.vitality, DEFAULT_CONFIG.vitality, 1, 9),
    pulses: clampInteger(input.pulses, DEFAULT_CONFIG.pulses, 0, 5),
    ...normalizeRuleset(input.ruleset, input.rules)
  };
  return input.gateWarden === true
    ? { ...config, gateWarden: true }
    : config;
}

/**
 * Reads the Run identity (three strings; the engine never branches on them)
 * and the rules row that the caller looked up for the revision.
 *
 * @param {any} identity
 * @param {any} row
 * @returns {{ ruleset: RunConfig["ruleset"], rules: RunRules }}
 */
function normalizeRuleset(identity, row) {
  const { atlasRegionId, revision, label } = identity ?? {};
  const { twist, windwayAcceptor, twistCounts, huntDistance, interceptRadius, spawnMinimum } = row ?? {};
  const { windways, tideDoors, signalBells } = twistCounts ?? {};
  // includes() compares strictly, so a non-string value never passes.
  if (
    [atlasRegionId, revision, label].some((part) => typeof part !== "string") ||
    !"none echo-hush windways echo-bridges tide-doors warden-bells".split(" ").includes(twist) ||
    windwayAcceptor !== "current" ||
    // Each count and huntDistance is a positive integer. The placement loops
    // test the count only after they accept a candidate, so a zero count never reaches them.
    ![windways, tideDoors, signalBells, huntDistance, interceptRadius, spawnMinimum].every((n) => Number.isInteger(n) && n > 0) ||
    // R-17: an ordinary Warden spawns beyond the Intercept radius.
    spawnMinimum <= interceptRadius
  ) {
    throw new Error("Run rules row is invalid.");
  }
  // Rebuild the row from its known fields, so an extra key never reaches the Run.
  return {
    ruleset: { atlasRegionId, revision, label },
    rules: { twist, windwayAcceptor, twistCounts: { windways, tideDoors, signalBells }, huntDistance, interceptRadius, spawnMinimum }
  };
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} minimum
 * @param {number} maximum
 */
function clampInteger(value, fallback, minimum, maximum) {
  const number = typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : fallback;
  return Math.min(maximum, Math.max(minimum, number));
}

/**
 * @param {number} size
 * @param {() => number} random
 * @param {number} loops the count of extra passages; 0 gives a perfect maze
 */
function generateLabyrinth(size, random, loops) {
  const labyrinth = Array.from({ length: size }, () => Array(size).fill(0));
  const stack = [{ row: 1, col: 1 }];
  labyrinth[1][1] = 1;

  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const candidates = DIRECTIONS.map((direction) => ({
      row: current.row + direction.row * 2,
      col: current.col + direction.col * 2,
      betweenRow: current.row + direction.row,
      betweenCol: current.col + direction.col
    })).filter(
      (candidate) =>
        candidate.row > 0 &&
        candidate.row < size - 1 &&
        candidate.col > 0 &&
        candidate.col < size - 1 &&
        labyrinth[candidate.row][candidate.col] === 0
    );

    if (candidates.length === 0) {
      stack.pop();
      continue;
    }

    const next = candidates[Math.floor(random() * candidates.length)];
    labyrinth[next.betweenRow][next.betweenCol] = 1;
    labyrinth[next.row][next.col] = 1;
    stack.push({ row: next.row, col: next.col });
  }

  const loopCandidates = [];
  for (let row = 1; row < size - 1; row += 1) {
    for (let col = 1; col < size - 1; col += 1) {
      if (labyrinth[row][col] === 1) {
        continue;
      }
      const horizontal =
        labyrinth[row][col - 1] === 1 && labyrinth[row][col + 1] === 1;
      const vertical =
        labyrinth[row - 1][col] === 1 && labyrinth[row + 1][col] === 1;
      if (horizontal !== vertical) {
        loopCandidates.push({ row, col });
      }
    }
  }
  shuffle(loopCandidates, random);
  for (const position of loopCandidates.slice(0, loops)) {
    labyrinth[position.row][position.col] = 1;
  }

  return labyrinth;
}

/**
 * @param {Position[]} positions
 * @param {Map<string, number>} distances
 * @param {Set<string>} occupied
 */
function farthestAvailable(positions, distances, occupied) {
  return [...positions]
    .filter((position) => !occupied.has(positionKey(position)))
    .sort(
      (left, right) =>
        (distances.get(positionKey(right)) ?? 0) -
        (distances.get(positionKey(left)) ?? 0)
    )[0];
}

/**
 * @param {Position[]} positions
 * @param {Map<string, number>} distances
 * @param {Set<string>} occupied
 * @param {number} count
 * @param {() => number} random
 * @param {number} minimumDistance
 */
function pickEntities(
  positions,
  distances,
  occupied,
  count,
  random,
  minimumDistance
) {
  const distant = positions.filter(
    (position) =>
      !occupied.has(positionKey(position)) &&
      (distances.get(positionKey(position)) ?? 0) >= minimumDistance
  );
  const candidates = distant.length >= count
    ? distant
    : positions.filter((position) => !occupied.has(positionKey(position)));
  shuffle(candidates, random);
  /** @type {Position[]} */
  const selected = [];

  for (const position of candidates) {
    if (selected.length >= count) {
      break;
    }
    const separated = selected.every(
      (other) =>
        Math.abs(other.row - position.row) + Math.abs(other.col - position.col) >= 3
    );
    if (!separated && candidates.length > count * 2) {
      continue;
    }
    selected.push(position);
    occupied.add(positionKey(position));
  }
  return selected;
}

/**
 * @param {Position[]} positions
 * @param {Map<string, number>} distances
 * @param {Set<string>} occupied
 * @param {number} count
 * @param {() => number} random
 * @returns {SignalBell[]}
 */
function createSignalBells(
  positions,
  distances,
  occupied,
  count,
  random
) {
  return pickEntities(
    positions,
    distances,
    occupied,
    count,
    random,
    2
  ).map((position, id) => ({
    ...position,
    id,
    spent: false
  }));
}

/**
 * @param {number[][]} labyrinth
 * @param {Set<string>} protectedTiles
 * @param {() => number} random
 * @param {number} count
 * @param {(windways: Windway[]) => boolean} accepts
 * @returns {Windway[]}
 */
function createWindways(
  labyrinth,
  protectedTiles,
  random,
  count,
  accepts
) {
  const candidates = getOpenTiles(labyrinth).flatMap((source) =>
    DIRECTIONS.map((direction) => ({
      source,
      destination: {
        row: source.row + direction.row,
        col: source.col + direction.col
      },
      direction: direction.name
    })).filter(
      ({ destination }) =>
        !protectedTiles.has(positionKey(source)) &&
        !protectedTiles.has(positionKey(destination)) &&
        isPassage(labyrinth, destination)
    )
  );
  shuffle(candidates, random);
  const reserved = new Set(protectedTiles);
  /** @type {Windway[]} */
  const windways = [];
  for (const candidate of candidates) {
    const sourceKey = positionKey(candidate.source);
    const destinationKey = positionKey(candidate.destination);
    if (reserved.has(sourceKey) || reserved.has(destinationKey)) {
      continue;
    }
    const windway = {
      source: { ...candidate.source },
      destination: { ...candidate.destination },
      direction: candidate.direction
    };
    if (!accepts([...windways, windway])) {
      continue;
    }
    windways.push(windway);
    reserved.add(sourceKey);
    reserved.add(destinationKey);
    if (windways.length === count) {
      break;
    }
  }
  return windways;
}

/**
 * @param {number[][]} labyrinth
 * @param {Set<string>} protectedTiles
 * @param {number} count
 * @param {() => number} random
 * @param {(shortcuts: Shortcut[]) => boolean} accepts
 * @returns {Shortcut[]}
 */
function selectShortcutEdges(labyrinth, protectedTiles, count, random, accepts) {
  const candidates = [];
  for (let row = 1; row < labyrinth.length - 1; row += 1) {
    for (let col = 1; col < labyrinth[row].length - 1; col += 1) {
      if (labyrinth[row][col] !== 0) {
        continue;
      }
      const pairs = [
        [
          { row, col: col - 1 },
          { row, col: col + 1 }
        ],
        [
          { row: row - 1, col },
          { row: row + 1, col }
        ]
      ];
      for (const [from, to] of pairs) {
        if (
          isPassage(labyrinth, from) &&
          isPassage(labyrinth, to) &&
          !protectedTiles.has(positionKey(from)) &&
          !protectedTiles.has(positionKey(to)) &&
          /** @type {number} */ (distancesFrom(labyrinth, from).get(positionKey(to))) > 4
        ) {
          candidates.push({ from, to });
        }
      }
    }
  }
  shuffle(candidates, random);
  const reserved = new Set(protectedTiles);
  const selected = [];
  for (const candidate of candidates) {
    if (
      reserved.has(positionKey(candidate.from)) ||
      reserved.has(positionKey(candidate.to)) ||
      !accepts([...selected, candidate])
    ) {
      continue;
    }
    selected.push(candidate);
    reserved.add(positionKey(candidate.from));
    reserved.add(positionKey(candidate.to));
    if (selected.length === count) {
      break;
    }
  }
  return selected;
}

/**
 * @param {number[][]} labyrinth
 * @param {Position} center
 * @param {number} radius
 * @param {boolean} [sight] Rule 1: a wall tile is seen, but sight does not pass it.
 */
function revealKeys(labyrinth, center, radius, sight) {
  const keys = [];
  for (let row = center.row - radius; row <= center.row + radius; row += 1) {
    for (let col = center.col - radius; col <= center.col + radius; col += 1) {
      const distance = Math.abs(row - center.row) + Math.abs(col - center.col);
      if (
        labyrinth[row]?.[col] !== undefined &&
        distance <= radius &&
        (!sight ||
          distance < 2 ||
          (row !== center.row && labyrinth[center.row + Math.sign(row - center.row)][center.col] === 1) ||
          (col !== center.col && labyrinth[center.row][center.col + Math.sign(col - center.col)] === 1))
      ) {
        keys.push(`${row},${col}`);
      }
    }
  }
  return keys;
}

/**
 * @param {Pick<GameRun, "echoes">} run
 */
function remainingEchoes(run) {
  return run.echoes.filter((echo) => !echo.collected).length;
}

/**
 * @template T
 * @param {T[]} values
 * @param {() => number} random
 */
function shuffle(values, random) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [values[index], values[swapIndex]] = [values[swapIndex], values[index]];
  }
  return values;
}

/**
 * @param {string} seed
 */
function createRandom(seed) {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return function random() {
    hash += 0x6d2b79f5;
    let value = hash;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
