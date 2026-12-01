import { describe, expect, it } from "vitest";
import { offlineReplayConfigFor } from "../server/run-replay.js";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { createRun as createCoreRun } from "../src/game/engine-gen2/game-session.js";
import { findPar } from "../src/game/engine-gen2/helpers.js";
import { successorRulesRow } from "../src/game/engine-gen2/successor-table.js";
import { validateRun } from "../src/game/engine-gen2/validator.js";

/**
 * E2 generator rules (ADR 0071): N-01, N-03, N-16, N-17, N-29, N-30, B-133.
 * The par oracle below shares no code with `findPar`. It plays the real
 * `applyAction` on a built Run.
 */

const REVISIONS = /** @type {const} */ ([
  ["classic-v2", 1],
  ["echo-hush-v2", 1],
  ["windways-v3", 5],
  ["echo-bridges-v2", 9],
  ["tide-doors-v2", 13],
  ["warden-bells-v2", 17]
]);
/** The ADR 0071 route share of every row. */
const ROUTE_SHARE = 0.1;
/** The ADR 0071 Gate dead-end share of every row. */
const DEAD_END_SHARE = 0.4;

/**
 * @param {string} revision
 * @param {number} first The first Labyrinth number of the revision band.
 * @param {number} index
 */
const configOf = (revision, first, index) => offlineReplayConfigFor("trail-scout", first + (index % 4), revision);

/** @param {number} seeds @param {string} prefix */
function* runs(seeds, prefix, /** @type {(revision: string, first: number, index: number) => any} */ config = configOf) {
  for (const [revision, first] of REVISIONS) {
    for (let index = 0; index < seeds; index += 1) {
      yield { revision, run: createRun(`${prefix}-${index}`, config(revision, first, index)) };
    }
  }
}

const ACTIONS = /** @type {const} */ ([
  { type: "move", direction: "up" },
  { type: "move", direction: "right" },
  { type: "move", direction: "down" },
  { type: "move", direction: "left" }
]);

/**
 * Fewest Moves to win, found by a BFS that steps the real `applyAction`. The
 * search removes the Wardens, starts with the Echoes of `startMask` collected,
 * and may spend up to `pulses` Pulses. A Pulse spends one Move and changes
 * nothing else on a Wardenless Run, except that it moves the Tide phase.
 * A blocked Move spends no Move, so the search drops it.
 *
 * @param {any} run
 * @param {number} startMask
 * @param {number} pulses
 */
function oraclePar(run, startMask = 0, pulses = 0) {
  const full = (1 << run.echoes.length) - 1;
  const period = run.tidePeriod || 1;
  const seen = new Set();
  let level = [
    {
      ...run,
      wardens: [],
      gateWarden: undefined,
      pulses,
      echoes: run.echoes.map((/** @type {any} */ echo, /** @type {number} */ index) => ({ ...echo, collected: Boolean((startMask >> index) & 1) })),
      gate: { ...run.gate, open: startMask === full },
      echoBridges: run.echoBridges.map((/** @type {any} */ bridge) => ({ ...bridge, open: Boolean((startMask >> bridge.echoIndex) & 1) }))
    }
  ];
  for (let moves = 0; level.length > 0; moves += 1) {
    const next = [];
    for (const state of level) {
      if (state.status === "won") return moves;
      const key = `${state.explorer.row},${state.explorer.col},${state.echoes.map((/** @type {any} */ echo) => +echo.collected).join("")},${moves % (2 * period)},${state.pulses}`;
      if (state.status !== "active" || seen.has(key)) continue;
      seen.add(key);
      for (const action of state.pulses > 0 ? [...ACTIONS, { type: "pulse" }] : ACTIONS) {
        const after = applyAction(state, /** @type {any} */ (action));
        if (after.moves === moves + 1) next.push(after);
      }
    }
    level = next;
  }
  return Infinity;
}

/** Walk distance on the base Labyrinth, with no Twist. */
function walkDistance(/** @type {any} */ run, /** @type {any} */ from, /** @type {any} */ to) {
  const seen = new Set([`${from.row},${from.col}`]);
  let level = [from];
  for (let moves = 0; level.length > 0; moves += 1) {
    if (level.some((tile) => tile.row === to.row && tile.col === to.col)) return moves;
    level = level.flatMap(({ row, col }) =>
      [[-1, 0], [0, 1], [1, 0], [0, -1]]
        .map(([dRow, dCol]) => ({ row: row + dRow, col: col + dCol }))
        .filter((tile) => run.labyrinth[tile.row]?.[tile.col] === 1 && !seen.has(`${tile.row},${tile.col}`) && seen.add(`${tile.row},${tile.col}`))
    );
  }
  return Infinity;
}

/** Open tiles beyond the 2c - 1 of a perfect maze of c cells. */
const loopsOf = (/** @type {any} */ run) => run.labyrinth.flat().reduce((/** @type {number} */ sum, /** @type {number} */ tile) => sum + tile, 0) - (run.labyrinth.length - 1) ** 2 / 2 + 1;

describe("E2 independent BFS par (N-01)", () => {
  it("gives the par of findPar on 8 seeds of each revision", () => {
    let count = 0;
    for (const { revision, run } of runs(8, "E2-ORACLE")) {
      const par = oraclePar(run);
      expect(Number.isFinite(par), revision).toBe(true);
      expect(par, revision).toBe(findPar(run, 0));
      expect(par, revision).toBeLessThanOrEqual(run.config.size ** 2);
      count += 1;
    }
    expect(count).toBe(48);
  }, 120_000);

  it("a Pulse never raises the par, and it lowers the par only through the Tide phase", () => {
    for (const { revision, run } of runs(2, "E2-PULSE")) {
      const withPulses = oraclePar(run, 0, run.pulses);
      expect(withPulses, revision).toBeLessThanOrEqual(findPar(run, 0));
      if (revision !== "tide-doors-v2") expect(withPulses, revision).toBe(findPar(run, 0));
    }
  }, 120_000);

  it("N-01: a Run with an unreachable Echo breaks the par band", () => {
    const run = structuredClone(createRun("E2-PAR", configOf("classic-v2", 1, 0)));
    run.labyrinth[run.echoes[0].row][run.echoes[0].col] = 0;
    run.par = findPar(run, 0);
    expect(validateRun(run)).toContain("N-01");
  });
});

describe("E2 loops, Echo placement, Gate, and Bridges", () => {
  it("N-16: each generated Labyrinth holds floor(size squared / 40) loops, and the validator names a perfect maze", () => {
    for (const { revision, run } of runs(20, "E2-LOOPS")) {
      if (run.fallback) continue;
      expect(loopsOf(run), revision).toBe(Math.floor(run.config.size ** 2 / 40));
    }
    const perfect = createCoreRun("E2-LOOPS-0", { ...successorRulesRow("classic-v2", "trail-scout", 1), fallback: true });
    expect(loopsOf(perfect)).toBe(0);
    expect(validateRun(perfect)).toContain("N-16");
  });

  it("N-03: no Echo sits next to the start, even when the board has too few far tiles", () => {
    for (const { run } of runs(10, "E2-NEAR", (revision, first, index) => ({ ...configOf(revision, first, index), size: 9, echoCount: 12, wardenCount: 0 }))) {
      for (const echo of run.echoes) expect(Math.abs(echo.row - 1) + Math.abs(echo.col - 1), `${echo.row},${echo.col}`).toBeGreaterThan(1);
    }
  });

  it("N-17: the Echo tour is longer than the direct route by the route share", () => {
    for (const { revision, run } of runs(6, "E2-ROUTE")) {
      if (run.fallback) continue;
      expect(oraclePar(run, 0), revision).toBeGreaterThan(oraclePar(run, (1 << run.echoes.length) - 1) * (1 + ROUTE_SHARE));
    }
  }, 120_000);

  it("N-17: the validator names a Run whose Echoes lie on the direct route", () => {
    const run = structuredClone(createRun("E2-ROUTE-0", configOf("classic-v2", 1, 0)));
    // One Echo on the Gate tile lies on every route to the Gate.
    run.echoes = [{ row: run.gate.row, col: run.gate.col, collected: false }];
    run.par = findPar(run, 0);
    expect(validateRun(run)).toContain("N-17");
  });

  it("N-29: the Gate sits in a dead end in at most the share of the row", () => {
    for (const [revision, first] of REVISIONS.slice(0, 2)) {
      let deadEnds = 0;
      const seeds = 300;
      for (let index = 0; index < seeds; index += 1) {
        const { gate, labyrinth } = createRun(`E2-GATE-${index}`, configOf(revision, first, index));
        const near = [[-1, 0], [0, 1], [1, 0], [0, -1]].filter(([dRow, dCol]) => labyrinth[gate.row + dRow][gate.col + dCol] === 1);
        if (near.length === 1) deadEnds += 1;
      }
      expect(deadEnds / seeds, revision).toBeLessThanOrEqual(DEAD_END_SHARE);
    }
  });

  it("N-30: each Echo Bridge and Tide Door saves more than 3 tiles of route", () => {
    let shortcuts = 0;
    for (const { revision, run } of runs(40, "E2-SAVE")) {
      for (const { from, to } of [...run.echoBridges, ...run.tideDoors]) {
        shortcuts += 1;
        expect(walkDistance(run, from, to) - 1, revision).toBeGreaterThan(3);
      }
    }
    expect(shortcuts).toBeGreaterThan(0);
  });

  it("A-50: each Echo Bridge names the Echo of its own index", () => {
    for (const [revision, first] of REVISIONS.filter(([name]) => name === "echo-bridges-v2")) {
      const run = createRun("E2-INDEX", configOf(revision, first, 0));
      expect(run.echoBridges.map((bridge) => bridge.echoIndex)).toEqual(run.echoes.map((_, index) => index));
    }
  });
});

describe("E2 Runs with no Echo (N-17)", () => {
  // Echo Bridges needs one bridge per Echo (R-30), so it has no Run with no Echo.
  const NO_ECHO_REVISIONS = REVISIONS.filter(([revision]) => revision !== "echo-bridges-v2");

  it.each(NO_ECHO_REVISIONS)("%s: a Run with no Echo keeps its Twist and is not the fallback", (revision, first) => {
    for (let index = 0; index < 10; index += 1) {
      const config = { ...configOf(revision, first, index), echoCount: 0 };
      const run = createRun(`E2-NO-ECHO-${index}`, config);
      expect(run.fallback, `${revision} ${index} is a fallback`).toBeUndefined();
      expect(run.echoes).toHaveLength(0);
      expect(run.rules.twist, `${revision} ${index}`).toBe(createRun(`E2-NO-ECHO-${index}`, configOf(revision, first, index)).rules.twist);
    }
  });

  it("the validator does not report N-17 for a Run with no Echo", () => {
    const run = createCoreRun("E2-NO-ECHO-CORE", { ...successorRulesRow("classic-v2", "trail-scout", 1), echoCount: 0 });
    expect(run.echoes).toHaveLength(0);
    expect(validateRun(run)).not.toContain("N-17");
  });
});

describe("E2 Twist counts at the config limits (B-133)", () => {
  it.each(REVISIONS.slice(2))("%s: a Run holds every Twist piece of its row and is not the fallback", (revision, first) => {
    const plan = { "windways-v3": "windways", "echo-bridges-v2": "echoBridges", "tide-doors-v2": "tideDoors", "warden-bells-v2": "signalBells" };
    const key = /** @type {Record<string, "windways" | "echoBridges" | "tideDoors" | "signalBells">} */ (plan)[revision];
    for (let index = 0; index < 40; index += 1) {
      // Size 9 holds no spawn beyond the Intercept radius (ADR 0072). A shipped config uses 13 or more.
      const config = { ...configOf(revision, first, index), size: 11 };
      const run = createRun(`E2-LIMIT-${index}`, config);
      expect(run.fallback, `${revision} ${index} is a fallback`).toBeUndefined();
      const expected = key === "echoBridges" ? run.echoes.length : run.rules.twistCounts[key];
      expect(run[key].length, `${revision} ${index}`).toBe(expected);
    }
  });
});

describe("E2 createRun option errors", () => {
  it.each([
    ["an unknown option", { wardens: 3 }, "wardens"],
    ["a size that is not a finite number", { size: "9" }, "size"],
    ["a pulses count of NaN", { pulses: Number.NaN }, "pulses"],
    ["a gateWarden that is not a boolean", { gateWarden: "yes" }, "gateWarden"]
  ])("refuses %s with one message", (_label, option, name) => {
    expect(() => createRun("E2-OPTION", /** @type {never} */ (option))).toThrow(`createRun option "${name}" is invalid.`);
  });
});
