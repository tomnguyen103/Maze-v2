import { describe, expect, it, vi } from "vitest";
import * as generationOne from "../src/game/engine-gen1/game-session.js";
import * as generationTwo from "../src/game/engine-gen2/entry.js";
import { validateRun } from "../src/game/engine-gen2/validator.js";
import { holdsQuestions, positionKey } from "../src/game/engine-gen2/helpers.js";
import { SUCCESSOR_BY_REVISION, SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { successorConfigRow } from "../src/game/engine-gen2/config-rows.js";
import { createFirstLightRun, FIRST_LIGHT_SEED, FIRST_LIGHT_SUCCESSOR_ROW } from "../src/game/first-light.js";
import {
  TACTICS_SUCCESSOR_ROWS,
  TACTICS_TRAIL_TWIST_IDS,
  createTacticsLabSession,
  listTacticsDrills
} from "../src/game/tactics-lab.js";
import { describeCompassState } from "../src/game/trail-compass.js";
import { ReplayInputError, verifyRunReplay } from "../server/run-replay.js";

// The suite mock loads generation 1. These rows need both engines, so this file routes by revision.
vi.mock("../src/game/engine-handle.js", async () => {
  const one = await import("../src/game/engine-gen1/game-session.js");
  const two = await import("../src/game/engine-gen2/entry.js");
  const { SUCCESSOR_REVISIONS: successors } = await import("../src/game/engine-gen2/successor-revisions.js");
  const pick = (/** @type {any} */ revision) => (successors.includes(revision) ? two : one);
  return {
    loadEngineForRevision: async (/** @type {string} */ revision) => pick(revision),
    createRun: (/** @type {string} */ seed, /** @type {any} */ config) => pick(config?.ruleset?.revision).createRun(seed, config),
    applyAction: (/** @type {any} */ run, /** @type {any} */ action) => (run.rules ? two : one).applyAction(run, action),
    isCorrectAnswer: one.isCorrectAnswer
  };
});

const DRILL_IDS = ["patrol", "hunt", "intercept"];
/** @type {[string, string, string | undefined][]} */
const ROWS = [
  ["first-light", "", undefined],
  ...DRILL_IDS.map((id) => /** @type {[string, string, undefined]} */ ([id, id, undefined])),
  ...TACTICS_TRAIL_TWIST_IDS.map((twist) => /** @type {[string, string, string]} */ ([twist, "trail-twists", twist]))
];

/** @param {string} name @param {string} drillId @param {string | undefined} twist @param {boolean} offer */
const rowRun = (name, drillId, twist, offer) =>
  /** @type {any} */ (name === "first-light" ? createFirstLightRun({ offer }) : createTacticsLabSession(drillId, twist, { offer }).run);

/** Plain path distance from the start over the open tiles. */
function pathDistances(/** @type {any} */ run) {
  const seen = new Map([[positionKey(run.explorer), 0]]);
  const queue = [{ row: run.explorer.row, col: run.explorer.col }];
  for (let i = 0; i < queue.length; i += 1) {
    const at = queue[i];
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next = { row: at.row + dr, col: at.col + dc };
      const key = positionKey(next);
      if (!run.labyrinth[next.row]?.[next.col] || seen.has(key)) continue;
      seen.set(key, (seen.get(positionKey(at)) ?? 0) + 1);
      queue.push(next);
    }
  }
  return seen;
}

describe("Offer off keeps the generation 1 Run (N-07)", () => {
  it("First Light is the generation 1 Run of its old seed and config", () => {
    const expected = generationOne.createRun(FIRST_LIGHT_SEED, { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    expect(createFirstLightRun()).toEqual(expected);
    expect(createFirstLightRun({ offer: false })).toEqual(expected);
  });

  it.each(DRILL_IDS)("drill %s is the generation 1 Run", (id) => {
    const seed = listTacticsDrills().find((drill) => drill.id === id)?.seed;
    const run = rowRun(id, id, undefined, false);
    expect(run).toEqual(generationOne.createRun(/** @type {string} */ (seed), { ...run.config, ruleset: run.ruleset }));
    expect(SUCCESSOR_REVISIONS).not.toContain(run.ruleset.revision);
  });

  it.each(TACTICS_TRAIL_TWIST_IDS)("Trail Twist %s stays on its generation 1 revision", (twist) => {
    const run = rowRun(twist, "trail-twists", twist, false);
    const seed = listTacticsDrills().find((drill) => drill.id === "trail-twists")?.seed;
    expect(run.ruleset.revision).toBe(twist);
    expect(run.rules).toBeUndefined();
    expect(run).toEqual(generationOne.createRun(`${seed}-${twist}`, { ...run.config, ruleset: run.ruleset }));
  });
});

describe.each(ROWS)("successor row %s", (name, drillId, twist) => {
  it("Offer on gives a generation 2 successor Run", () => {
    const run = rowRun(name, drillId, twist, true);
    expect(SUCCESSOR_REVISIONS).toContain(run.ruleset.revision);
    expect(run.rules).toBeDefined();
  });

  it("N-32: builds on attempt 0 with no fallback, and every goal is reachable", () => {
    const run = rowRun(name, drillId, twist, true);
    expect(run.attempt).toBeUndefined();
    expect(run.fallback).toBeUndefined();
    // R-01, R-02 and R-03 are the reachability checks of the validator.
    expect(validateRun(run)).toEqual([]);
  });

  it("B-129: every Warden spawn is beyond the intercept radius", () => {
    const run = rowRun(name, drillId, twist, true);
    const distances = pathDistances(run);
    expect(run.wardens.length).toBeGreaterThan(0);
    for (const warden of run.wardens) {
      expect(distances.get(positionKey(warden.spawn))).toBeGreaterThan(run.rules.interceptRadius);
    }
  });

  it("Trail Compass describes the start state", () => {
    expect(() => describeCompassState(rowRun(name, drillId, twist, true))).not.toThrow();
  });
});

describe("row rules equal the generator rows", () => {
  it.each(Object.entries(TACTICS_SUCCESSOR_ROWS))("%s", (key, row) => {
    const revision = DRILL_IDS.includes(key) ? "classic-v2" : SUCCESSOR_BY_REVISION[/** @type {keyof typeof SUCCESSOR_BY_REVISION} */ (key)];
    const { questions, ...rules } = /** @type {any} */ (row.rules);
    expect(questions === true).toBe(DRILL_IDS.includes(key));
    expect(rules).toEqual(successorConfigRow(revision, row.region, { vitality: 3, pulses: 2 }).rules);
  });

  it("first-light", () => {
    const { questions, ...rules } = /** @type {any} */ (FIRST_LIGHT_SUCCESSOR_ROW.rules);
    expect(questions).toBe(true);
    expect(rules).toEqual(successorConfigRow("classic-v2", "foundation", { vitality: 3, pulses: 1 }).rules);
  });
});

describe("B-37: 0 Echoes means 0 Echo Bridges", () => {
  it("an echo-bridges-v2 Run with echoCount 0 builds a Bridge-free Labyrinth that validates", () => {
    const row = TACTICS_SUCCESSOR_ROWS["echo-bridges-v1"];
    const run = /** @type {any} */ (
      generationTwo.createRun(row.seed, {
        size: 11,
        echoCount: 0,
        wardenCount: 1,
        vitality: 3,
        pulses: 2,
        ruleset: { atlasRegionId: row.region, revision: "echo-bridges-v2", label: "Echo Bridges" },
        rules: /** @type {any} */ (row.rules)
      })
    );
    expect(run.echoes).toHaveLength(0);
    expect(run.echoBridges).toHaveLength(0);
    expect(run.fallback).toBeUndefined();
    expect(validateRun(run)).toEqual([]);
  });
});

describe("N-05: the Question flag", () => {
  const flagged = () => rowRun("patrol", "patrol", undefined, true);

  it("holdsQuestions is true for a flagged classic-v2 Run only", () => {
    const run = flagged();
    expect(run.rules.twist).toBe("none");
    expect(holdsQuestions(run)).toBe(true);
    expect(holdsQuestions({ ...run, rules: { ...run.rules, questions: undefined } })).toBe(false);
  });

  it("a flagged Warden contact opens a Challenge and an unflagged one does not", () => {
    const run = flagged();
    const size = run.config.size;
    const labyrinth = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => (row === 4 && col >= 1 && col <= 9 ? 1 : 0)));
    const warden = { ...run.wardens[0], row: 4, col: 6, mode: "patrol", next: { row: 4, col: 6 }, spawn: { row: 4, col: 9 } };
    const at = (/** @type {any} */ rules) => ({
      ...run,
      rules,
      labyrinth,
      explorer: { ...run.explorer, row: 4, col: 5 },
      echoes: [],
      windways: [],
      echoBridges: [],
      tideDoors: [],
      signalBells: [],
      revealed: [],
      inSight: [],
      wardens: [warden]
    });
    const touch = (/** @type {any} */ state) => generationTwo.applyAction(state, { type: "move", direction: "right" });
    expect(touch(at(run.rules)).challenge).not.toBeNull();
    expect(touch(at({ ...run.rules, questions: undefined })).challenge).toBeNull();
  });

  it("the normalizer keeps the true flag and drops any other value", () => {
    const run = flagged();
    const config = { size: 11, echoCount: 0, wardenCount: 1, vitality: 3, pulses: 2, ruleset: run.ruleset };
    expect(/** @type {any} */ (generationTwo.createRun("TACTICS-PATROL-V1", { ...config, rules: { ...run.rules, questions: true } })).rules.questions).toBe(true);
    expect(/** @type {any} */ (generationTwo.createRun("TACTICS-PATROL-V1", /** @type {any} */ ({ ...config, rules: { ...run.rules, questions: "yes" } }))).rules).not.toHaveProperty("questions");
  });

  it("the server replay refuses a flagged Run for Score Entry", () => {
    const run = flagged();
    const config = { size: 11, echoCount: 0, wardenCount: 1, vitality: 3, pulses: 2, ruleset: run.ruleset, rules: run.rules };
    const log = { version: 1, actions: [{ type: "move", direction: "right", elapsedMs: 0 }] };
    expect(() => verifyRunReplay(log, { seed: "TACTICS-PATROL-V1", config: /** @type {any} */ (config) })).toThrow(ReplayInputError);
    expect(() => verifyRunReplay(log, { seed: "TACTICS-PATROL-V1", config: /** @type {any} */ (config) })).toThrow(/Score Entry/);
  });
});

describe("replay parity", () => {
  it.each(TACTICS_TRAIL_TWIST_IDS)("server replay of a scripted log matches the client for %s", (twist) => {
    const row = TACTICS_SUCCESSOR_ROWS[twist];
    const start = rowRun(twist, "trail-twists", twist, true);
    const config = { size: 11, echoCount: 0, wardenCount: 1, vitality: start.explorer.vitality, pulses: start.config.pulses, ruleset: start.ruleset, rules: row.rules };
    let client = /** @type {any} */ (generationTwo.createRun(row.seed, /** @type {any} */ (config)));
    /** @type {any[]} */
    const actions = [];
    let elapsedMs = 0;
    // Each scripted move is one that changes the Explorer position, so the server accepts it.
    for (let step = 0; step < 8 && client.status === "active"; step += 1) {
      const ticked = generationTwo.applyAction(client, { type: "tick", deltaMs: 100 });
      const direction = ["up", "right", "down", "left"].find(
        (way) => positionKey(generationTwo.applyAction(ticked, { type: "move", direction: /** @type {any} */ (way) }).explorer) !== positionKey(ticked.explorer)
      );
      if (!direction) break;
      elapsedMs += 100;
      actions.push({ type: "move", direction, elapsedMs });
      client = generationTwo.applyAction(ticked, { type: "move", direction: /** @type {any} */ (direction) });
    }
    expect(actions.length).toBeGreaterThan(0);
    /** @type {any} */
    let last = null;
    try {
      verifyRunReplay({ version: 1, actions }, { seed: row.seed, config: /** @type {any} */ (config), onStep: (run) => { last = run; } });
    } catch (error) {
      // A log that does not end in a terminal state is the only expected refusal.
      expect(String(/** @type {Error} */ (error).message)).toMatch(/terminal state/);
    }
    expect(JSON.stringify(last)).toBe(JSON.stringify(client));
  });

  // The client replay reads its config from the Atlas, so it cannot carry `rules`. These rows never reach Score Entry (ADR 0077), so the check is determinism.
  it.each([["first-light", ""], ...DRILL_IDS.map((id) => [id, id])])("flagged row %s rebuilds and replays the same way each time", (name, drillId) => {
    const run = rowRun(name, drillId, undefined, true);
    const row = name === "first-light" ? FIRST_LIGHT_SUCCESSOR_ROW : TACTICS_SUCCESSOR_ROWS[name];
    expect(generationTwo.createRun(row.seed, /** @type {any} */ ({ ...run.config, ruleset: run.ruleset, rules: row.rules }))).toEqual(run);
    const play = () => {
      let state = /** @type {any} */ (rowRun(name, drillId, undefined, true));
      for (const direction of ["up", "right", "down", "left", "right", "down"]) {
        state = generationTwo.applyAction(generationTwo.applyAction(state, { type: "tick", deltaMs: 100 }), { type: "move", direction: /** @type {any} */ (direction) });
      }
      return JSON.stringify(state);
    };
    expect(play()).toBe(play());
  });
});
