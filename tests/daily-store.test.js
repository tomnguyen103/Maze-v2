import { describe, expect, it, vi } from "vitest";
import {
  createDailyStore,
  DailyVersionMismatchError
} from "../server/daily-store.js";

const STORED_ENTRY = {
  rank: "1",
  username: "Moss Runner",
  daily_date: "2026-07-26",
  score: 900,
  moves: 76,
  elapsed_ms: 7600,
  achieved_at: "2026-07-26T12:30:00.000Z",
  player_id: "user_private"
};

/**
 * @param {(
 *   sql: string,
 *   values?: unknown[]
 * ) => Promise<{ rows: Record<string, unknown>[] }>} query
 */
function tenantPool(query) {
  const clientQuery = vi.fn(async (sql, values) => {
    if (
      sql === "BEGIN" ||
      sql === "COMMIT" ||
      sql === "ROLLBACK" ||
      sql.includes("set_config")
    ) {
      return { rows: [] };
    }
    return query(sql, values);
  });
  return {
    query: vi.fn(query),
    clientQuery,
    connect: vi.fn(async () => ({
      query: clientQuery,
      release: vi.fn()
    }))
  };
}

const VERIFIED = {
  idempotencyKey: "daily_01J1MOSSWATCH",
  date: "2026-07-26",
  dailyVersion: 1,
  username: "Moss Runner",
  score: 900,
  wardensDefeated: 2,
  echoesCollected: 4,
  moves: 76,
  elapsedMs: 7600
};

describe("Verified Daily store", () => {
  it("returns a private-key-stable bounded public ranking", async () => {
    const pool = tenantPool(async () => ({ rows: [STORED_ENTRY] }));
    const store = createDailyStore(pool);

    await expect(store.getLeaderboard("2026-07-26")).resolves.toEqual([
      {
        rank: 1,
        username: "Moss Runner",
        score: 900,
        moves: 76
      }
    ]);
    const [sql, values] = pool.query.mock.calls[0];
    expect(values).toEqual(["2026-07-26", 10]);
    expect(sql).toContain("score DESC");
    expect(sql).toContain("moves ASC");
    expect(sql).toContain("achieved_at ASC");
    expect(sql).toContain("player_id ASC");
    expect(sql).toContain("LIMIT $2");
  });

  it("records an idempotency key and creates the first entry atomically", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...STORED_ENTRY, rank: undefined }] });
    const pool = tenantPool(query);

    await expect(
      createDailyStore(pool).submitVerifiedEntry("user_123", VERIFIED)
    ).resolves.toEqual({
      duplicate: false,
      improved: true,
      bestResult: "created",
      entry: {
        username: "Moss Runner",
        score: 900,
        moves: 76
      }
    });

    expect(query.mock.calls[0][0]).toContain("pg_advisory_xact_lock");
    expect(query.mock.calls[0][1]).toEqual(["2026-07-26"]);
    expect(query.mock.calls[1][0]).toContain("pg_advisory_xact_lock");
    expect(query.mock.calls[2][0]).toContain(
      "FROM verified_daily_submissions"
    );
    expect(query.mock.calls[3][0]).toContain(
      "FROM verified_daily_entries"
    );
    expect(query.mock.calls[3][0]).toContain("FOR UPDATE OF entries");
    expect(query.mock.calls[3][0]).not.toContain("JOIN players");
    expect(query.mock.calls[4][0]).toContain("daily_version");
    expect(query.mock.calls[4][1]).toEqual(["2026-07-26"]);
    expect(query.mock.calls[5][0]).toContain(
      "INSERT INTO verified_daily_submissions"
    );
    expect(query.mock.calls[5][1]).toEqual([
      "user_123",
      "2026-07-26",
      "daily_01J1MOSSWATCH",
      1,
      900,
      2,
      4,
      76,
      7600,
      "created",
      900,
      76
    ]);
    expect(query.mock.calls[6][0]).toContain(
      "INSERT INTO verified_daily_entries"
    );
    expect(query.mock.calls[6][0]).toContain("DO NOTHING");
    expect(query.mock.calls[6][0]).not.toContain("DO UPDATE");
  });

  it("keeps the first escape final and reports a later better escape as unchanged (N-08)", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ ...STORED_ENTRY, score: 800, moves: 80 }]
      })
      .mockResolvedValueOnce({ rows: [{ daily_version: 1 }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      createDailyStore(tenantPool(query)).submitVerifiedEntry(
        "user_123",
        VERIFIED
      )
    ).resolves.toMatchObject({
      duplicate: false,
      improved: false,
      bestResult: "unchanged",
      entry: { score: 800, moves: 80 }
    });
    expect(query).toHaveBeenCalledTimes(6);
    expect(
      query.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO verified_daily_entries")
      )
    ).toBe(false);
    expect(query.mock.calls[5][1].slice(-3)).toEqual(["unchanged", 800, 80]);
  });

  it("returns the original response for a duplicate after later improvements", async () => {
    const duplicateQuery = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          username: "Moss Runner",
          score: 900,
          moves: 76,
          best_result: "created"
        }]
      });
    await expect(
      createDailyStore(tenantPool(duplicateQuery)).submitVerifiedEntry(
        "user_123",
        VERIFIED
      )
    ).resolves.toMatchObject({
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { score: 900, moves: 76 }
    });
    expect(duplicateQuery).toHaveBeenCalledTimes(3);
  });

  it("refuses a Daily version that differs from the date's prior version before any insert (V3b)", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ daily_version: 1 }] });

    await expect(
      createDailyStore(tenantPool(query)).submitVerifiedEntry("user_123", {
        ...VERIFIED,
        dailyVersion: 2
      })
    ).rejects.toBeInstanceOf(DailyVersionMismatchError);
    expect(query.mock.calls[0][0]).toContain("pg_advisory_xact_lock");
    expect(query.mock.calls[0][1]).toEqual(["2026-07-26"]);
    expect(
      query.mock.calls.some(([sql]) => String(sql).includes("INSERT"))
    ).toBe(false);
  });

  it("looks up a stored submission by key without a lock or a write (B-111)", async () => {
    const found = vi.fn().mockResolvedValueOnce({
      rows: [{ username: "x", score: 900, moves: 76, best_result: "created" }]
    });
    const pool = tenantPool(found);
    await expect(
      createDailyStore(pool).findSubmission("user_123", VERIFIED)
    ).resolves.toMatchObject({
      duplicate: true,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    });
    expect(found).toHaveBeenCalledTimes(1);
    expect(found.mock.calls[0][0]).not.toContain("INSERT");

    const none = vi.fn().mockResolvedValueOnce({ rows: [] });
    await expect(
      createDailyStore(tenantPool(none)).findSubmission("user_123", VERIFIED)
    ).resolves.toBeNull();
  });

  it("returns the current best without rewriting a worse new submission", async () => {
    const worseQuery = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ score: 900, moves: 76 }] })
      .mockResolvedValueOnce({ rows: [{ daily_version: 1 }] })
      .mockResolvedValueOnce({ rows: [] });
    await expect(
      createDailyStore(tenantPool(worseQuery)).submitVerifiedEntry(
        "user_123",
        { ...VERIFIED, idempotencyKey: "daily_01J1WORSEPATH", moves: 90 }
      )
    ).resolves.toMatchObject({
      duplicate: false,
      improved: false,
      bestResult: "unchanged",
      entry: {
        username: "Moss Runner",
        score: 900,
        moves: 76
      }
    });
    expect(worseQuery).toHaveBeenCalledTimes(6);
    expect(worseQuery.mock.calls[5][0]).toContain(
      "INSERT INTO verified_daily_submissions"
    );
    expect(worseQuery.mock.calls[5][1]).toEqual(
      expect.arrayContaining(["unchanged", 900, 76])
    );
  });
});
