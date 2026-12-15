import { describe, expect, it } from "vitest";
import { createRun as createBareRun } from "../src/game/engine-gen2/game-session.js";
import { findPar } from "../src/game/engine-gen2/helpers.js";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { validateRun } from "../src/game/engine-gen2/validator.js";
import { SUCCESSOR_REVISIONS, successorRulesRow } from "../src/game/engine-gen2/successor-table.js";
import { getQuestRunRuleset } from "../src/game/run-ruleset.js";
import { twistFamily } from "../src/game/twist-family.js";

/**
 * A generation 2 config row of one revision that fits Labyrinth `number`.
 * @param {string} revision
 * @param {number} [number]
 * @param {string} [level]
 */
function rowOf(revision, number = 5, level = "trail-scout") {
  return successorRulesRow(revision, level, number);
}

/**
 * The Labyrinth Number whose Region holds the Twist of a revision.
 * @param {string} revision
 */
function numberFor(revision) {
  const family = twistFamily(revision);
  return [1, 5, 9, 13, 17].find((n) => family === "none" || twistFamily(getQuestRunRuleset(n).revision) === family) ?? 1;
}

/** The generator stores par on the Run; the core engine alone leaves it at 0. */
const createCoreRun = (/** @type {string} */ seed, /** @type {any} */ config) => {
  const run = createBareRun(seed, config);
  run.par = findPar(run, 0);
  return run;
};

/** @param {ReturnType<typeof createCoreRun>} run */
function clone(run) {
  return structuredClone(run);
}

describe("E0e generation 2 validator (R-01, R-02, R-03, R-21, R-30)", () => {
  it.each(SUCCESSOR_REVISIONS)("accepts a Run of %s on its first seed", (revision) => {
    const number = numberFor(revision);
    const run = createCoreRun("VALID-ONE", rowOf(revision, number));
    expect(validateRun(run)).toEqual([]);
  });

  it("R-30 and B-127: rejects a short Echo list", () => {
    // A size 9 Labyrinth holds too few tiles for 8 Echoes on most seeds.
    const config = { ...rowOf("classic-v2", 1), size: 9, echoCount: 8, wardenCount: 0 };
    const short = Array.from({ length: 20 }, (_, index) => createCoreRun(`SHORT-${index}`, config)).filter(
      (run) => run.echoes.length < 8
    );
    expect(short.length).toBeGreaterThan(0);
    for (const run of short) expect(validateRun(run)).toContain("R-30");
  });

  it("R-30: rejects a Twist list that misses its count", () => {
    const run = clone(createCoreRun("TWIST-COUNT", rowOf("windways-v3", 5)));
    run.windways.pop();
    expect(validateRun(run)).toContain("R-30");
  });

  it("R-30: holds no Gate Warden for a row with a Gate Warden and 0 Wardens", () => {
    const run = createCoreRun("GATE-ZERO", { ...rowOf("classic-v2", 4), wardenCount: 0, gateWarden: true });
    expect(run.gateWarden).toBeUndefined();
    expect(validateRun(run)).not.toContain("R-30");
  });

  it("reports all reachability failures when the Explorer starts on a wall", () => {
    const run = createCoreRun("WALLED-START", rowOf("classic-v2"));
    run.labyrinth[run.explorer.row][run.explorer.col] = 0;
    expect(validateRun(run)).toEqual(expect.arrayContaining(["R-01", "R-02", "R-03"]));
  });

  it("R-01: rejects an Echo that the Explorer cannot reach", () => {
    const run = clone(createCoreRun("WALLED-ECHO", rowOf("classic-v2")));
    const { row, col } = run.echoes[0];
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (run.labyrinth[row + dr]?.[col + dc] === 1) run.labyrinth[row + dr][col + dc] = 0;
    }
    expect(validateRun(run)).toContain("R-01");
  });

  it("R-02: rejects a Gate that the Explorer cannot reach", () => {
    const run = clone(createCoreRun("WALLED-GATE", rowOf("classic-v2")));
    const { row, col } = run.gate;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (run.labyrinth[row + dr]?.[col + dc] === 1) run.labyrinth[row + dr][col + dc] = 0;
    }
    expect(validateRun(run)).toContain("R-02");
  });

  it("R-03: rejects a Windway that carries the Explorer into a closed pocket", () => {
    const run = clone(createCoreRun("POCKET-ONE", rowOf("windways-v3", 5)));
    const source = run.windways[0].source;
    const pocket = { row: 0, col: 0 };
    run.labyrinth[0][0] = 1;
    run.windways[0] = { ...run.windways[0], destination: pocket };
    expect(source).toBeDefined();
    expect(validateRun(run)).toContain("R-03");
  });

  it("R-21: names a failed Bridge or Tide Door Run by R-21", () => {
    const run = clone(createCoreRun("POCKET-TWO", rowOf("tide-doors-v2", numberFor("tide-doors-v2"))));
    run.labyrinth[0][0] = 1;
    // Entering this tile upward from the open tile below carries the Explorer to the walled-in corner.
    const row = run.labyrinth.findIndex((cells, r) => r > 1 && cells.some((tile, c) => tile === 1 && run.labyrinth[r + 1]?.[c] === 1));
    const col = run.labyrinth[row].findIndex((tile, c) => tile === 1 && run.labyrinth[row + 1]?.[c] === 1);
    run.windways = [{ source: { row, col }, destination: { row: 0, col: 0 }, direction: "up" }];
    expect(validateRun(run)).toContain("R-21");
  });

  it("keeps the retry rate low: at most 24 of 40 first seeds fail at each Quest Level of each revision (ADR 0071)", () => {
    // The sweep measures 0.39 first-try failures at size 11, the worst case, and under 0.13 above size 13.
    for (const revision of SUCCESSOR_REVISIONS) {
      for (const level of ["bright-start", "trail-scout", "maze-master"]) {
        let failed = 0;
        for (let index = 0; index < 40; index += 1) {
          const run = createCoreRun(`SWEEP-${index}`, rowOf(revision, numberFor(revision), level));
          if (validateRun(run).length > 0) failed += 1;
        }
        expect(failed, `${revision} ${level}`).toBeLessThanOrEqual(24);
      }
    }
  }, 60_000);

  it("creates a Run on the first attempt without a retry mark", () => {
    const run = createRun("VALID-ONE", rowOf("classic-v2"));
    expect(run).not.toHaveProperty("attempt");
    expect(run).not.toHaveProperty("fallback");
  });
});
