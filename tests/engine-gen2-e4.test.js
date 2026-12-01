import { describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { planWardens } from "../src/game/engine-gen2/game-session.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";
import { findSoftLock } from "../scripts/sweep-e4-soft-lock.mjs";
import { actionAdvancedRun } from "../src/game/engine-gen1/helpers.js";
import { createRunActionLogV2, tryAppendRunActionV2 } from "../src/game/run-action-log-v2.js";
import { createActiveRunRecoveryController } from "../src/game/active-run-recovery.js";

/** @typedef {"up" | "right" | "down" | "left"} Dir */
const MOVES = /** @type {Dir[]} */ (["up", "right", "down", "left"]);

/**
 * @param {number} size
 * @param {string[]} passages `row,col` keys
 */
const grid = (size, passages) =>
  Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, col) => (passages.includes(`${row},${col}`) ? 1 : 0))
  );
/** @param {number} row @param {number[]} cols */
const rowOf = (row, cols) => cols.map((col) => `${row},${col}`);

/**
 * A Run on a hand-built Labyrinth with no Echo, no Warden, and no Twist
 * piece. The caller adds the piece under test.
 *
 * @param {string} revision
 * @param {number} number
 * @param {{ labyrinth: number[][], at: [number, number] } & Record<string, unknown>} options
 */
function handRun(revision, number, { labyrinth, at, ...overrides }) {
  const config = offlineReplayConfigFor("trail-scout", number, revision);
  const base = createRun(`E4-${revision.toUpperCase()}`, { ...config, wardenCount: 0 });
  // A hand-built Warden has no telegraph, so plan it the way the engine does at the end of an action.
  return /** @type {any} */ (planWardens({
    ...base,
    labyrinth,
    explorer: { ...base.explorer, row: at[0], col: at[1] },
    echoes: [],
    gate: { row: 0, col: 0, open: false },
    wardens: [],
    windways: [],
    echoBridges: [],
    tideDoors: [],
    signalBells: [],
    moves: 0,
    lastDirection: null,
    ...overrides
  }));
}

// Row 4 is a corridor of cols 1 to 8. The tile 3,3 sits above the source.
const WIND_LABYRINTH = grid(10, [...rowOf(4, [1, 2, 3, 4, 5, 6, 7, 8]), "3,3"]);
const WINDWAY = { source: { row: 4, col: 3 }, destination: { row: 4, col: 4 }, direction: "right" };
const windRun = (/** @type {[number, number]} */ at, extra = {}) =>
  handRun("windways-v3", 6, { labyrinth: WIND_LABYRINTH, at, windways: [WINDWAY], ...extra });
const move = (/** @type {any} */ run, /** @type {Dir} */ direction) => applyAction(run, { type: "move", direction });

describe("gen2 directional Windways (rule 6)", () => {
  it("N-13 an entry with the wind carries the Explorer and sets lastDirection to the Windway direction", () => {
    const run = move(windRun([4, 2]), "right");
    expect(run.explorer).toMatchObject({ row: 4, col: 4 });
    expect(run.event.type).toBe("windway-travel");
    expect(run.lastDirection).toBe("right");
  });

  it("N-13 an entry against the wind is a plain Move onto the source tile", () => {
    const run = move(windRun([4, 4]), "left");
    expect(run.explorer).toMatchObject({ row: 4, col: 3 });
    expect(run.event.type).toBe("moved");
    expect(run.moves).toBe(1);
    expect(run.lastDirection).toBe("left");
  });

  it("N-13 an entry across the wind is a plain Move onto the source tile", () => {
    const run = move(windRun([3, 3]), "down");
    expect(run.explorer).toMatchObject({ row: 4, col: 3 });
    expect(run.event.type).toBe("moved");
  });

  it("R-27 a Warden next to a Windway source never steps onto it", () => {
    for (const warden of [{ row: 4, col: 2 }, { row: 3, col: 3 }]) {
      let run = windRun([4, 6], { wardens: [{ id: 0, ...warden, mode: "patrol" }] });
      for (let turn = 0; turn < 30; turn += 1) {
        run = move(run, turn % 2 === 0 ? "right" : "left");
        expect(run.status).toBe("active");
        expect(run.wardens[0], `turn ${turn}`).not.toMatchObject({ row: 4, col: 3 });
      }
    }
  });

  it("R-27 no generated Warden spawns on a Windway source", () => {
    const config = offlineReplayConfigFor("trail-scout", 6, "windways-v3");
    for (let n = 0; n < 60; n += 1) {
      const run = createRun(`E4-SPAWN-${n}`, config);
      const sources = run.windways.map(({ source }) => `${source.row},${source.col}`);
      const spawns = run.wardens.map(({ row, col }) => `${row},${col}`);
      expect(spawns.filter((key) => sources.includes(key))).toEqual([]);
    }
  });
});

// Rows 1 and 3 are corridors of cols 1 to 5, joined at 2,1. The Tide Door
// crosses the wall at 2,3 between 1,3 and 3,3. The Explorer starts at 1,2, so
// it stands on 1,3 only after an odd number of Moves.
const TIDE_LABYRINTH = grid(7, [...rowOf(1, [1, 2, 3, 4, 5]), ...rowOf(3, [1, 2, 3, 4, 5]), "2,1"]);
const phaseOpen = (/** @type {number} */ moves, /** @type {number} */ period, /** @type {number} */ offset) =>
  Math.floor((moves + offset) / period) % 2 === 0;
const tideRun = (period = 2, offset = 0, extra = {}) =>
  handRun("tide-doors-v2", 14, {
    labyrinth: TIDE_LABYRINTH,
    at: [1, 2],
    tidePeriod: period,
    tideOffset: offset,
    tideDoors: [{ id: 0, from: { row: 1, col: 3 }, to: { row: 3, col: 3 }, open: phaseOpen(0, period, offset) }],
    ...extra
  });

/**
 * Searches Move sequences, with no Pulse, for a Run that crosses a Tide Door.
 *
 * @param {any} start
 * @returns {boolean}
 */
function crossesWithMovesOnly(start) {
  const seen = new Set();
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    for (const direction of MOVES) {
      const next = move(queue[index], direction);
      if (next.event.type === "tide-door-travel") return true;
      const key = `${next.explorer.row},${next.explorer.col},${next.moves % 12}`;
      if (next.moves === queue[index].moves || seen.has(key)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  return false;
}

describe("gen2 seeded Tide Doors (rule 7)", () => {
  it.each([
    [2, 0], [2, 1], [2, 2], [2, 3],
    [3, 0], [3, 1], [3, 2], [3, 3], [3, 4], [3, 5]
  ])("Round 9 #1 the Explorer crosses a Tide Door with Moves only: period %i, offset %i", (period, offset) => {
    expect(crossesWithMovesOnly(tideRun(period, offset))).toBe(true);
  });

  it("Round 9 #1 a period of 1, the old per-Move toggle, locks the Explorer out", () => {
    expect(crossesWithMovesOnly(tideRun(1, 0))).toBe(false);
  });

  it("A-03 the phase is a pure function of the Move count", () => {
    let run = tideRun(3, 4);
    for (let turn = 0; turn < 14; turn += 1) {
      run = move(run, turn % 2 === 0 ? "left" : "right");
      expect(run.tideDoors[0].open, `moves ${run.moves}`).toBe(phaseOpen(run.moves, 3, 4));
    }
  });

  it("A-03 createRun draws the period from 2 and 3 and the offset below twice the period", () => {
    const config = offlineReplayConfigFor("trail-scout", 14, "tide-doors-v2");
    const periods = new Set();
    for (let n = 0; n < 40; n += 1) {
      const run = createRun(`E4-TIDE-${n}`, config);
      const period = /** @type {number} */ (run.tidePeriod);
      const offset = /** @type {number} */ (run.tideOffset);
      periods.add(period);
      expect([2, 3]).toContain(period);
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThan(2 * period);
      expect(run.tideDoors.every(({ open }) => open === phaseOpen(0, period, offset))).toBe(true);
      expect(run).toEqual(createRun(`E4-TIDE-${n}`, config));
    }
    expect(periods).toEqual(new Set([2, 3]));
  });

  it("A-03 the event message names the new phase when the phase changes", () => {
    const run = move(tideRun(2, 1), "left");
    expect(run.tideDoors[0].open).toBe(false);
    expect(run.event.message).toContain("Tide Doors are now sealed.");
    const same = move(tideRun(2, 0), "left");
    expect(same.event.message).not.toContain("Tide Doors are now");
  });
});

describe("gen2 refused bumps (rule 7, R-29)", () => {
  /** @param {any} run */
  const unchanged = (run, /** @type {any} */ next) => {
    expect(next.moves).toBe(run.moves);
    expect(next.tideDoors.map((/** @type {any} */ door) => door.open)).toEqual(
      run.tideDoors.map((/** @type {any} */ door) => door.open)
    );
  };

  it("R-29 a wall bump keeps the Move count and the Tide phase", () => {
    const run = tideRun(2, 1, { moves: 1 });
    unchanged(run, move(run, "up"));
  });

  it("R-29 a refused Windway keeps the Move count", () => {
    // The destination 3,4 is a wall, so the Windway has no safe destination.
    const run = windRun([4, 2], {
      moves: 1,
      windways: [{ source: { row: 4, col: 3 }, destination: { row: 3, col: 4 }, direction: "right" }]
    });
    const next = move(run, "right");
    expect(next.event.message).toContain("no safe destination");
    expect(next.moves).toBe(1);
    expect(next.explorer).toMatchObject({ row: 4, col: 2 });
  });

  it("R-29 the bump into the sealed Gate starts the Challenge and keeps the Move count and the Tide phase", () => {
    const run = tideRun(2, 0, {
      moves: 1,
      gate: { row: 1, col: 3, open: true, sealed: true },
      gateWarden: { id: 0, defeated: false }
    });
    const next = move(run, "right");
    expect(next.status).toBe("challenge");
    expect(next.challenge?.kind).toBe("gate-warden");
    expect(next.explorer).toMatchObject({ row: 1, col: 2 });
    unchanged(run, next);
  });
  it("R-29 the Run Action Log v2, Active Run Recovery and the replay readers record the sealed Gate bump", () => {
    const run = tideRun(2, 0, {
      moves: 1,
      gate: { row: 1, col: 3, open: true, sealed: true },
      gateWarden: { id: 0, defeated: false }
    });
    const action = /** @type {const} */ ({ type: "move", direction: "right" });
    const next = applyAction(run, action);
    expect(actionAdvancedRun(run, next, action)).toBe(true);
    expect(tryAppendRunActionV2(createRunActionLogV2(), run, action, next)?.actions).toHaveLength(1);
    const stored = new Map();
    const recovery = createActiveRunRecoveryController({
      storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) }
    });
    recovery.begin({ version: 3, runId: "run_e4_gate_bump", pending: false, seed: "E4-GATE", levelId: "trail-scout", labyrinthNumber: 13, atlasRegionId: "advanced", rulesetRevision: "tide-doors-v2" });
    expect(recovery.record(run, action, next).status).not.toBe("unchanged");
  });
});

describe("gen2 Twist carry immunity (rule 15)", () => {
  const cases = /** @type {const} */ ([
    ["a Windway", () => windRun([4, 2], { wardens: [{ id: 0, row: 4, col: 5, mode: "patrol" }] }), "right", "windway-travel"],
    [
      "a Tide Door",
      () => tideRun(2, 0, { at: [1, 3], wardens: [{ id: 0, row: 3, col: 4, mode: "patrol" }] }),
      "down",
      "tide-door-travel"
    ]
  ]);

  it.each(cases)("N-25 a Warden that reaches the Explorer after %s does not start a Challenge", (_name, build, direction, event) => {
    // The telegraph is planned before the carry, so aim the Warden at the tile where the carry lands the Explorer.
    const { row, col } = move(build(), direction).explorer;
    const start = build();
    start.wardens[0].next = { row, col };
    const next = move(start, direction);
    expect(next.event.type).toBe(event);
    expect(next.status).toBe("active");
    expect(next.challenge).toBeNull();
    // The Warden still takes its step, onto the Explorer tile.
    expect(next.wardens[0]).toMatchObject({ row: next.explorer.row, col: next.explorer.col });
  });

  it("N-25 a plain Move still starts the Challenge on contact", () => {
    const run = windRun([4, 6], { wardens: [{ id: 0, row: 4, col: 8, mode: "patrol" }] });
    const next = move(run, "right");
    expect(next.status).toBe("challenge");
  });
});

describe("gen2 soft-lock freedom (R-03)", () => {
  it("R-03 the sweep model finds a soft-lock on a trap Run", () => {
    // The Windway carries the Explorer past a gap, and nothing leads back to the Echo.
    const run = handRun("windways-v3", 6, {
      labyrinth: grid(8, [...rowOf(1, [1, 2, 5, 6])]),
      at: [1, 1],
      echoes: [{ row: 1, col: 1, collected: false }],
      gate: { row: 1, col: 6, open: false },
      windways: [{ source: { row: 1, col: 2 }, destination: { row: 1, col: 5 }, direction: "right" }]
    });
    expect(findSoftLock(run)).not.toBeNull();
    expect(findSoftLock(run, applyAction)).not.toBeNull();
  });

  it("R-03 no soft-lock on small generated Labyrinths for every Windway, Bridge, and Tide phase", () => {
    const families = /** @type {const} */ ([["windways-v3", 5], ["echo-bridges-v2", 9], ["tide-doors-v2", 13]]);
    let boards = 0;
    for (const [revision, number] of families) {
      for (let n = 0; n < 30; n += 1) {
        const run = createRun(`E4-R03-${revision.slice(0, 3).toUpperCase()}-${n}`, { ...offlineReplayConfigFor("trail-scout", number + (n % 4), revision), wardenCount: 0 });
        // The engine search is slow, so it covers one board of each Twist; the model covers all.
        if (n === 0) expect(findSoftLock(run, applyAction), `engine ${revision}`).toBeNull();
        expect(findSoftLock(run), `model ${revision} ${n}`).toBeNull();
        boards += 1;
      }
    }
    expect(boards).toBe(90);
  }, 20_000);
});

describe("gen2 Run immutability", () => {
  /** @param {any} value */
  const deepFreeze = (value) => {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const child of Object.values(value)) deepFreeze(child);
    }
    return value;
  };

  it("applyAction never writes to the previous Run of any Twist family", () => {
    const families = /** @type {const} */ ([["windways-v3", 5], ["echo-bridges-v2", 9], ["tide-doors-v2", 13], ["warden-bells-v2", 17]]);
    for (const [revision, number] of families) {
      let run = deepFreeze(createRun(`E4-FREEZE-${number}`, offlineReplayConfigFor("trail-scout", number, revision)));
      for (let step = 0; step < 60 && run.status === "active"; step += 1) {
        run = deepFreeze(step % 5 === 4 ? applyAction(run, { type: "pulse" }) : move(run, MOVES[(step * 7) % 4]));
      }
      expect(run.moves, revision).toBeGreaterThan(0);
    }
  });
});
