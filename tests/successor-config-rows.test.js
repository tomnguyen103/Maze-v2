import { describe, expect, it } from "vitest";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { successorRulesRow, SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-table.js";
import { DIFFICULTY_BANDS, QUEST_LEVELS, getLabyrinthConfig } from "../src/questions/quest-levels.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

const FIELDS = ["size", "echoCount", "wardenCount", "pulses", "vitality"];

/** One Labyrinth Number for each Difficulty Band. */
const BAND_NUMBERS = DIFFICULTY_BANDS.map((_, index) => index * 4 + 1);

/**
 * The fields rule 12 sets, flattened so two rows compare by value.
 * @param {Record<string, any>} row
 */
function signature(row) {
  return JSON.stringify([...FIELDS.map((field) => row[field]), row.rules]);
}

describe("successor config rows (rule 12, N-31)", () => {
  // A twisted revision fits one Atlas Region only, so its rows are built from the table directly.
  /** @param {string} revision @param {string} levelId */
  const rowsOf = (revision, levelId) =>
    BAND_NUMBERS.flatMap((number) => {
      try {
        return [successorRulesRow(revision, levelId, number)];
      } catch (error) {
        // Only the expected region refusal skips a band; any other error fails the test.
        if (error instanceof Error && error.message.includes("does not fit Labyrinth")) return [];
        throw error;
      }
    });

  it.each(SUCCESSOR_REVISIONS)("%s builds the expected row count for each Quest Level", (revision) => {
    for (const level of QUEST_LEVELS) {
      expect(rowsOf(revision, level.id)).toHaveLength(revision === "classic-v2" ? BAND_NUMBERS.length : 1);
    }
  });

  it.each(SUCCESSOR_REVISIONS)("%s keeps size and wardenCount of generation 1", (revision) => {
    for (const level of QUEST_LEVELS) {
      for (const row of rowsOf(revision, level.id)) {
        const number = BAND_NUMBERS[DIFFICULTY_BANDS.indexOf(row.ruleset.atlasRegionId)];
        const base = getLabyrinthConfig(level.id, number);
        expect(row.size).toBe(base.size);
        expect(row.wardenCount).toBe(base.wardenCount);
        expect(row.echoCount).toBe(base.echoCount);
      }
    }
  });

  it("gives no two bands of one Quest Level the same classic-v2 row", () => {
    for (const level of QUEST_LEVELS) {
      const rows = rowsOf("classic-v2", level.id).map(signature);
      expect(new Set(rows).size).toBe(rows.length);
    }
  });

  it("gives no two bands of one Quest Level the same row, on every revision", async () => {
    const { successorConfigRow } = await import("../src/game/engine-gen2/config-rows.js");
    for (const revision of SUCCESSOR_REVISIONS) {
      for (const level of QUEST_LEVELS) {
        const rows = BAND_NUMBERS.map((number) => {
          const base = getLabyrinthConfig(level.id, number);
          return signature({ ...base, ...successorConfigRow(revision, DIFFICULTY_BANDS[BAND_NUMBERS.indexOf(number)], base) });
        });
        expect(new Set(rows).size, `${revision} ${level.id}`).toBe(rows.length);
      }
    }
  });

  it("names the Atlas Regions as the Difficulty Bands do", async () => {
    const { successorConfigRow } = await import("../src/game/engine-gen2/config-rows.js");
    for (const id of DIFFICULTY_BANDS) {
      expect(() => successorConfigRow("classic-v2", id, { vitality: 3, pulses: 2 })).not.toThrow();
    }
  });

  it("makes createRun fill the row of the revision from a generation 1 config", () => {
    const number = 17;
    const row = successorRulesRow("classic-v2", "maze-master", number);
    const run = createRun("ROW-A", { ...getLabyrinthConfig("maze-master", number), ruleset: row.ruleset });
    expect(run.rules).toEqual(row.rules);
    expect(run.config.pulses).toBe(row.pulses);
    expect(run.config.vitality).toBe(row.vitality);
  });

  it("keeps a caller row as given", () => {
    const row = successorRulesRow("classic-v2", "maze-master", 17);
    const again = createRun("ROW-A", row);
    expect(again.rules).toEqual(row.rules);
    expect(again.config.pulses).toBe(row.pulses);
  });

  it("reads the row of the revision on the server", () => {
    const config = offlineReplayConfigFor("maze-master", 17, "classic-v2");
    const row = successorRulesRow("classic-v2", "maze-master", 17);
    const run = createRun("ROW-A", config);
    expect(run.rules).toEqual(row.rules);
    expect(run.config.pulses).toBe(row.pulses);
  });
});
