import { beforeEach, describe, expect, it, vi } from "vitest";

// The mock makes every seed fail until `failures` attempts have passed.
const gate = vi.hoisted(() => ({ failUntil: Infinity, calls: 0 }));
vi.mock("../src/game/engine-gen2/validator.js", () => ({
  validateRun: () => {
    gate.calls += 1;
    return gate.calls <= gate.failUntil ? ["R-03"] : [];
  }
}));

const { applyAction, createRun } = await import("../src/game/engine-gen2/entry.js");
const { successorRulesRow } = await import("../src/game/engine-gen2/successor-table.js");
const { offlineReplayConfigFor, verifyRunReplay } = await import("../server/run-replay.js");

/**
 * The fewest moves from the Explorer through each Echo to the Gate, as a Run Action Log.
 * @param {any} run
 */
function winningLog(run) {
  /** @type {(r: number, c: number) => boolean} */
  const open = (r, c) => run.labyrinth[r]?.[c] === 1;
  const steps = { up: [-1, 0], right: [0, 1], down: [1, 0], left: [0, -1] };
  /** @type {(from: any, to: any) => string[]} */
  const path = (from, to) => {
    const queue = [{ ...from, moves: [] }];
    const seen = new Set([`${from.row},${from.col}`]);
    for (let index = 0; index < queue.length; index += 1) {
      const node = queue[index];
      if (node.row === to.row && node.col === to.col) return node.moves;
      for (const [direction, [dr, dc]] of Object.entries(steps)) {
        const row = node.row + dr;
        const col = node.col + dc;
        if (!open(row, col) || seen.has(`${row},${col}`)) continue;
        seen.add(`${row},${col}`);
        queue.push({ row, col, moves: [...node.moves, direction] });
      }
    }
    throw new Error("No path.");
  };
  let at = run.explorer;
  const moves = [];
  for (const target of [...run.echoes, run.gate]) {
    moves.push(...path(at, target));
    at = target;
  }
  return { version: 1, actions: moves.map((direction, index) => ({ type: "move", direction, elapsedMs: 100 * (index + 1) })) };
}

const config = () => ({ ...successorRulesRow("windways-v3", "bright-start", 5), wardenCount: 0 });

describe("E0e plain fallback Labyrinth (N-19)", () => {
  beforeEach(() => {
    gate.failUntil = Infinity;
    gate.calls = 0;
  });

  it("tries the seed once and 16 derived seeds, then returns the fallback", () => {
    const run = createRun("FORCED-FAIL", config());
    expect(gate.calls).toBe(17);
    expect(run.fallback).toBe(true);
  });

  it("builds a perfect maze with no Twist and keeps the counts that fit", () => {
    const run = createRun("FORCED-FAIL", config());
    const cells = (run.config.size - 1) / 2;
    const open = run.labyrinth.flat().filter((tile) => tile === 1).length;
    expect(open).toBe(2 * cells * cells - 1);
    expect([run.windways, run.echoBridges, run.tideDoors, run.signalBells].map((list) => list.length)).toEqual([0, 0, 0, 0]);
  });

  it("returns the same Labyrinth for the same seed and size", () => {
    expect(createRun("FORCED-FAIL", config())).toEqual(createRun("FORCED-FAIL", config()));
  });

  it("returns the first valid derived seed and marks the attempt", () => {
    gate.failUntil = 3;
    const run = createRun("FORCED-FAIL", config());
    expect(run.attempt).toBe(3);
    expect(run.fallback).toBeUndefined();
    expect(run.labyrinth).not.toEqual(createRun("FORCED-FAIL", config()).labyrinth);
  });

  it("keeps the mark and the Labyrinth through a restart", () => {
    const run = createRun("FORCED-FAIL", config());
    const again = applyAction(run, { type: "restart" });
    expect(again.fallback).toBe(true);
    expect(again.labyrinth).toEqual(run.labyrinth);
    gate.failUntil = 2;
    gate.calls = 0;
    const derived = createRun("FORCED-FAIL", config());
    expect(applyAction(derived, { type: "restart" }).labyrinth).toEqual(derived.labyrinth);
  });

  it("never throws on the fallback path, on the client or on the server replay", () => {
    const row = { ...offlineReplayConfigFor("bright-start", 5, "windways-v3"), wardenCount: 0 };
    const client = createRun("FORCED-FAIL", row);
    expect(client.fallback).toBe(true);
    const log = winningLog(client);
    let finished = client;
    for (const entry of log.actions) {
      finished = applyAction(finished, { type: "tick", deltaMs: entry.elapsedMs - finished.elapsedMs });
      finished = applyAction(finished, { type: "move", direction: /** @type {any} */ (entry.direction) });
    }
    expect(finished.status).toBe("won");
    /** @type {any} */
    let serverStart;
    const result = verifyRunReplay(log, {
      seed: "FORCED-FAIL",
      config: row,
      onStep: (run) => {
        serverStart ??= run;
      }
    });
    expect(serverStart.fallback).toBe(true);
    expect(serverStart).toEqual(client);
    expect(result.status).toBe("won");
    expect(result.score).toBe(finished.score);
    expect(result.moves).toBe(finished.moves);
  });
});
