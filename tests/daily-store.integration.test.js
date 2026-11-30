import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { normalizeDatabaseConnectionString } from "../server/database.js";
import {
  createDailyStore,
  DailyVersionMismatchError
} from "../server/daily-store.js";
import { createPlayerStore } from "../server/player-store.js";

const databaseUrl = process.env.DATABASE_URL ?? "";
const runIntegration =
  process.env.RUN_DATABASE_INTEGRATION === "1" && Boolean(databaseUrl);
/** @type {Pool | null} */
let pool = null;
/** @type {string[]} */
const createdUsers = [];

describe.runIf(runIntegration)("Verified Daily store on PostgreSQL", () => {
  beforeAll(async () => {
    pool = new Pool({
      connectionString: normalizeDatabaseConnectionString(databaseUrl),
      max: 2
    });
    const existing = await pool.query(
      `SELECT
         to_regclass('public.verified_daily_submissions') AS submissions,
         to_regclass('public.verified_daily_entries') AS entries`
    );
    if (!existing.rows[0]?.submissions || !existing.rows[0]?.entries) {
      throw new Error("Apply the repository migrations before integration tests.");
    }
  });

  afterAll(async () => {
    try {
      if (pool && createdUsers.length > 0) {
        await pool.query(
          "DELETE FROM players WHERE clerk_user_id = ANY($1::text[])",
          [createdUsers]
        );
      }
    } finally {
      await pool?.end();
    }
  });

  it("keeps one idempotent best result and ranks public facts deterministically", async () => {
    if (!pool) throw new Error("Database pool was not initialized.");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const firstUser = `daily_first_${suffix}`;
    const secondUser = `daily_second_${suffix}`;
    createdUsers.push(firstUser, secondUser);
    const date = "2099-07-26";
    const players = createPlayerStore(pool);
    const daily = createDailyStore(pool);

    await players.saveProfile(firstUser, {
      username: `Moss ${suffix}`,
      usernameKey: `moss-${suffix}`,
      explorerPalette: "sunset",
      playgroundPalette: "twilight"
    });
    await players.saveProfile(secondUser, {
      username: `River ${suffix}`,
      usernameKey: `river-${suffix}`,
      explorerPalette: "sunset",
      playgroundPalette: "twilight"
    });

    const first = {
      idempotencyKey: `daily_${suffix}_first`,
      date,
      dailyVersion: 1,
      username: `Moss ${suffix}`,
      score: 900,
      wardensDefeated: 2,
      echoesCollected: 4,
      moves: 76,
      elapsedMs: 7600
    };
    await expect(daily.submitVerifiedEntry(firstUser, first)).resolves.toMatchObject({
      duplicate: false,
      improved: true
    });
    await expect(daily.submitVerifiedEntry(firstUser, first)).resolves.toMatchObject({
      duplicate: true,
      improved: false,
      entry: { score: 900, moves: 76 }
    });
    await expect(
      daily.submitVerifiedEntry(firstUser, {
        ...first,
        idempotencyKey: `daily_${suffix}_worse`,
        score: 800,
        moves: 70
      })
    ).resolves.toMatchObject({
      duplicate: false,
      improved: false,
      entry: { score: 900, moves: 76 }
    });
    await expect(
      daily.submitVerifiedEntry(firstUser, {
        ...first,
        idempotencyKey: `daily_${suffix}_better`,
        score: 990,
        moves: 60
      })
    ).resolves.toMatchObject({
      duplicate: false,
      improved: false,
      bestResult: "unchanged",
      entry: { score: 900, moves: 76 }
    });
    await daily.submitVerifiedEntry(secondUser, {
      ...first,
      idempotencyKey: `daily_${suffix}_second`,
      username: `River ${suffix}`,
      score: 900,
      moves: 70
    });

    const board = await daily.getLeaderboard(date, 10);
    expect(board.slice(0, 2)).toEqual([
      {
        rank: 1,
        username: `River ${suffix}`,
        score: 900,
        moves: 70
      },
      {
        rank: 2,
        username: `Moss ${suffix}`,
        score: 900,
        moves: 76
      }
    ]);
    expect(JSON.stringify(board)).not.toContain(firstUser);
    expect(JSON.stringify(board)).not.toContain(secondUser);

    const concurrentUser = `daily_concurrent_${suffix}`;
    createdUsers.push(concurrentUser);
    const concurrentDate = "2099-07-27";
    await players.saveProfile(concurrentUser, {
      username: `Cedar ${suffix}`,
      usernameKey: `cedar-${suffix}`,
      explorerPalette: "sunset",
      playgroundPalette: "twilight"
    });
    const concurrentEntries = [
      {
        ...first,
        date: concurrentDate,
        idempotencyKey: `daily_${suffix}_concurrent_low`,
        username: `Cedar ${suffix}`,
        score: 800,
        moves: 80
      },
      {
        ...first,
        date: concurrentDate,
        idempotencyKey: `daily_${suffix}_concurrent_high`,
        username: `Cedar ${suffix}`,
        score: 900,
        moves: 70
      }
    ];
    const concurrentResults = await Promise.all(
      concurrentEntries.map((entry) =>
        daily.submitVerifiedEntry(concurrentUser, entry)
      )
    );
    expect(
      concurrentResults.filter((result) => result.bestResult === "created")
    ).toHaveLength(1);
    // N-08: whichever escape the lock admits first stays final.
    const createdResult = concurrentResults.find(
      (result) => result.bestResult === "created"
    );
    expect(
      concurrentResults.filter((result) => result.bestResult === "unchanged")
    ).toHaveLength(1);
    await expect(daily.getLeaderboard(concurrentDate, 10)).resolves.toEqual([
      {
        rank: 1,
        username: `Cedar ${suffix}`,
        score: createdResult?.entry.score,
        moves: createdResult?.entry.moves
      }
    ]);
    for (const [index, entry] of concurrentEntries.entries()) {
      await expect(
        daily.submitVerifiedEntry(concurrentUser, entry)
      ).resolves.toMatchObject({
        duplicate: true,
        improved: false,
        bestResult: concurrentResults[index].bestResult,
        entry: concurrentResults[index].entry
      });
    }
  });
  it("refuses a second daily_version for a date under the date lock (V3b)", async () => {
    if (!pool) throw new Error("Database pool was not initialized.");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const users = [`daily_v3b_a_${suffix}`, `daily_v3b_b_${suffix}`];
    createdUsers.push(...users);
    const players = createPlayerStore(pool);
    const daily = createDailyStore(pool);
    for (const [index, userId] of users.entries()) {
      await players.saveProfile(userId, {
        username: `Vee${index} ${suffix}`,
        usernameKey: `vee${index}-${suffix}`,
        explorerPalette: "sunset",
        playgroundPalette: "twilight"
      });
    }
    const entry = (/** @type {number} */ index, /** @type {number} */ dailyVersion) => ({
      idempotencyKey: `daily_${suffix}_v3b_${index}`,
      date: "2099-07-28",
      dailyVersion,
      username: `Vee${index} ${suffix}`,
      score: 700,
      wardensDefeated: 1,
      echoesCollected: 3,
      moves: 60,
      elapsedMs: 6000
    });

    await expect(
      daily.submitVerifiedEntry(users[0], entry(0, 1))
    ).resolves.toMatchObject({ bestResult: "created" });
    await expect(
      daily.submitVerifiedEntry(users[1], entry(1, 2))
    ).rejects.toBeInstanceOf(DailyVersionMismatchError);
    await expect(daily.getLeaderboard("2099-07-28", 10)).resolves.toHaveLength(1);

    // Two Explorers racing for one date both finish: the date lock only orders them.
    const racers = [`daily_v3b_c_${suffix}`, `daily_v3b_d_${suffix}`];
    createdUsers.push(...racers);
    for (const [index, userId] of racers.entries()) {
      await players.saveProfile(userId, {
        username: `Rac${index} ${suffix}`,
        usernameKey: `rac${index}-${suffix}`,
        explorerPalette: "sunset",
        playgroundPalette: "twilight"
      });
    }
    const results = await Promise.all(
      racers.map((userId, index) =>
        daily.submitVerifiedEntry(userId, {
          ...entry(index + 2, 1),
          date: "2099-07-29",
          username: `Rac${index} ${suffix}`
        })
      )
    );
    expect(results.map((result) => result.bestResult)).toEqual([
      "created",
      "created"
    ]);
  });
});
