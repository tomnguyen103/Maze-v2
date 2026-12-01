import { describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { pulseRadius } from "../src/game/engine-gen2/helpers.js";
import { successorConfigRow } from "../src/game/engine-gen2/config-rows.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";
import { N21_LIMIT, pooledMedian } from "../scripts/sweep-e5-pulse.mjs";

/** A 11 x 11 Labyrinth: a corridor on row 4 and a walled-off passage at 4,8 reached only through row 4. */
function hand(/** @type {Record<string, any>} */ overrides = {}) {
  const base = createRun("G2-E5", { ...offlineReplayConfigFor("trail-scout", 2, "classic-v2"), wardenCount: 0 });
  const labyrinth = Array.from({ length: 11 }, (_, row) =>
    Array.from({ length: 11 }, (_, col) => (row === 4 && col >= 1 && col <= 5) || (row === 6 && col === 4) ? 1 : 0)
  );
  return { ...base, labyrinth, explorer: { ...base.explorer, row: 4, col: 4 }, echoes: [], windways: [], revealed: [], inSight: [], ...overrides };
}

describe("gen2 Pulse memory and refusal (ADR 0075)", () => {
  it("A-24 a Pulse adds tiles behind a wall to revealed", () => {
    const next = applyAction(hand(), { type: "pulse" });
    expect(next.revealed).toContain("6,4");
    expect(next.revealed).toContain("4,8");
    expect(next.pulseVisible).toEqual(expect.arrayContaining(next.revealed));
    expect(next.pulseExpiresAt).toBe(next.moves + 2);
  });

  it("Rule 8 the radius follows the Labyrinth size", () => {
    expect([11, 13, 15, 17, 19, 21, 23].map(pulseRadius)).toEqual([4, 5, 6, 7, 8, 9, 10]);
  });

  it("N-14 a Pulse that adds no tile is refused and changes only the event", () => {
    const first = applyAction(hand(), { type: "pulse" });
    const known = { ...first, pulseVisible: [], pulseExpiresAt: null };
    const refused = applyAction(known, { type: "pulse" });
    expect(refused).toEqual({ ...known, event: { type: "pulse-refused", message: "The Pulse finds no new tile." }, events: [{ type: "pulse-refused", message: "The Pulse finds no new tile." }] });
    expect(refused.pulses).toBe(known.pulses);
    expect(refused.moves).toBe(known.moves);
  });

  it("a Pulse at 0 Pulses still gives pulse-empty", () => {
    expect(applyAction(hand({ pulses: 0 }), { type: "pulse" }).event.type).toBe("pulse-empty");
  });

  it("A-28 a Run holds the Pulse count of its row", () => {
    const config = offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2");
    const row = successorConfigRow("warden-bells-v2", config.ruleset.atlasRegionId, { vitality: config.vitality, pulses: config.pulses });
    expect(createRun("G2-E5-A28", config).pulses).toBe(row.pulses);
  });

  it("N-21 the median unknown share after 8 Moves and 1 Pulse is at most 0.70", () => {
    const result = pooledMedian(2);
    expect(result.runs + result.interrupted).toBe(3 * 20 * 2);
    expect(result.median).toBeLessThanOrEqual(N21_LIMIT);
  });
});
