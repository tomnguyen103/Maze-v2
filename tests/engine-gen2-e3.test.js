import { describe, expect, it } from "vitest";
import * as engine from "../src/game/engine-gen2/entry.js";
import { createRun as createCoreRun, planWardens } from "../src/game/engine-gen2/game-session.js";
import { validateRun } from "../src/game/engine-gen2/validator.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

const { applyAction, createRun } = engine;

/** @param {Record<string, any>} run */
const key = (run) => `${run.row},${run.col}`;
const manhattan = (/** @type {any} */ a, /** @type {any} */ b) => Math.abs(a.row - b.row) + Math.abs(a.col - b.col);

/** An 11x11 Labyrinth of walls whose only passages are the given row 4 columns plus extras. */
function corridor(/** @type {number[]} */ cols, /** @type {string[]} */ extras = []) {
  return Array.from({ length: 11 }, (_, row) =>
    Array.from({ length: 11 }, (_, col) =>
      (row === 4 && cols.includes(col)) || extras.includes(`${row},${col}`) ? 1 : 0
    )
  );
}

/**
 * A hand-built Run on a corridor, planned the way the engine plans at the end of an action.
 * @param {Record<string, any>} overrides
 */
function handRun(overrides) {
  const config = offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2");
  const base = createRun("G2-E3", { ...config, wardenCount: 0 });
  const run = {
    ...base,
    labyrinth: corridor([1, 2, 3, 4, 5, 6, 7, 8, 9]),
    explorer: { ...base.explorer, row: 4, col: 1 },
    echoes: [],
    gate: { row: 0, col: 0, open: false },
    wardens: [],
    windways: [],
    signalBells: [],
    rules: { ...base.rules, huntDistance: 7, interceptRadius: 9, spawnMinimum: 10 },
    ...overrides
  };
  return planWardens(run);
}

/** @param {number} id @param {number} col */
const warden = (id, col, row = 4) => ({ id, row, col, mode: /** @type {const} */ ("patrol"), next: { row, col } });

describe("gen2 Warden telegraph (US-03.1)", () => {
  it("US-03.1 N-02 N-28 each Warden step equals the prior telegraph", () => {
    const directions = /** @type {const} */ (["right", "down", "left", "up", "right", "right", "down", "down"]);
    let checked = 0;
    for (const seed of ["E3-A", "E3-B", "E3-C", "E3-D"]) {
      const config = offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2");
      let run = createRun(seed, { ...config, wardenCount: 3 });
      for (let turn = 0; turn < 40 && run.status === "active"; turn += 1) {
        const before = run;
        for (const w of before.wardens) expect(w.next, `${seed} turn ${turn}`).toBeDefined();
        const action = turn % 7 === 6 ? /** @type {const} */ ({ type: "pulse" }) : { type: /** @type {const} */ ("move"), direction: directions[turn % directions.length] };
        run = applyAction(before, action);
        if (run.moves === before.moves || run.status !== "active") continue;
        for (const w of run.wardens) {
          const prior = before.wardens.find((candidate) => candidate.id === w.id);
          expect(key(w), `${seed} turn ${turn} warden ${w.id}`).toBe(key(/** @type {any} */ (prior).next));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("US-03.1 N-02 the stored telegraph is the plan of the current state", () => {
    const config = offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2");
    let run = createRun("E3-PLAN", { ...config, wardenCount: 3 });
    for (let turn = 0; turn < 30 && run.status === "active"; turn += 1) {
      expect(planWardens(run).wardens).toEqual(run.wardens);
      run = applyAction(run, { type: "move", direction: turn % 2 ? "down" : "right" });
    }
  });

  it("US-03.1 N-24 a Pulse clears the heading", () => {
    const run = handRun({ wardens: [warden(0, 8)] });
    const moved = applyAction(run, { type: "move", direction: "right" });
    expect(moved.lastDirection).toBe("right");
    expect(applyAction(moved, { type: "pulse" }).lastDirection).toBeNull();
  });

  it("US-03.1 N-26 a Patrol Warden with a free neighbor never stays", () => {
    // The Patrol target (the Gate, no Echo left) is next door and reserved, so staying is the closest tile; the Warden must still move.
    const run = handRun({
      labyrinth: corridor([1, 2, 3, 4, 5, 6, 7, 8, 9]),
      gate: { row: 4, col: 8, open: true },
      explorer: { row: 4, col: 1, vitality: 3, maxVitality: 3 },
      rules: { ...handRun({}).rules, huntDistance: 2, interceptRadius: 4, spawnMinimum: 5 },
      wardens: [warden(0, 7)]
    });
    const [planned] = run.wardens;
    expect(planned.mode).toBe("patrol");
    expect(key(planned.next)).toBe("4,6");
    const stepped = applyAction(run, { type: "pulse" });
    expect(key(stepped.wardens[0])).toBe("4,6");
  });

  it("US-03.1 A-49 A-54 a Warden on a reserved tile within the hunt distance hunts", () => {
    // The Warden stands on the locked Gate; the BFS never enters it, so its distance comes from its neighbors.
    const run = handRun({
      gate: { row: 4, col: 8, open: false },
      explorer: { row: 4, col: 1, vitality: 3, maxVitality: 3 },
      wardens: [warden(0, 8)]
    });
    expect(run.wardens[0].mode).toBe("hunt");
    expect(key(run.wardens[0].next)).toBe("4,7");
  });

  it("US-03.1 A-54 an odd id within the hunt distance hunts, not intercepts", () => {
    const run = handRun({
      explorer: { row: 4, col: 1, vitality: 3, maxVitality: 3 },
      wardens: [warden(1, 5)]
    });
    expect(run.wardens[0].mode).toBe("hunt");
  });

  it("US-03.1 N-27 an uncollected Echo blocks the hunt distance", () => {
    const run = handRun({
      explorer: { row: 4, col: 1, vitality: 3, maxVitality: 3 },
      echoes: [{ row: 4, col: 3, collected: false }],
      wardens: [warden(0, 6)]
    });
    const moved = applyAction(run, { type: "move", direction: "right" });
    // Explorer at 4,2, Warden at 4,5 or 4,6 or 4,7: a raw distance of 4 hunts, the Echo tile blocks the route.
    expect(moved.wardens[0].mode).toBe("patrol");
  });

  it("US-03.1 N-27 a Windway source blocks the hunt distance", () => {
    const run = handRun({
      explorer: { row: 4, col: 1, vitality: 3, maxVitality: 3 },
      rules: { ...handRun({}).rules, twist: "windways" },
      windways: [{ id: 0, source: { row: 4, col: 3 }, destination: { row: 4, col: 8 }, direction: "right" }],
      wardens: [warden(0, 6)]
    });
    const moved = applyAction(run, { type: "pulse" });
    expect(moved.wardens[0].mode).toBe("patrol");
  });

  it("US-03.1 A-54 an odd id intercepts within the radius even with no heading", () => {
    const run = handRun({
      explorer: { row: 4, col: 1, vitality: 3, maxVitality: 3 },
      rules: { ...handRun({}).rules, huntDistance: 2, interceptRadius: 8 },
      wardens: [warden(0, 8), warden(1, 7, 4)]
    });
    const byId = new Map(run.wardens.map((w) => [w.id, w.mode]));
    expect(byId.get(1)).toBe("intercept");
    expect(byId.get(0)).toBe("patrol");
  });

  it("US-03.1 A-49 R-27 a telegraph targets the Gate only while the Explorer stands on it", () => {
    const base = {
      labyrinth: corridor([1, 2, 3, 4]),
      gate: { row: 4, col: 3, open: false },
      echoes: [{ row: 4, col: 1, collected: false }],
      explorer: { row: 4, col: 2, vitality: 3, maxVitality: 3 },
      wardens: [warden(0, 4)]
    };
    const away = handRun(base);
    expect(key(away.wardens[0].next)).not.toBe("4,3");
    const onGate = applyAction(away, { type: "move", direction: "right" });
    expect(onGate.event.type).toBe("gate-locked");
    expect(key(onGate.wardens[0].next)).toBe("4,3");
    // The Explorer steps off; the Warden acts its telegraph and lands on the Gate (N-02).
    const left = applyAction(onGate, { type: "move", direction: "left" });
    expect(key(left.wardens[0])).toBe("4,3");
    // A Warden on the Gate plans off it at the next action.
    expect(key(left.wardens[0].next)).not.toBe("4,3");
  });
});

describe("gen2 Signal Bell and Lure (US-03.2)", () => {
  const bell = [{ id: 0, row: 4, col: 5, spent: false }];
  const PASSAGES = ["2,4", "3,4", "3,5", "4,2", "4,4", "4,5", "4,6", "4,7", "4,8", "5,5"];
  const labyrinth = Array.from({ length: 9 }, (_, row) =>
    Array.from({ length: 9 }, (_, col) => (PASSAGES.includes(`${row},${col}`) ? 1 : 0))
  );
  /** @param {Record<string, any>} [overrides] */
  const bellRun = (overrides = {}) =>
    handRun({ labyrinth, explorer: { row: 4, col: 4, vitality: 3, maxVitality: 3 }, signalBells: bell, inSight: ["4,4", "4,5", "4,6"], ...overrides });

  it("US-03.2 Round 9 Low 11 a ring moves no Warden and shows Lured", () => {
    const run = bellRun({ wardens: [warden(0, 6)] });
    const rung = applyAction({ ...run, inSight: [...run.inSight, "4,6"] }, { type: "ring-bell" });
    expect(rung.event.type).toBe("signal-bell-rung");
    expect(key(rung.wardens[0])).toBe("4,6");
    expect(rung.wardens[0].mode).toBe("lured");
  });

  it("US-03.2 N-12 a Lured Warden never gets closer to the Explorer", () => {
    // The Bell sits between the Explorer and the Warden, so a raw Lure step would close in.
    const run = bellRun({ wardens: [warden(0, 6)] });
    const rung = applyAction({ ...run, inSight: [...run.inSight, "4,6"] }, { type: "ring-bell" });
    const { explorer } = rung;
    expect(manhattan(rung.wardens[0].next, explorer)).toBeGreaterThanOrEqual(manhattan(rung.wardens[0], explorer));
  });

  it("US-03.2 A-37 the Lure lasts one Warden step", () => {
    const run = bellRun({ wardens: [warden(0, 6)] });
    const rung = applyAction({ ...run, inSight: [...run.inSight, "4,6"] }, { type: "ring-bell" });
    const stepped = applyAction(rung, { type: "pulse" });
    expect(stepped.wardens[0].mode).not.toBe("lured");
  });

  it("US-03.2 a Bell ring ends the Pulse", () => {
    const run = bellRun({ wardens: [] });
    const pulsed = applyAction(run, { type: "pulse" });
    expect(pulsed.pulseExpiresAt).not.toBeNull();
    const rung = applyAction({ ...pulsed, inSight: [...pulsed.inSight, "4,5"] }, { type: "ring-bell" });
    expect(rung.event.type).toBe("signal-bell-rung");
    expect(rung.pulseExpiresAt).toBeNull();
    expect(rung.pulseVisible).toEqual([]);
  });

  it("US-03.2 A-21 the nearest unspent Bell in sight rings from range", () => {
    const far = [{ id: 0, row: 4, col: 7, spent: false }, { id: 1, row: 4, col: 6, spent: false }];
    const run = bellRun({ signalBells: far, wardens: [] });
    const rung = applyAction({ ...run, inSight: [...run.inSight, "4,6", "4,7"] }, { type: "ring-bell" });
    expect(rung.event.type).toBe("signal-bell-rung");
    expect(rung.signalBells.map((b) => b.spent)).toEqual([false, true]);
    // A Bell on a remembered-only tile does not ring.
    const hidden = applyAction({ ...run, signalBells: [far[0]], inSight: run.inSight.filter((t) => t !== "4,7") }, { type: "ring-bell" });
    expect(hidden.event.type).not.toBe("signal-bell-rung");
  });

  it("US-03.2 a Warden on a remembered-only tile is not Lured", () => {
    const run = bellRun({ wardens: [warden(0, 7)] });
    const rung = applyAction({ ...run, inSight: run.inSight.filter((t) => t !== "4,7"), pulseVisible: [] }, { type: "ring-bell" });
    expect(rung.event.type).toBe("signal-bell-rung");
    expect(rung.wardens[0].mode).not.toBe("lured");
  });
});

/** Base graph distance from the start tile, walls only. */
function baseDistances(/** @type {number[][]} */ labyrinth, /** @type {any} */ start) {
  const seen = new Map([[key(start), 0]]);
  const queue = [start];
  for (const at of queue) {
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const to = { row: at.row + dr, col: at.col + dc };
      if (labyrinth[to.row]?.[to.col] !== 1 || seen.has(key(to))) continue;
      seen.set(key(to), (seen.get(key(at)) ?? 0) + 1);
      queue.push(to);
    }
  }
  return seen;
}

describe("gen2 spawn distance and the validator (US-03.1)", () => {
  const config = { ...offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2"), wardenCount: 2 };

  it("US-03.1 R-17 the Rule 12 row keeps the radius and the spawn minimum", () => {
    const run = createRun("E3-ROW", config);
    expect(run.rules.interceptRadius).toBeGreaterThan(0);
    expect(run.rules.spawnMinimum).toBeGreaterThan(run.rules.interceptRadius);
    expect(() =>
      createCoreRun("E3-ROW", { ...config, rules: { ...run.rules, spawnMinimum: run.rules.interceptRadius } })
    ).toThrow("Run rules row is invalid.");
  });

  it("US-03.1 R-17 the validator reports a Warden inside the intercept radius", () => {
    const run = createCoreRun("E3-R17", { ...config, rules: createRun("E3-ROW", config).rules });
    const near = { ...run, wardens: [{ ...run.wardens[0], row: 1, col: 1 }, ...run.wardens.slice(1)] };
    expect(validateRun(near)).toContain("R-17");
    const far = validateRun(createRun("E3-R17", config));
    expect(far).not.toContain("R-17");
  });

  it("US-03.1 R-17 an ordinary Warden spawns beyond the intercept radius", () => {
    for (const seed of ["E3-S1", "E3-S2", "E3-S3", "E3-S4", "E3-S5"]) {
      const run = createRun(seed, config);
      if (run.fallback) continue;
      const distances = baseDistances(run.labyrinth, run.explorer);
      for (const w of run.wardens) expect(distances.get(key(w))).toBeGreaterThan(run.rules.interceptRadius);
    }
  });
});
