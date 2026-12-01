import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen1/game-session.js";
import {
  RUN_REPLAY_MAX_ECHOES,
  RUN_REPLAY_MAX_SCORE,
  normalizeRunReplay
} from "../src/game/run-replay-contract.js";
import {
  RunReplayError,
  buildRunReplayTimeline,
  terminalFacts
} from "../src/game/run-replay.js";
import { QUEST_LEVELS, getLabyrinthConfig } from "../src/questions/quest-levels.js";
import {
  offlineReplayConfigFor,
  verifyOfflineRunReplay,
  verifyRunReplay
} from "../server/run-replay.js";
import {
  GOLDEN_QUESTION,
  goldenRuleset
} from "../scripts/generate-golden-run-logs.mjs";
import { ENGINES } from "./helpers/engine-bindings.js";

// One test per restriction row of the rebuild plan section 4. Each test pins a
// guard: remove the guard and the test goes red.

/** @typedef {import("../src/game/engine-gen1/game-session.js").GameRun} Run */

const STEP = /** @type {const} */ ({
  up: [-1, 0],
  right: [0, 1],
  down: [1, 0],
  left: [0, -1]
});

/** @param {{ row: number, col: number }} position */
const key = (position) => `${position.row},${position.col}`;

/**
 * Shortest open-passage path as Move directions. The classic ruleset has no Windway.
 * @param {Run} run
 * @param {{ row: number, col: number }} target
 */
function pathTo(run, target) {
  const start = { row: run.explorer.row, col: run.explorer.col };
  /** @type {Map<string, Array<keyof typeof STEP>>} */
  const paths = new Map([[key(start), []]]);
  const queue = [start];
  for (const current of queue) {
    for (const [name, [dRow, dCol]] of Object.entries(STEP)) {
      const next = { row: current.row + dRow, col: current.col + dCol };
      if (run.labyrinth[next.row]?.[next.col] !== 1 || paths.has(key(next))) continue;
      paths.set(key(next), [
        ...(paths.get(key(current)) ?? []),
        /** @type {keyof typeof STEP} */ (name)
      ]);
      queue.push(next);
    }
  }
  const path = paths.get(key(target));
  if (!path) throw new Error("The target is not reachable.");
  return path;
}

/** @param {Run} run @returns {Map<string, number>} */
function distancesFromStart(run) {
  const distances = new Map([[key(run.explorer), 0]]);
  const queue = [{ row: run.explorer.row, col: run.explorer.col }];
  for (const current of queue) {
    for (const [dRow, dCol] of Object.values(STEP)) {
      const next = { row: current.row + dRow, col: current.col + dCol };
      if (run.labyrinth[next.row]?.[next.col] !== 1 || distances.has(key(next))) continue;
      distances.set(key(next), (distances.get(key(current)) ?? 0) + 1);
      queue.push(next);
    }
  }
  return distances;
}

/** @param {Record<string, unknown>} [config] */
function quietRun(config = {}, create = createRun) {
  return create("RESTRICTION-GUARDS", { size: 15, echoCount: 3, wardenCount: 0, ...config });
}

/** A Run in a Warden Challenge over `question`. @param {Record<string, unknown>} question */
function challengeRun(question) {
  const run = createRun("RESTRICTION-CHALLENGE", { size: 15, echoCount: 2, wardenCount: 2, vitality: 3 });
  return /** @type {Run} */ (/** @type {unknown} */ ({
    ...run,
    status: "challenge",
    challenge: {
      kind: "warden",
      wardenId: run.wardens[0].id,
      question,
      attempt: 0,
      feedback: null,
      hintRevealed: false
    }
  }));
}

const QUESTION = {
  id: "guard-question",
  prompt: "Pick a.",
  choices: [
    { id: "a", label: "A" },
    { id: "b", label: "B" }
  ],
  answerId: "a",
  hint: "a",
  explanation: "a is right.",
  difficultyBand: "foundation",
  topicId: "arithmetic",
  learningObjectiveId: "scout-equal-groups"
};

describe("R-09 reveal radius and monotone reveal (B-35)", () => {
  it("reveals the radius-2 diamond around every tile the Explorer stood on, and never forgets one", () => {
    let run = quietRun();
    /** @type {Array<{ row: number, col: number }>} */
    const stood = [{ row: run.explorer.row, col: run.explorer.col }];
    const known = (/** @type {Run} */ current) => new Set(current.revealed);
    const diamond = (/** @type {Array<{ row: number, col: number }>} */ tiles) => {
      const expected = new Set();
      for (const tile of tiles) {
        for (let row = tile.row - 2; row <= tile.row + 2; row += 1) {
          for (let col = tile.col - 2; col <= tile.col + 2; col += 1) {
            const inside = run.labyrinth[row]?.[col] !== undefined;
            if (inside && Math.abs(row - tile.row) + Math.abs(col - tile.col) <= 2) {
              expected.add(`${row},${col}`);
            }
          }
        }
      }
      return expected;
    };
    expect(known(run)).toEqual(diamond(stood));
    const far = [...distancesFromStart(run)].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
    for (const direction of pathTo(run, { row: far[0], col: far[1] }).slice(0, 8)) {
      run = applyAction(run, { type: "move", direction });
      stood.push({ row: run.explorer.row, col: run.explorer.col });
      expect(known(run)).toEqual(diamond(stood));
    }
  });
});

describe("R-17 generation 1 Warden spawn minimum (B-124)", () => {
  it.each([15, 21])("spawns every Warden at least floor(0.6 x size) steps from the start on a %i board", (size) => {
    const minimum = Math.max(5, Math.floor(size * 0.6));
    for (let index = 1; index <= 30; index += 1) {
      const run = createRun(`SPAWN-${index}`, { size, echoCount: 3, wardenCount: 2 });
      const distances = distancesFromStart(run);
      for (const warden of run.wardens) {
        expect(distances.get(key(warden)), `seed SPAWN-${index}`).toBeGreaterThanOrEqual(minimum);
      }
    }
  });
});

describe.each(ENGINES)("$name", ({ createRun }) => {
  describe("R-19 start Vitality clamp (B-125)", () => {
    it.each([
      [0, 1],
      [1, 1],
      [9, 9],
      [10, 9]
    ])("starts a Run with Vitality %i at %i", (requested, expected) => {
      const run = createRun("VITALITY", { vitality: requested });
      expect(run.explorer.vitality).toBe(expected);
      expect(run.explorer.maxVitality).toBe(expected);
    });
  });
});

describe.each(ENGINES)("$name", ({ createRun, applyAction }) => {
  describe("R-25 the Gate stays closed until every Echo is collected (B-36)", () => {
    it("opens the Gate only on the Move that collects the last Echo", () => {
      let run = quietRun({}, createRun);
      let sawPartial = false;
      while (run.status === "active" && run.echoes.some((echo) => !echo.collected)) {
        const target = /** @type {{ row: number, col: number }} */ (run.echoes.find((echo) => !echo.collected));
        const route = pathTo(run, target);
        expect(route.length, "the route to the next Echo makes progress").toBeGreaterThan(0);
        for (const direction of route) {
          run = applyAction(run, { type: "move", direction });
          const collected = run.echoes.filter((echo) => echo.collected).length;
          sawPartial ||= collected > 0 && collected < run.echoes.length;
          expect(run.gate.open).toBe(collected === run.echoes.length);
        }
        expect(run.echoes.find((echo) => key(echo) === key(target))?.collected, "the route collects its target Echo").toBe(true);
      }
      expect(sawPartial).toBe(true);
      expect(run.gate.open).toBe(true);
    });
  });
});

describe.each(ENGINES)("$name", ({ createRun, applyAction }) => {
  describe("R-28 a terminal Run accepts no Move (B-38)", () => {
    it.each(["won", "lost"])("returns the same %s Run for every Move", (status) => {
      const run = /** @type {Run} */ ({ ...quietRun({}, createRun), status });
      for (const direction of /** @type {const} */ (["up", "right", "down", "left"])) {
        expect(applyAction(run, { type: "move", direction })).toBe(run);
      }
    });
  });
});

describe.each(ENGINES)("$name", ({ createRun, applyAction }) => {
  describe("R-31 a tick with a non-finite deltaMs is a no-op (B-130)", () => {
    it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
      "ignores a tick of %s",
      (deltaMs) => {
        const run = quietRun({}, createRun);
        const next = applyAction(run, { type: "tick", deltaMs });
        expect(next.elapsedMs).toBe(0);
        expect(next).toBe(run);
      }
    );

    it("adds a finite tick and floors a negative tick at zero", () => {
      const run = quietRun({}, createRun);
      expect(applyAction(run, { type: "tick", deltaMs: 250 }).elapsedMs).toBe(250);
      expect(applyAction(run, { type: "tick", deltaMs: -5 }).elapsedMs).toBe(0);
    });
  });
});

describe("B-131 an answer is correct only for a non-empty string answerId equal to the Question's", () => {
  it("defeats the Warden for the matching answerId", () => {
    const next = applyAction(challengeRun(QUESTION), { type: "answer-question", answerId: "a" });
    expect(next.wardensDefeated).toBe(1);
    expect(next.status).toBe("active");
  });

  it.each([undefined, ""])("treats answerId %j as wrong", (answerId) => {
    const run = challengeRun(QUESTION);
    const next = applyAction(run, /** @type {never} */ ({ type: "answer-question", answerId }));
    expect(next.wardensDefeated).toBe(0);
    expect(next.explorer.vitality).toBe(run.explorer.vitality - 1);
  });

  // These answerIds already differ from the Question answerId, so they pass without the guard.
  it.each([7, null, "b"])("baseline checks: answerId %j is wrong", (answerId) => {
    const run = challengeRun(QUESTION);
    const next = applyAction(run, /** @type {never} */ ({ type: "answer-question", answerId }));
    expect(next.wardensDefeated).toBe(0);
    expect(next.explorer.vitality).toBe(run.explorer.vitality - 1);
  });

  it.each([undefined, ""])("never matches a Question whose answerId is %j", (answerId) => {
    const run = challengeRun({ ...QUESTION, answerId });
    const next = applyAction(run, /** @type {never} */ ({ type: "answer-question", answerId }));
    expect(next.wardensDefeated).toBe(0);
    expect(next.explorer.vitality).toBe(run.explorer.vitality - 1);
  });
});

describe("createRun option validation", () => {
  it("rejects an unknown ruleset revision", () => {
    expect(() =>
      createRun("OPTIONS", { ruleset: { atlasRegionId: "foundation", revision: "no-such-v9" } })
    ).toThrow("Run ruleset identity is invalid.");
  });

  it("rejects an unknown option", () => {
    expect(() => createRun("OPTIONS", /** @type {never} */ ({ wardens: 3 }))).toThrow(
      'createRun does not know the option "wardens".'
    );
  });

  it.each(["size", "echoCount", "wardenCount", "vitality", "pulses"])(
    "rejects a %s that is not a finite number",
    (name) => {
      for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "9", null]) {
        expect(() => createRun("OPTIONS", /** @type {never} */ ({ [name]: value }))).toThrow(
          `createRun option "${name}" must be a finite number.`
        );
      }
    }
  );

  it("rejects a gateWarden that is not a boolean", () => {
    expect(() => createRun("OPTIONS", /** @type {never} */ ({ gateWarden: "yes" }))).toThrow(
      'createRun option "gateWarden" must be a boolean.'
    );
  });

  it("accepts absent options and keeps the range clamps", () => {
    expect(() => createRun("OPTIONS", { size: undefined })).not.toThrow();
    expect(createRun("OPTIONS", { size: 99 }).labyrinth).toHaveLength(25);
    expect(createRun("OPTIONS", { size: 3 }).labyrinth).toHaveLength(9);
  });
});

/** @param {string} name */
function loadGolden(name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/golden-run-logs/${name}.json`, import.meta.url), "utf8"));
}

const classic = loadGolden("classic-v1-1");
const hush = loadGolden("echo-hush-v1-1");

const verifyV1 = (/** @type {unknown} */ log) =>
  verifyRunReplay(log, {
    seed: classic.seed,
    config: {
      ...getLabyrinthConfig(classic.levelId, classic.labyrinthNumber),
      ruleset: goldenRuleset(classic.revision, classic.labyrinthNumber)
    },
    questionFor: () => GOLDEN_QUESTION
  });
const verifyV2 = (/** @type {unknown} */ log) =>
  verifyOfflineRunReplay(log, {
    seed: hush.seed,
    config: offlineReplayConfigFor(hush.levelId, hush.labyrinthNumber, hush.revision),
    questionForRevision: (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null)
  });

/**
 * Index of the first action after which the Run waits in a Challenge.
 * @param {any} golden
 */
function firstChallengeIndex(golden) {
  /** @type {Run[]} */
  const states = [];
  const onStep = (/** @type {Run} */ run, /** @type {unknown} */ action) => {
    if (action) states.push(run);
  };
  if (golden.logVersion === 1) {
    verifyRunReplay(golden.log, {
      seed: golden.seed,
      config: {
        ...getLabyrinthConfig(golden.levelId, golden.labyrinthNumber),
        ruleset: goldenRuleset(golden.revision, golden.labyrinthNumber)
      },
      questionFor: () => GOLDEN_QUESTION,
      onStep
    });
  } else {
    verifyOfflineRunReplay(golden.log, {
      seed: golden.seed,
      config: offlineReplayConfigFor(golden.levelId, golden.labyrinthNumber, golden.revision),
      questionForRevision: () => GOLDEN_QUESTION,
      onStep
    });
  }
  const index = states.findIndex((state) => state.status === "challenge");
  if (index < 0) throw new Error("The golden log holds no Challenge.");
  return index;
}

/** @param {any} golden @param {Record<string, unknown>} extra */
function withEntry(golden, extra) {
  const last = golden.log.actions.at(-1).elapsedMs;
  return { ...golden.log, actions: [...golden.log.actions, { elapsedMs: last, ...extra }] };
}

describe("R-11 and R-14 the server rejects a bad version 1 log with its exact reason (B-32, B-136)", () => {
  it("accepts the golden log", () => {
    expect(verifyV1(classic.log).status).toBe("won");
  });

  it("R-11 rejects an action after the terminal state", () => {
    expect(() => verifyV1(withEntry(classic, { type: "move", direction: "up" }))).toThrow(
      "An action cannot appear after the Run reached a terminal state."
    );
  });

  it("R-11 rejects time that advances during a Warden Challenge", () => {
    const index = firstChallengeIndex(classic);
    const actions = classic.log.actions.slice(0, index + 1);
    const late = { type: "move", direction: "up", elapsedMs: actions.at(-1).elapsedMs + 1000 };
    expect(() => verifyV1({ ...classic.log, actions: [...actions, late] })).toThrow(
      "Run elapsed time cannot advance during a Warden Challenge."
    );
  });

  it("R-14 rejects a no-op action", () => {
    const blocked = { type: "move", direction: "up", elapsedMs: 0 };
    expect(() => verifyV1({ ...classic.log, actions: [blocked] })).toThrow(
      "Run Action Log contains an impossible or no-op action."
    );
  });
});

describe("R-13 the server rejects a bad version 2 log with its exact reason (B-123, B-136)", () => {
  it("accepts the golden log", () => {
    expect(verifyV2(hush.log).status).toBe("won");
  });

  it("rejects an action after the terminal state", () => {
    expect(() => verifyV2(withEntry(hush, { type: "move", direction: "up" }))).toThrow(
      "An action cannot appear after the Run reached a terminal state."
    );
  });

  it("rejects time that advances during a Warden Challenge", () => {
    const index = firstChallengeIndex(hush);
    const actions = hush.log.actions.slice(0, index + 1);
    const late = { type: "move", direction: "up", elapsedMs: actions.at(-1).elapsedMs + 1000 };
    expect(() => verifyV2({ ...hush.log, actions: [...actions, late] })).toThrow(
      "Run elapsed time cannot advance during a Warden Challenge."
    );
  });

  it("rejects a no-op action", () => {
    const blocked = { type: "move", direction: "up", elapsedMs: 0 };
    expect(() => verifyV2({ ...hush.log, actions: [blocked] })).toThrow(
      "Run Action Log contains an impossible or no-op action."
    );
  });
});

/**
 * The golden version 1 log as a device-local Run Replay.
 * @param {any} golden
 */
function deviceReplay(golden) {
  /** @type {Run | null} */
  let last = null;
  verifyRunReplay(golden.log, {
    seed: golden.seed,
    config: {
      ...getLabyrinthConfig(golden.levelId, golden.labyrinthNumber),
      ruleset: goldenRuleset(golden.revision, golden.labyrinthNumber)
    },
    questionFor: () => GOLDEN_QUESTION,
    onStep: (run) => {
      last = run;
    }
  });
  const actions = golden.log.actions.map((/** @type {Record<string, any>} */ entry) => {
    if (entry.type === "answer-question") {
      return {
        type: "challenge-outcome",
        outcome: entry.answerId === GOLDEN_QUESTION.answerId ? "correct" : "wrong",
        elapsedMs: entry.elapsedMs
      };
    }
    if (entry.type === "skip-question") {
      return { type: "challenge-outcome", outcome: "skip", elapsedMs: entry.elapsedMs };
    }
    return entry;
  });
  return { version: 1, actions, terminal: terminalFacts(/** @type {Run} */ (/** @type {unknown} */ (last))) };
}

/** @param {unknown} replay */
function buildTimeline(replay) {
  return buildRunReplayTimeline({
    seed: classic.seed,
    questLevelId: classic.levelId,
    labyrinthNumber: classic.labyrinthNumber,
    atlasRegionId: classic.atlasRegionId,
    rulesetRevision: classic.revision,
    replay
  });
}

describe("R-23 device-local replay guards (B-33)", () => {
  /** @type {ReturnType<typeof deviceReplay>} */
  let replay;
  beforeAll(() => {
    replay = deviceReplay(classic);
  });

  it("builds the timeline of the golden log", () => {
    expect(buildTimeline(replay).terminal).toEqual(replay.terminal);
  });

  it("rejects an action after the terminal state", () => {
    const extra = { type: "move", direction: "up", elapsedMs: replay.actions.at(-1).elapsedMs };
    const error = (() => {
      try {
        buildTimeline({ ...replay, actions: [...replay.actions, extra] });
      } catch (thrown) {
        return thrown;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(RunReplayError);
    expect(/** @type {Error} */ (error).message).toBe(
      "Run Replay contains an impossible or unchanged action."
    );
  });

  it("rejects a time advance after the terminal state with the terminal message", () => {
    const later = { type: "move", direction: "up", elapsedMs: replay.actions.at(-1).elapsedMs + 1 };
    const terminal = { ...replay.terminal, elapsedMs: later.elapsedMs };
    expect(() => buildTimeline({ ...replay, actions: [...replay.actions, later], terminal })).toThrow(
      "Run Replay contains actions after its terminal state."
    );
  });

  it("rejects an impossible action", () => {
    const blocked = { type: "move", direction: "up", elapsedMs: 0 };
    expect(() => buildTimeline({ ...replay, actions: [blocked, ...replay.actions] })).toThrow(
      "Run Replay contains an impossible or unchanged action."
    );
  });

  it("rejects a log that stops before the terminal state", () => {
    expect(() => buildTimeline({ ...replay, actions: replay.actions.slice(0, -1) })).toThrow(
      "Run Replay terminal facts do not match the retained Run Record."
    );
  });

  it("rejects a terminal that claims an escape without every Echo", () => {
    const terminal = { ...replay.terminal, echoesCollected: replay.terminal.echoTotal - 1 };
    expect(normalizeRunReplay({ ...replay, terminal })).toBeNull();
    expect(() => buildTimeline({ ...replay, terminal })).toThrow(RunReplayError);
  });

  it("rejects a defeat that keeps Vitality", () => {
    const terminal = { ...replay.terminal, outcome: "defeated", vitality: 1 };
    expect(normalizeRunReplay({ ...replay, terminal })).toBeNull();
  });
});

describe("B-132 normalizeTerminal bounds come from the ruleset configs", () => {
  const maxEchoes = Math.max(...QUEST_LEVELS.flatMap((level) => level.progression.echoCounts));
  const maxWardens = Math.max(...QUEST_LEVELS.flatMap((level) => level.progression.wardenCounts));
  /** @type {ReturnType<typeof deviceReplay>} */
  let replay;
  beforeAll(() => {
    replay = deviceReplay(classic);
  });
  /** @param {Record<string, unknown>} terminal */
  const normalize = (terminal) => normalizeRunReplay({ ...replay, terminal: { ...replay.terminal, ...terminal } });

  it("derives the constants from the largest Echo count and the largest reachable score", () => {
    expect(RUN_REPLAY_MAX_ECHOES).toBe(maxEchoes);
    expect(RUN_REPLAY_MAX_ECHOES).toBe(8);
    // 50 per Echo, 100 per Warden, 500 for the Gate.
    expect(RUN_REPLAY_MAX_SCORE).toBe(maxEchoes * 50 + maxWardens * 100 + 500);
    expect(RUN_REPLAY_MAX_SCORE).toBe(1500);
  });

  it("keeps a Warden Bells terminal at 5 Vitality (Advanced band +1)", () => {
    expect(normalize({ vitality: 5 })?.terminal.vitality).toBe(5);
    expect(normalize({ vitality: 6 })).toBeNull();
  });

  it("keeps a maximum-score Run on the largest shipped config within the constants", () => {
    const level = QUEST_LEVELS.at(-1);
    const labyrinthNumber = 20; // the last Difficulty Band, and a Gate Warden milestone
    const config = getLabyrinthConfig(level?.id, labyrinthNumber);
    expect(config.echoCount).toBe(maxEchoes);
    expect(config.wardenCount).toBe(maxWardens);
    expect("gateWarden" in config && config.gateWarden).toBe(true);
    let run = createRun("MAX-SCORE", config);
    const answer = (/** @type {Run} */ current) => {
      const asked = current.challenge?.question
        ? current
        : applyAction(current, { type: "provide-question", question: { ...QUESTION } });
      return applyAction(asked, { type: "answer-question", answerId: "a" });
    };
    for (let step = 0; step < 20000 && run.status !== "won"; step += 1) {
      expect(run.status, `step ${step}`).not.toBe("lost");
      if (run.status === "challenge") {
        run = answer(run);
        continue;
      }
      const target =
        run.echoes.find((echo) => !echo.collected) ??
        run.wardens[0] ??
        run.gate;
      const direction = pathTo(run, target)[0];
      expect(direction, `step ${step} has a route`).toBeDefined();
      run = applyAction(run, { type: "move", direction });
    }
    expect(run.status).toBe("won");
    expect(run.wardensDefeated).toBe(maxWardens);
    expect(run.echoes.filter((echo) => echo.collected)).toHaveLength(maxEchoes);
    expect(run.score).toBeLessThanOrEqual(RUN_REPLAY_MAX_SCORE);
    expect(run.score).toBe(RUN_REPLAY_MAX_SCORE);
  });

  it.each([
    [RUN_REPLAY_MAX_ECHOES, true],
    [RUN_REPLAY_MAX_ECHOES + 1, false],
    [1, true],
    [0, false],
    [-1, false]
  ])("echoTotal %i is accepted: %s", (echoTotal, accepted) => {
    const terminal = normalize({ echoTotal, echoesCollected: echoTotal });
    expect(terminal !== null).toBe(accepted);
  });

  it.each([
    [RUN_REPLAY_MAX_SCORE, true],
    [RUN_REPLAY_MAX_SCORE + 1, false],
    [0, true],
    [-1, false]
  ])("score %i is accepted: %s", (score, accepted) => {
    expect(normalize({ score }) !== null).toBe(accepted);
  });
});
