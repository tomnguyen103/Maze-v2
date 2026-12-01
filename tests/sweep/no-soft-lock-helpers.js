import { expect } from "vitest";
import { applyAction, createRun } from "../../src/game/engine-gen1/game-session.js";
import { actionAdvancedRun } from "../../src/game/engine-gen1/helpers.js";
import { normalizeKnownRunRuleset } from "../../src/game/run-ruleset.js";
import {
  QUEST_LEVELS,
  getLabyrinthConfig
} from "../../src/questions/quest-levels.js";

// Shared by tests/no-soft-lock.test.js (the gate sample) and
// tests/sweep/no-soft-lock.sweep.test.js (the exhaustive cases).

/** @typedef {ReturnType<typeof createRun>} TestRun */
/** @typedef {{ createRun: typeof createRun, applyAction: typeof applyAction }} TestEngine */

/** @type {TestEngine} */
const GENERATION_ONE = { createRun, applyAction };
/** @typedef {[row: number, col: number, mask: number, phase: number]} OracleState */

export const LABYRINTH_COUNT = 20;
/** Enough Vitality that Warden contact never defeats the Explorer during the search. */
const ENGINE_VITALITY = 99;
const GATE_ENGINE_MAX_SIZE = 15;
export const MOVES = /** @type {const} */ ([
  ["up", -1, 0],
  ["right", 0, 1],
  ["down", 1, 0],
  ["left", 0, -1]
]);

/**
 * Exact state oracle for US-01. A state is (position, Echo mask, Tide phase).
 * Forward search over-approximates play: a Pulse may flip the Tide phase at
 * any time. Rescue search uses Move edges only, so it under-approximates play.
 * A state that the forward search reaches and the rescue search misses is a
 * trap.
 *
 * Generation 2 carries the Explorer only on an entry in the Windway direction
 * (ADR 0070, rule 6), so `directional` keys each Windway by that direction.
 * Generation 2 also sets the Tide phase from the Move count (ADR 0070, rule 7).
 * For such a Run the phase is `(moves + tideOffset) % (2 * tidePeriod)`, and each
 * Move or Pulse adds 1. Generation 1 flips its two phases on each Move or Pulse.
 *
 * @param {TestRun} run
 * @param {boolean} [directional]
 */
export function exploreStates(run, directional = false) {
  const revision = run.ruleset.revision;
  const width = run.labyrinth[0].length;
  const key = (/** @type {number} */ row, /** @type {number} */ col) =>
    row * width + col;
  const echoKeys = run.echoes.map((echo) => key(echo.row, echo.col));
  const fullMask = (1 << echoKeys.length) - 1;
  const windways = new Map(
    revision.startsWith("windways-")
      ? run.windways.map((windway) => [
          key(windway.source.row, windway.source.col) + (directional ? `:${windway.direction}` : ""),
          windway.destination
        ])
      : []
  );
  const bridges = revision === "echo-bridges-v1" ? run.echoBridges : [];
  const tides = revision.startsWith("tide-doors-") ? run.tideDoors : [];
  const { tidePeriod: period = 0, tideOffset = 0 } = tideClock(run);
  const cycle = tides.length === 0 ? 1 : period > 0 ? 2 * period : 2;
  /** @type {(door: { open: boolean }, phase: number) => boolean} */
  const tideOpen = period > 0
    ? (_door, phase) => Math.floor(phase / period) % 2 === 0
    : (door, phase) => (phase === 0 ? door.open : !door.open);
  const isPassage = (/** @type {number} */ row, /** @type {number} */ col) =>
    run.labyrinth[row]?.[col] === 1;

  /**
   * @param {{ from: { row: number, col: number }, to: { row: number, col: number } }[]} shortcuts
   * @param {(shortcut: any) => boolean} isOpen
   * @param {number} row
   * @param {number} col
   * @param {number} wallRow
   * @param {number} wallCol
   */
  const crossing = (shortcuts, isOpen, row, col, wallRow, wallCol) => {
    for (const shortcut of shortcuts) {
      if (!isOpen(shortcut)) continue;
      const midRow = (shortcut.from.row + shortcut.to.row) / 2;
      const midCol = (shortcut.from.col + shortcut.to.col) / 2;
      if (midRow !== wallRow || midCol !== wallCol) continue;
      if (shortcut.from.row === row && shortcut.from.col === col) return shortcut.to;
      if (shortcut.to.row === row && shortcut.to.col === col) return shortcut.from;
    }
    return null;
  };

  /** @returns {OracleState | null} */
  const move = (
    /** @type {OracleState} */ [row, col, mask, phase],
    /** @type {number} */ dRow,
    /** @type {number} */ dCol,
    /** @type {string} */ name
  ) => {
    const targetRow = row + dRow;
    const targetCol = col + dCol;
    const bridge = crossing(
      bridges,
      (shortcut) => ((mask >> shortcut.echoIndex) & 1) === 1,
      row,
      col,
      targetRow,
      targetCol
    );
    const tide = crossing(
      tides,
      (shortcut) => tideOpen(shortcut, phase),
      row,
      col,
      targetRow,
      targetCol
    );
    if (!isPassage(targetRow, targetCol) && !bridge && !tide) return null;
    const windway = windways.get(key(targetRow, targetCol) + (directional ? `:${name}` : ""));
    if (!bridge && !tide && windway && !isPassage(windway.row, windway.col)) {
      return null;
    }
    const destination = bridge ?? tide ?? windway ?? { row: targetRow, col: targetCol };
    const echoIndex = echoKeys.indexOf(key(destination.row, destination.col));
    const nextMask = echoIndex >= 0 ? mask | (1 << echoIndex) : mask;
    return [destination.row, destination.col, nextMask, (phase + 1) % cycle];
  };

  const stateKey = (/** @type {OracleState} */ [row, col, mask, phase]) =>
    (key(row, col) * 512 + mask) * cycle + phase;
  /** @type {OracleState} */
  const start = [run.explorer.row, run.explorer.col, 0, period > 0 ? tideOffset % cycle : 0];
  /** @type {Map<number, { state: OracleState, parent: number | null, direction: string | null }>} */
  const seen = new Map([[stateKey(start), { state: start, parent: null, direction: null }]]);
  /** @type {Map<number, number[]>} */
  const predecessors = new Map();
  const queue = [start];
  /** @type {number[]} */
  const wins = [];

  for (let index = 0; index < queue.length; index += 1) {
    const state = queue[index];
    const current = stateKey(state);
    if (state[2] === fullMask && state[0] === run.gate.row && state[1] === run.gate.col) {
      wins.push(current);
      continue;
    }
    for (const [direction, dRow, dCol] of MOVES) {
      const next = move(state, dRow, dCol, direction);
      if (!next) continue;
      const nextKey = stateKey(next);
      const list = predecessors.get(nextKey) ?? [];
      list.push(current);
      predecessors.set(nextKey, list);
      if (!seen.has(nextKey)) {
        seen.set(nextKey, { state: next, parent: current, direction });
        queue.push(next);
      }
    }
    if (tides.length > 0) {
      /** @type {OracleState} */
      const pulsed = [state[0], state[1], state[2], (state[3] + 1) % cycle];
      const pulsedKey = stateKey(pulsed);
      if (!seen.has(pulsedKey)) {
        seen.set(pulsedKey, { state: pulsed, parent: current, direction: null });
        queue.push(pulsed);
      }
    }
  }

  const rescued = new Set(wins);
  const rescueQueue = [...wins];
  for (let index = 0; index < rescueQueue.length; index += 1) {
    for (const previous of predecessors.get(rescueQueue[index]) ?? []) {
      if (!rescued.has(previous)) {
        rescued.add(previous);
        rescueQueue.push(previous);
      }
    }
  }

  for (const [trapKey, entry] of seen) {
    if (rescued.has(trapKey)) continue;
    /** @type {string[]} */
    const path = [];
    for (let at = seen.get(trapKey); at?.parent !== null && at; at = seen.get(at.parent)) {
      path.unshift(at.direction ?? "pulse");
    }
    return { trap: entry.state, path, states: seen.size };
  }
  return { trap: null, path: [], states: seen.size };
}

/**
 * Generation 2 Runs carry the Tide clock (ADR 0070, rule 7). Generation 1 Runs do not.
 *
 * @param {TestRun} run
 * @returns {{ tidePeriod?: number, tideOffset?: number }}
 */
const tideClock = (run) => /** @type {any} */ (run);

/** @param {TestRun} run */
const tidePosition = (run) => {
  const { tidePeriod = 0, tideOffset = 0 } = tideClock(run);
  return tidePeriod ? (run.moves + tideOffset) % (2 * tidePeriod) : 0;
};

export const WINDWAYS_V1 = normalizeKnownRunRuleset({
  atlasRegionId: "developing",
  revision: "windways-v1"
});

/**
 * Every shipped Labyrinth configuration, grouped by ruleset and board size.
 *
 * @param {(labyrinthNumber: number) => { atlasRegionId: string, revision: string, label: string }} rulesetFor
 */
export function shippedConfigsBySize(rulesetFor) {
  /** @type {Map<string, { ruleset: any, size: number, configs: { levelId: string, labyrinthNumber: number, config: any }[] }>} */
  const groups = new Map();
  for (let labyrinthNumber = 1; labyrinthNumber <= LABYRINTH_COUNT; labyrinthNumber += 1) {
    const ruleset = rulesetFor(labyrinthNumber);
    for (const level of QUEST_LEVELS) {
      const config = getLabyrinthConfig(level.id, labyrinthNumber);
      const groupKey = `${ruleset.revision}|${ruleset.atlasRegionId}|${config.size}`;
      const group = groups.get(groupKey) ?? { ruleset, size: config.size, configs: [] };
      group.configs.push({ levelId: level.id, labyrinthNumber, config });
      groups.set(groupKey, group);
    }
  }
  return [...groups.values()];
}

/**
 * @param {ReturnType<typeof shippedConfigsBySize>} groups
 * @param {number} seedsPerSize
 * @param {Pick<TestEngine, "createRun">} [engine]
 */
export function sweep(groups, seedsPerSize, engine = GENERATION_ONE) {
  /** @type {string[]} */
  const traps = [];
  let runs = 0;
  for (const group of groups) {
    for (let seedIndex = 0; seedIndex < seedsPerSize; seedIndex += 1) {
      const { levelId, labyrinthNumber, config } =
        group.configs[seedIndex % group.configs.length];
      const seed = `NSL-${levelId}-${labyrinthNumber}-${seedIndex}`;
      const run = engine.createRun(seed, { ...config, ruleset: group.ruleset });
      runs += 1;
      const { trap } = exploreStates(run, engine.createRun !== createRun);
      if (trap) {
        traps.push(
          `${group.ruleset.revision} size ${group.size} seed ${seed} trap ${JSON.stringify(trap)}`
        );
      }
    }
  }
  return { traps, runs };
}

/**
 * Sampled engine cross-check for US-01. Each state is a Run that `applyAction`
 * returns, and the search keeps the Wardens, so hunting, contact, and the Gate
 * Warden Challenge run as shipped. The caller gives the Explorer enough Vitality
 * that contact never defeats it: a defeat is not a trap. The state key leaves
 * out Warden positions, Warden modes, `signalBells.spent`, and the last Move
 * direction, so each key follows the first path that reaches it; spent bells
 * never alter passage geometry, and Challenge transitions already change `status`.
 * The search therefore samples the reachable states and does not prove that
 * none is trapped. A Gate Warden Challenge gets one correct answer, which is the shortest rescue. The search
 * expands every Move, every Pulse, and every Ring Bell that spends a turn. A
 * state that reaches no won state is a trap.
 *
 * @param {TestRun} start
 * @param {Pick<TestEngine, "applyAction">} [engine]
 */
export function engineTrap(start, engine = GENERATION_ONE) {
  const { applyAction } = engine;
  /** @param {TestRun} run */
  const stateKey = (run) =>
    JSON.stringify([
      run.explorer.row,
      run.explorer.col,
      run.echoes.map((echo) => echo.collected),
      run.gate,
      run.tideDoors.map((door) => door.open),
      // Generation 2 Tide position: the same open doors can close after a different number of Moves.
      tidePosition(run),
      run.echoBridges,
      run.status,
      run.challenge ? (run.challenge.kind ?? "warden") : "",
      run.pulses
    ]);
  const startKey = stateKey(start);
  /** @type {Set<string>} */
  const seen = new Set([startKey]);
  /** @type {Set<string>} */
  const won = new Set(start.status === "won" ? [startKey] : []);
  let challenged = start.status === "challenge";
  /** @type {Map<string, string[]>} */
  const parents = new Map();
  /** @type {Array<TestRun | undefined>} */
  const queue = [start];
  let head = 0;
  /** @param {TestRun} run */
  const successors = (run) => {
    if (run.status === "challenge") {
      const asked = applyAction(run, {
        type: "provide-question",
        question: {
          id: "engine-check",
          prompt: "Engine check",
          choices: [{ id: "a", label: "A" }],
          answerId: "a",
          explanation: "Engine check.",
          hint: "Engine check.",
          difficultyBand: "beginner",
          topicId: "engine-check",
          learningObjectiveId: "engine-check"
        }
      });
      return [applyAction(asked, { type: "answer-question", answerId: "a" })];
    }
    if (run.status !== "active") return [];
    const moves = MOVES.map(([direction]) =>
      applyAction(run, {
        type: "move",
        direction: /** @type {import("../../src/game/engine-gen1/game-session.js").Direction} */ (direction)
      })
    );
    const turns = /** @type {const} */ (["pulse", "ring-bell"])
      .map((type) => /** @type {[string, TestRun]} */ ([type, applyAction(run, { type })]))
      .filter(([type, next]) => actionAdvancedRun(run, next, { type }))
      .map(([, next]) => next);
    return [...moves, ...turns];
  };
  while (head < queue.length) {
    const run = /** @type {TestRun} */ (queue[head]);
    queue[head] = undefined;
    head += 1;
    const key = stateKey(run);
    for (const next of successors(run)) {
      const nextKey = stateKey(next);
      let list = parents.get(nextKey);
      if (!list) {
        list = [];
        parents.set(nextKey, list);
      }
      list.push(key);
      if (!seen.has(nextKey)) {
        seen.add(nextKey);
        if (next.status === "won") won.add(nextKey);
        if (next.status === "challenge") challenged = true;
        queue.push(next);
      }
    }
  }
  const rescued = new Set(won);
  const pending = [...rescued];
  while (pending.length > 0) {
    for (const parent of parents.get(/** @type {string} */ (pending.pop())) ?? []) {
      if (rescued.has(parent)) continue;
      rescued.add(parent);
      pending.push(parent);
    }
  }
  return {
    won: rescued.size > 0,
    trap: [...seen].find((key) => !rescued.has(key)) ?? null,
    challenged
  };
}

/**
 * The gate sample of one revision for the engine cross-check: the first
 * configuration of each size group, plus the first Gate Warden milestone
 * configuration (Labyrinth % 4 === 0) of the smallest size group that has one.
 * The milestone makes the Challenge branch of `engineTrap` run; the smallest
 * board keeps the exhaustive search inside the gate budget.
 *
 * @param {ReturnType<typeof shippedConfigsBySize>} groups the size groups of one revision
 * @returns {Array<{ group: ReturnType<typeof shippedConfigsBySize>[number], configs: ReturnType<typeof shippedConfigsBySize>[number]["configs"] }>}
 */
export function engineSampleConfigs(groups) {
  // The search cost grows steeply with board size once Wardens stay in play.
  // The gate samples the boards up to this size; the sweep runs every size.
  const bySize = groups
    .filter((group) => group.size <= GATE_ENGINE_MAX_SIZE)
    .sort((left, right) => left.size - right.size);
  const milestoneGroup = bySize.find((group) =>
    group.configs.some(({ labyrinthNumber }) => labyrinthNumber % 4 === 0)
  );
  return bySize.map((group) => {
    const milestone =
      group === milestoneGroup
        ? group.configs.find(({ labyrinthNumber }) => labyrinthNumber % 4 === 0)
        : undefined;
    return {
      group,
      configs: milestone && milestone !== group.configs[0] ? [group.configs[0], milestone] : [group.configs[0]]
    };
  });
}

/**
 * Plays the real engine search on each configuration of one size group and
 * returns the trap lines and the count of searches that reached a Challenge.
 *
 * @param {ReturnType<typeof shippedConfigsBySize>[number]} group
 * @param {ReturnType<typeof shippedConfigsBySize>[number]["configs"]} configs
 * @param {number} [seedsPerConfig] how many seeds each configuration plays
 * @param {TestEngine} [engine]
 * @returns {{ traps: string[], challenges: number }}
 */
export function engineCrossCheck(group, configs, seedsPerConfig = 1, engine = GENERATION_ONE) {
  /** @type {string[]} */
  const traps = [];
  let challenges = 0;
  for (const { levelId, labyrinthNumber, config } of configs) {
    for (let index = 0; index < seedsPerConfig; index += 1) {
      const seed = `ENGINE-${levelId}-${labyrinthNumber}${index === 0 ? "" : `-${index}`}`;
      const run = engine.createRun(seed, { ...config, ruleset: group.ruleset });
      const result = engineTrap({ ...run, explorer: { ...run.explorer, vitality: ENGINE_VITALITY } }, engine);
      expect(result.won).toBe(true);
      if (result.challenged) challenges += 1;
      if (result.trap) {
        traps.push(`${group.ruleset.revision} size ${group.size} seed ${seed} ${result.trap}`);
      }
    }
  }
  return { traps, challenges };
}
