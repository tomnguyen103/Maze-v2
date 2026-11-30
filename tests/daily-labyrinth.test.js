import { describe, expect, it } from "vitest";
import {
  createDailyContract,
  getDailyQuestion,
  isDailyCurrent,
  loadDailyRecord,
  resolveDailyRequest,
  saveDailyResult,
  utcDateKey
} from "../src/game/daily-labyrinth.js";
import { createRun } from "../src/game/engine-gen1/game-session.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";

function createStorage() {
  /** @type {Map<string, string>} */
  const values = new Map();
  return {
    /** @param {string} key */
    getItem: (key) => values.get(key) ?? null,
    /** @param {string} key @param {string} value */
    setItem: (key, value) => values.set(key, value)
  };
}

describe("Daily Shared Labyrinth", () => {
  it("derives one stable casual contract from a UTC date", () => {
    expect(createDailyContract("2026-07-26")).toEqual({
      version: 1,
      date: "2026-07-26",
      seed: "DAILY-20260726",
      levelId: "trail-scout",
      labyrinthNumber: 5,
      questionStartOrdinal: 1322240
    });
    expect(utcDateKey(new Date("2026-07-26T23:59:59.999-05:00"))).toBe(
      "2026-07-27"
    );
  });

  it("serves the same reviewed bundled Question sequence without a provider", () => {
    const daily = createDailyContract("2026-07-26");

    expect([0, 1, 2].map((index) => getDailyQuestion(daily, index).id)).toEqual([
      "scout-developing-1322240",
      "scout-developing-1322241",
      "scout-developing-1322242"
    ]);
    expect(
      createDailyContract("2026-07-27").questionStartOrdinal -
        daily.questionStartOrdinal
    ).toBe(64);
  });

  it("gives two clients the same maze and Question order for one UTC date", () => {
    const firstDaily = createDailyContract("2026-07-26");
    const secondDaily = createDailyContract("2026-07-26");
    const firstRun = createRun(
      firstDaily.seed,
      getLabyrinthConfig(firstDaily.levelId, firstDaily.labyrinthNumber)
    );
    const secondRun = createRun(
      secondDaily.seed,
      getLabyrinthConfig(secondDaily.levelId, secondDaily.labyrinthNumber)
    );
    const firstQuestions = [0, 1, 2].map((index) =>
      getDailyQuestion(firstDaily, index)
    );
    const secondQuestions = [0, 1, 2].map((index) =>
      getDailyQuestion(secondDaily, index)
    );

    expect(firstRun).toEqual(secondRun);
    expect(firstQuestions).toEqual(secondQuestions);
  });

  it("accepts only today's UTC link and explains every other date as expired", () => {
    const now = new Date("2026-07-26T23:59:59.999Z");

    expect(resolveDailyRequest(null, now)).toEqual({
      status: "none",
      requestedDate: null,
      currentDate: "2026-07-26"
    });
    expect(resolveDailyRequest("2026-07-26", now)).toEqual({
      status: "current",
      requestedDate: "2026-07-26",
      currentDate: "2026-07-26"
    });
    expect(resolveDailyRequest("2026-07-25", now)).toEqual({
      status: "expired",
      requestedDate: "2026-07-25",
      currentDate: "2026-07-26"
    });
    expect(resolveDailyRequest("not-a-date", now)).toEqual({
      status: "expired",
      requestedDate: null,
      currentDate: "2026-07-26"
    });
    expect(
      isDailyCurrent(
        createDailyContract("2026-07-26"),
        new Date("2026-07-26T23:59:59.999Z")
      )
    ).toBe(true);
    expect(
      isDailyCurrent(
        createDailyContract("2026-07-26"),
        new Date("2026-07-27T00:00:00.000Z")
      )
    ).toBe(false);
  });

  it("keeps one local Personal Best per date and never stores identity data", () => {
    const storage = createStorage();
    const daily = createDailyContract("2026-07-26");

    expect(
      saveDailyResult(
        daily,
        { outcome: "defeated", elapsedMs: 9000, moves: 14 },
        storage
      ).persisted
    ).toBe(true);
    expect(loadDailyRecord(daily.date, storage)).toEqual({
      version: 1,
      date: "2026-07-26",
      seed: "DAILY-20260726",
      completed: false,
      bestElapsedMs: null,
      bestMoves: null
    });

    saveDailyResult(
      daily,
      { outcome: "escaped", elapsedMs: 8000, moves: 12 },
      storage
    );
    saveDailyResult(
      daily,
      { outcome: "escaped", elapsedMs: 9000, moves: 10 },
      storage
    );
    expect(loadDailyRecord(daily.date, storage)).toEqual({
      version: 1,
      date: "2026-07-26",
      seed: "DAILY-20260726",
      completed: true,
      bestElapsedMs: 8000,
      bestMoves: 12
    });
    expect(storage.getItem("echo-maze:daily-records:v1")).not.toMatch(
      /name|email|username|score|quest/i
    );
  });

  it("reports when a Daily result could not be stored locally", () => {
    const daily = createDailyContract("2026-07-26");
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("storage unavailable");
      }
    };

    expect(
      saveDailyResult(
        daily,
        { outcome: "escaped", elapsedMs: 8000, moves: 12 },
        storage
      )
    ).toEqual({
      persisted: false,
      record: {
        version: 1,
        date: "2026-07-26",
        seed: "DAILY-20260726",
        completed: true,
        bestElapsedMs: 8000,
        bestMoves: 12
      }
    });
  });

  it("recovers safely from malformed Daily storage", () => {
    const storage = createStorage();
    storage.setItem("echo-maze:daily-records:v1", "{broken");

    expect(loadDailyRecord("2026-07-26", storage)).toBeNull();
  });
});

describe("Daily contract version", () => {
  it("defaults to version 1 and gives version 2 the same contract", () => {
    expect(createDailyContract("2026-07-26", 1)).toEqual(
      createDailyContract("2026-07-26")
    );
    expect(createDailyContract("2026-07-26", 2)).toEqual({
      ...createDailyContract("2026-07-26"),
      version: 2
    });
  });

  it("throws on an illegal version", () => {
    for (const version of [0, 3, 1.5, "2", null]) {
      expect(() =>
        createDailyContract("2026-07-26", /** @type {any} */ (version))
      ).toThrow();
    }
  });

  it("saves a version 2 result as a loadable version 1 record", () => {
    const storage = createStorage();
    const daily = createDailyContract("2026-07-26", 2);
    expect(
      saveDailyResult(
        daily,
        { outcome: "escaped", elapsedMs: 8000, moves: 12 },
        storage
      ).persisted
    ).toBe(true);
    expect(loadDailyRecord(daily.date, storage)).toEqual({
      version: 1,
      date: "2026-07-26",
      seed: "DAILY-20260726",
      completed: true,
      bestElapsedMs: 8000,
      bestMoves: 12
    });
  });

  it("refuses a result for a tampered version 2 contract", () => {
    expect(() =>
      saveDailyResult(
        { ...createDailyContract("2026-07-26", 2), seed: "DAILY-20260727" },
        { outcome: "escaped", elapsedMs: 1, moves: 1 },
        createStorage()
      )
    ).toThrow("Cannot save an invalid Daily result.");
  });
});
