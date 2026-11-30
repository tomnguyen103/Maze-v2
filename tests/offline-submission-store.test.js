import { describe, expect, it } from "vitest";
import { createOfflineSubmissionStore } from "../server/offline-submission-store.js";

function createPool() {
  /** @type {string[]} */
  const sql = [];
  const client = {
    async query(/** @type {string} */ statement) {
      sql.push(statement);
      if (statement.includes("read_offline_run_receipt")) {
        return {
          rows: [
            {
              run_id: "offline_run_01J1MOSSWATCH",
              player_id: "user_01MOSS",
              quest_id: "quest_01MOSS123",
              device_installation_hash: "a".repeat(64),
              seed: "MOSS-WATCH-11",
              level_id: "trail-scout",
              labyrinth_number: 4,
              ruleset_revision: "echo-hush-v1",
              content_pack_hash: "b".repeat(64),
              issued_at: new Date("2026-08-01T00:00:00.000Z"),
              play_expires_at: new Date("2026-08-08T00:00:00.000Z"),
              submission_expires_at: new Date("2026-08-10T00:00:00.000Z")
            }
          ]
        };
      }
      if (statement.includes("record_offline_submission")) {
        return {
          rows: [
            {
              state: "recorded",
              recorded_idempotency_key: "offline_submit_01J1MOSSWATCH",
              recorded_accepted: true,
              recorded_outcome: "won",
              recorded_score: 900,
              recorded_moves: 12,
              recorded_elapsed_ms: 30000,
              recorded_replay_result: {
                status: "won",
                seed: "MOSS-WATCH-11",
                score: 900,
                wardensDefeated: 1,
                echoesCollected: 1,
                moves: 12,
                elapsedMs: 30000,
                journalEvents: []
              }
            }
          ]
        };
      }
      if (statement.includes("complete_offline_submission")) {
        return { rows: [{ completed: true }] };
      }
      if (statement.includes("offline_submission_pending_apply")) {
        return { rows: [{ pending: true }] };
      }
      return { rows: [] };
    },
    release() {}
  };
  return {
    sql,
    async query(/** @type {string} */ statement) {
      sql.push(statement);
      if (statement.includes("prune_offline_run_continuity")) {
        return { rows: [{ pruned: 3 }] };
      }
      return { rows: [] };
    },
    connect: async () => client
  };
}

describe("findRejectedRun", () => {
  it("reads the Run's rejected rows under the Explorer tenant", async () => {
    /** @type {{ sql: string, params: unknown[] }[]} */
    const calls = [];
    const client = {
      async query(/** @type {string} */ sql, /** @type {unknown[]} */ params) {
        calls.push({ sql, params });
        return { rows: sql.includes("accepted = FALSE") ? [{ found: 1 }] : [] };
      }
    };
    const pool = {
      async connect() {
        return { query: client.query, release() {} };
      }
    };
    const store = createOfflineSubmissionStore(
      /** @type {never} */ (/** @type {unknown} */ (pool))
    );

    await expect(store.findRejectedRun("user_01MOSS", "run_1")).resolves.toBe(true);
    const lookup = calls.find((call) => call.sql.includes("accepted = FALSE"));
    expect(lookup?.params).toEqual(["run_1"]);
  });
});

describe("Offline submission store", () => {
  it("uses tenant-scoped migration functions and never stores an action log", async () => {
    const pool = createPool();
    const store = createOfflineSubmissionStore(pool);
    const receipt = await store.readReceipt(
      "user_01MOSS",
      "offline_run_01J1MOSSWATCH",
      "a".repeat(64)
    );
    const recorded = await store.recordSubmission("user_01MOSS", {
      idempotencyKey: "offline_submit_01J1MOSSWATCH",
      runId: "offline_run_01J1MOSSWATCH",
      accepted: true,
      outcome: "won",
      score: 900,
      moves: 12,
      elapsedMs: 30000,
      replayResult: {
        status: "won",
        seed: "MOSS-WATCH-11",
        score: 900,
        wardensDefeated: 1,
        echoesCollected: 1,
        moves: 12,
        elapsedMs: 30000,
        journalEvents: []
      }
    });
    await expect(
      store.completeSubmission("user_01MOSS", "offline_submit_01J1MOSSWATCH")
    ).resolves.toBe(true);
    await expect(
      store.pendingApply("user_01MOSS", "offline_submit_01J1MOSSWATCH")
    ).resolves.toBe(true);
    await expect(store.prune()).resolves.toBe(3);

    expect(receipt).toMatchObject({
      playerId: "user_01MOSS",
      questId: "quest_01MOSS123",
      issuedAt: "2026-08-01T00:00:00.000Z"
    });
    expect(recorded).toEqual({
      state: "recorded",
      recorded: {
        idempotencyKey: "offline_submit_01J1MOSSWATCH",
        accepted: true,
        outcome: "won",
        score: 900,
        moves: 12,
        elapsedMs: 30000,
        result: {
          status: "won",
          seed: "MOSS-WATCH-11",
          score: 900,
          wardensDefeated: 1,
          echoesCollected: 1,
          moves: 12,
          elapsedMs: 30000,
          journalEvents: []
        }
      }
    });
    expect(pool.sql.join(" ")).not.toContain("actionLog");
    expect(pool.sql.join(" ")).not.toContain("questionRevisionId");
    expect(pool.sql.join(" ")).toContain("prune_offline_run_continuity");
  });
});

describe("recordSubmission: one outcome per Run", () => {
  /** @param {Record<string, unknown> | null} existing */
  function harness(existing) {
    /** @type {{ sql: string, params: unknown[] }[]} */
    const calls = [];
    const client = {
      async query(/** @type {string} */ sql, /** @type {unknown[]} */ params) {
        calls.push({ sql, params });
        if (sql.includes("FROM offline_pending_submissions")) {
          return { rows: existing ? [existing] : [] };
        }
        return { rows: [] };
      },
      release() {}
    };
    const store = createOfflineSubmissionStore(
      /** @type {never} */ (/** @type {unknown} */ ({ connect: async () => client }))
    );
    return { calls, store };
  }
  const submission = {
    idempotencyKey: "offline_submit_KEYB000001",
    runId: "run_1",
    accepted: false,
    outcome: /** @type {const} */ ("lost"),
    score: 0,
    moves: 0,
    elapsedMs: 0
  };

  it("locks the Run, finds the other key's accepted row, and inserts nothing", async () => {
    const { calls, store } = harness({
      idempotency_key: "offline_submit_KEYA000001",
      accepted: true,
      outcome: "won",
      score: 900,
      moves: 12,
      elapsed_ms: 30000,
      replay_result: { status: "won" },
      receipt_live: true
    });

    await expect(
      store.recordSubmission("user_01MOSS", submission)
    ).resolves.toEqual({
      state: "duplicate",
      recorded: {
        idempotencyKey: "offline_submit_KEYA000001",
        accepted: true,
        outcome: "won",
        score: 900,
        moves: 12,
        elapsedMs: 30000,
        result: { status: "won" }
      }
    });
    const sql = calls.map((call) => call.sql);
    const lock = sql.findIndex((text) => text.includes("pg_advisory_xact_lock"));
    const lookup = sql.findIndex((text) =>
      text.includes("FROM offline_pending_submissions")
    );
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(lookup);
    expect(calls[lock]?.params).toContain("run_1");
    expect(sql.some((text) => text.includes("record_offline_submission"))).toBe(false);
  });

  it("returns a rejected first outcome too", async () => {
    const { store } = harness({
      idempotency_key: "offline_submit_KEYA000001",
      accepted: false,
      outcome: "lost",
      score: 0,
      moves: 0,
      elapsed_ms: 0,
      replay_result: null,
      receipt_live: true
    });

    await expect(
      store.recordSubmission("user_01MOSS", {
        ...submission,
        accepted: true,
        outcome: "won"
      })
    ).resolves.toMatchObject({
      state: "duplicate",
      recorded: { accepted: false, idempotencyKey: "offline_submit_KEYA000001" }
    });
  });

  it("reports no live receipt instead of another key's outcome once the window closes", async () => {
    const { calls, store } = harness({
      idempotency_key: "offline_submit_KEYA000001",
      accepted: true,
      outcome: "won",
      score: 900,
      moves: 12,
      elapsed_ms: 30000,
      replay_result: { status: "won" },
      receipt_live: false
    });

    await expect(
      store.recordSubmission("user_01MOSS", submission)
    ).resolves.toEqual({ state: "no-live-receipt" });
    expect(
      calls.some((call) => call.sql.includes("submission_expires_at > NOW()"))
    ).toBe(true);
    expect(
      calls.some((call) => call.sql.includes("record_offline_submission"))
    ).toBe(false);
  });

  it("falls through to the ledger function when the Run has no other row", async () => {
    const { calls, store } = harness(null);

    await expect(
      store.recordSubmission("user_01MOSS", submission)
    ).rejects.toThrow("no state");
    expect(
      calls.some((call) => call.sql.includes("record_offline_submission"))
    ).toBe(true);
  });
});
