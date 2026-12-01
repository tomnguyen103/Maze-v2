import { describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

// A 9x9 Labyrinth of walls (0) with these passages (1), Explorer start at 4,5:
//   row 2: col 4        row 3: cols 4, 5       row 4: cols 2, 4 to 8
//   row 5: col 5
const PASSAGES = ["2,4", "3,4", "3,5", "4,2", "4,4", "4,5", "4,6", "4,7", "4,8", "5,5"];
const labyrinth = Array.from({ length: 9 }, (_, row) =>
  Array.from({ length: 9 }, (_, col) => (PASSAGES.includes(`${row},${col}`) ? 1 : 0))
);

/** @param {Record<string, unknown>} [overrides] */
function fogRun(overrides = {}) {
  const config = offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2");
  const base = createRun("G2-WARDEN-BELLS-V2", { ...config, wardenCount: 0 });
  return {
    ...base,
    labyrinth,
    explorer: { ...base.explorer, row: 4, col: 5 },
    echoes: [],
    gate: { row: 0, col: 0, open: false },
    wardens: [],
    windways: [],
    signalBells: [],
    ...overrides
  };
}

/** The Run after the Explorer steps west from 4,5 to 4,4. */
const stepped = (/** @type {Record<string, unknown>} */ overrides = {}) =>
  applyAction(fogRun(overrides), { type: "move", direction: "left" });

describe("gen2 Fog line of sight (rule 1)", () => {
  it("N-10 a Move reveals no tile behind a wall", () => {
    const run = stepped();
    expect(run.explorer).toMatchObject({ row: 4, col: 4 });
    // Straight: 4,2 is a passage behind the wall at 4,3. Diagonal: 5,3 has two walls between.
    expect(run.inSight).not.toContain("4,2");
    expect(run.inSight).not.toContain("5,3");
    expect(run.revealed).not.toContain("4,2");
    expect(run.revealed).not.toContain("5,3");
  });

  it("N-10 a Move shows the wall face and a tile past an open tile", () => {
    const run = stepped();
    // The wall next to the Explorer, the straight tile past a passage, and a diagonal with one open way.
    expect(run.inSight).toEqual(expect.arrayContaining(["4,3", "2,4", "4,6", "3,5", "5,5"]));
  });

  it("A-05 a tile that leaves sight stays revealed and leaves inSight", () => {
    const run = stepped();
    expect(run.inSight).toContain("2,4");
    const back = applyAction(applyAction(run, { type: "move", direction: "right" }), { type: "move", direction: "right" });
    expect(back.explorer).toMatchObject({ row: 4, col: 6 });
    expect(back.inSight).not.toContain("2,4");
    expect(back.revealed).toContain("2,4");
  });

  it("A-05 revealed only grows across Moves", () => {
    let run = /** @type {any} */ (fogRun());
    for (const direction of ["left", "up", "down", "right", "right", "right", "left"]) {
      const next = applyAction(run, /** @type {never} */ ({ type: "move", direction }));
      expect(next.revealed).toEqual(expect.arrayContaining(run.revealed));
      expect(next.revealed).toEqual(expect.arrayContaining(next.inSight));
      run = next;
    }
  });

  it("A-05 a Pulse, a Signal Bell, and a tick keep inSight unchanged", () => {
    const run = stepped({ signalBells: [{ id: 0, row: 4, col: 5, spent: false }] });
    const acts = [{ type: "pulse" }, { type: "ring-bell" }, { type: "tick", deltaMs: 250 }];
    for (const action of acts) {
      expect(applyAction(run, /** @type {never} */ (action)).inSight).toEqual(run.inSight);
    }
  });
});

describe("gen2 Lure reads inSight", () => {
  const bell = [{ id: 0, row: 4, col: 5, spent: false }];

  it("a Warden on a remembered-only tile does not move when a Bell rings", () => {
    const run = stepped({ signalBells: bell });
    const warden = { id: 0, row: 4, col: 7, mode: /** @type {const} */ ("patrol"), next: { row: 4, col: 7 }, spawn: { row: 4, col: 7 } };
    const rung = applyAction({ ...run, wardens: [warden], revealed: [...run.revealed, "4,7"] }, { type: "ring-bell" });
    expect(rung.event.type).toBe("signal-bell-rung");
    expect(rung.wardens[0]).toMatchObject({ row: 4, col: 7 });
  });

  it("a Warden in sight is Lured and the ring moves no Warden", () => {
    const run = stepped({ signalBells: bell });
    expect(run.inSight).toContain("4,6");
    const warden = { id: 0, row: 4, col: 6, mode: /** @type {const} */ ("patrol"), next: { row: 4, col: 6 }, spawn: { row: 4, col: 6 } };
    const rung = applyAction({ ...run, wardens: [warden] }, { type: "ring-bell" });
    // The Bell lies between the Explorer and the Warden, so a Lured step would close in (N-12). The Warden stays.
    expect(rung.wardens[0]).toMatchObject({ row: 4, col: 6, mode: "lured", next: { row: 4, col: 6 } });
  });
});
