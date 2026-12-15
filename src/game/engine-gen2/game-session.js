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
 *   spawnMinimum: number,
 *   questions?: true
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
  let gatePosition = openTiles[0];
  let bestD = -1;
  for (const tile of openTiles) {
    if (!deadEnds && passageNeighbors(labyrinth, tile).length <= 1) continue;
    const d = distances.get(positionKey(tile)) ?? 0;
    if (d > bestD) { bestD = d; gatePosition = tile; }
  }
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
  const { rules } = config;
  /** @param {any[]} cand @param {number} count @param {boolean} [isW] */
  const pickEdges = (cand, count, isW) => {
    shuffle(cand, random);
    const res = new Set(occupied);
    const out = [];
    for (const c of cand) {
      if (out.length === count) break;
      const a = positionKey(isW ? c.source : c.from);
      const b = positionKey(isW ? c.destination : c.to);
      if (res.has(a) || res.has(b)) continue;
      out.push(c);
      // Shortcuts only add edges to a connected Labyrinth. Only Windways can trap the Explorer.
      if (isW && !everyReachableTileReachesObjectives(labyrinth, explorerPosition, objectives, out, [])) {
        out.pop();
        continue;
      }
      res.add(a);
      res.add(b);
    }
    return out;
  };
  const scCand = () => {
    const out = [];
    for (let r = 1; r < config.size - 1; r += 1) {
      for (let c = 1; c < config.size - 1; c += 1) {
        if (labyrinth[r][c]) continue;
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const p = { row: r - dr, col: c - dc };
          const q = { row: r + dr, col: c + dc };
          if (!isPassage(labyrinth, p) || !isPassage(labyrinth, q)) continue;
          if (occupied.has(positionKey(p)) || occupied.has(positionKey(q))) continue;
          // The Labyrinth is connected. A tile outside this search is more than four Moves away.
          if (!distancesFrom(labyrinth, p, undefined, undefined, 4).has(positionKey(q))) {
            out.push({ from: p, to: q });
          }
        }
      }
    }
    return out;
  };
  const windwayCandidates = () => {
    const out = [];
    for (const source of openTiles) {
      if (occupied.has(positionKey(source))) continue;
      for (const d of DIRECTIONS) {
        const destination = { row: source.row + d.row, col: source.col + d.col };
        if (isPassage(labyrinth, destination) && !occupied.has(positionKey(destination))) {
          out.push({ source, destination, direction: d.name });
        }
      }
    }
    return out;
  };
  const windways = rules.twist === "windways"
    ? pickEdges(windwayCandidates(), rules.twistCounts.windways, true)
    : [];
  const echoBridges = rules.twist === "echo-bridges"
    ? pickEdges(scCand(), echoes.length).map(({ from, to }, echoIndex) => ({ echoIndex, from, to, open: false }))
    : [];
  const tideDoors = rules.twist === "tide-doors"
    ? pickEdges(scCand(), rules.twistCounts.tideDoors).map(({ from, to }, id) => ({ id, from, to, open: true }))
    : [];
  // Rule 7 (ADR 0070): the seed draws the Tide period and offset after the doors, so no other draw moves.
  const tidePeriod = rules.twist === "tide-doors" ? 2 + Math.floor(random() * 2) : 0;
  const tideOffset = tidePeriod ? Math.floor(random() * 2 * tidePeriod) : 0;
  for (const door of tideDoors) door.open = tidePhaseOpen(0, tidePeriod, tideOffset);
  const signalBells = rules.twist === "warden-bells"
    ? pickEntities(openTiles, distances, occupied, rules.twistCounts.signalBells, random, 2).map((p, id) => ({ ...p, id, spent: false }))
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
  const direction = DIRECTIONS.find((d) => d.name === directionName);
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
  const echoBridge = openShortcutAcrossWall(run.echoBridges, run.explorer, directTarget);
  const tideDoor = openShortcutAcrossWall(run.tideDoors, run.explorer, directTarget);
  if (!isPassage(run.labyrinth, directTarget) && !echoBridge && !tideDoor) {
    return {
      ...run,
      event: { type: "blocked", message: "Wall. Choose another direction." }
    };
  }

  const windway = run.windways.find(
    ({ source, direction }) => direction === directionName && samePosition(source, directTarget)
  );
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

/** @param {GameRun} r @returns {GameRun} */
const expirePulse = (r) => r.pulseExpiresAt === null || r.moves < r.pulseExpiresAt ? r : { ...r, pulseVisible: [], pulseExpiresAt: null };

/** @param {GameRun} r @returns {GameRun} */
const revealExplorerArea = (r) => {
  const inSight = revealKeys(r.labyrinth, r.explorer, 2, true);
  return { ...r, revealed: [...new Set([...r.revealed, ...inSight])], inSight };
};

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
  const bridgeOpened = run.echoBridges.some((b) => b.echoIndex === echoIndex && !b.open);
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

/** @param {GameRun} run @returns {GameRun} */
const stepWardens = (run) => ({ ...run, wardens: run.wardens.map((w) => ({ ...w, ...w.next })) });

/**
 * Rule 6 (ADR 0070): a Warden never steps onto a Windway source or unshared Gate
 * unless the Explorer stands on the Gate (A-49). Planning also excludes uncollected
 * Echoes; returnToPost permits them per ADR 0076:36 and frozen golden logs.
 *
 * @param {GameRun} run
 * @param {boolean} [post]
 * @returns {Set<string>}
 */
function reservedTiles(run, post) {
  return new Set([
    ...(samePosition(run.explorer, run.gate) ? [] : [positionKey(run.gate)]),
    ...run.windways.map((w) => positionKey(w.source)),
    ...(post ? [] : run.echoes.filter((e) => !e.collected).map(positionKey))
  ]);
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
  // Reserved tiles also bound every distance (N-27).
  const reserved = reservedTiles(run);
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
        .sort((left, right) => (positionKey(left) < positionKey(right) ? -1 : 1));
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
  const taken = new Set(run.wardens.flatMap((other) => (other === warden ? [run.explorer] : [other, other.next])).map(positionKey));
  const reserved = reservedTiles(run, true);
  const [row, col] = /** @type {string} */ (
    [...distancesFrom(run.labyrinth, warden.spawn).keys()]
      .filter((tile) => !taken.has(tile))
      .sort((a, b) => +reserved.has(a) - +reserved.has(b))[0]
  )
    .split(",")
    .map(Number);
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
  const d = DIRECTIONS.find((x) => x.name === run.lastDirection);
  /** @type {Position} */
  let t = run.explorer;
  for (let s = 0; d && s < INTERCEPT_STEPS; s += 1) {
    const n = { row: t.row + d.row, col: t.col + d.col };
    if (!isPassage(run.labyrinth, n)) break;
    t = n;
  }
  return t;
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

/** @param {RunConfigInput} input @returns {RunConfig} */
function normalizeConfig(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("createRun options must be an object.");
  }
  const keys = "size echoCount wardenCount vitality pulses attempt gateWarden ruleset rules fallback".split(" ");
  for (const [name, value] of Object.entries(input)) {
    const idx = keys.indexOf(name);
    if (idx < 0 || (value !== undefined && (idx < 6 ? !Number.isFinite(value) : idx === 6 && typeof value !== "boolean"))) {
      throw new Error(`createRun option "${name}" is invalid.`);
    }
  }
  /** @param {"size" | "echoCount" | "wardenCount" | "vitality" | "pulses"} k @param {number} min @param {number} max */
  const clamp = (k, min, max) => clampInteger(input[k], DEFAULT_CONFIG[k], min, max);
  let size = clamp("size", 7, 25);
  if (size % 2 === 0) size += 1;
  const { atlasRegionId, revision, label } = input.ruleset ?? {};
  const { twist, windwayAcceptor, twistCounts, huntDistance, interceptRadius, spawnMinimum, questions } = input.rules ?? {};
  const { windways, tideDoors, signalBells } = twistCounts ?? {};
  if (
    [atlasRegionId, revision, label].some((part) => typeof part !== "string") ||
    !"none echo-hush windways echo-bridges tide-doors warden-bells".split(" ").includes(twist) ||
    windwayAcceptor !== "current" ||
    ![windways, tideDoors, signalBells, huntDistance, interceptRadius, spawnMinimum].every((n) => Number.isInteger(n) && n > 0) ||
    spawnMinimum <= interceptRadius
  ) {
    throw new Error("Run rules row is invalid.");
  }
  return {
    size,
    echoCount: clamp("echoCount", 0, 8),
    wardenCount: clamp("wardenCount", 0, 6),
    vitality: clamp("vitality", 1, 9),
    pulses: clamp("pulses", 0, 5),
    ...(input.gateWarden === true && { gateWarden: true }),
    ruleset: { atlasRegionId, revision, label },
    rules: { twist, windwayAcceptor, twistCounts: { windways, tideDoors, signalBells }, huntDistance, interceptRadius, spawnMinimum, ...(questions === true && { questions }) }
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
  const L = Array.from({ length: size }, () => Array(size).fill(0));
  const stack = [[1, 1]];
  L[1][1] = 1;
  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    // Odd coordinates on an odd-sized grid never land on the outer wall.
    const cand = DIRECTIONS.filter((d) => L[r + d.row * 2]?.[c + d.col * 2] === 0);
    if (!cand.length) {
      stack.pop();
      continue;
    }
    const d = cand[Math.floor(random() * cand.length)];
    const nr = r + d.row * 2;
    const nc = c + d.col * 2;
    L[r + d.row][c + d.col] = L[nr][nc] = 1;
    stack.push([nr, nc]);
  }
  const lc = [];
  for (let r = 1; r < size - 1; r += 1) {
    for (let c = 1; c < size - 1; c += 1) {
      if (L[r][c] !== 1 && (L[r][c - 1] === 1 && L[r][c + 1] === 1) !== (L[r - 1][c] === 1 && L[r + 1][c] === 1)) {
        lc.push([r, c]);
      }
    }
  }
  shuffle(lc, random);
  for (const [r, c] of lc.slice(0, loops)) L[r][c] = 1;
  return L;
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
  let s = 2166136261;
  for (let i = 0; i < seed.length; i += 1) s = Math.imul(s ^ seed.charCodeAt(i), 16777619);
  return () => {
    let t = (s = (s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
