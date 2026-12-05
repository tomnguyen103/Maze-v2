import { execFile } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  parseRequeueArgs,
  requeueDeadWebhooks
} from "../scripts/requeue-dead-webhooks.mjs";

/**
 * @param {Record<string, unknown>[]} initialRows
 */
function createRequeueStoreStub(initialRows = []) {
  const rows = initialRows.map((row) => ({ ...row }));
  /**
   * @param {{ eventId?: string, provider?: string, limit?: number }} [options]
   */
  const matchRows = ({ eventId, provider, limit = 100 } = {}) => {
    const allowedStatuses = eventId ? new Set(["dead", "failed"]) : new Set(["dead"]);
    return rows
      .filter(
        (row) =>
          allowedStatuses.has(String(row.status)) &&
          row.payload !== null &&
          (eventId === undefined || row.event_id === eventId) &&
          (provider === undefined || row.provider === provider)
      )
      .slice(0, limit);
  };

  /** @param {Record<string, unknown>} row */
  const publicRow = (row) => ({
    provider: row.provider,
    event_id: row.event_id,
    event_type: row.event_type,
    status: row.status,
    attempts: row.attempts,
    last_error: row.last_error,
    received_at: row.received_at
  });

  return {
    rows,
    selectRequeueCandidates: vi.fn(async (options = {}) =>
      matchRows(options).map(publicRow)
    ),
    requeue: vi.fn(async (options = {}) => {
      const matched = matchRows(options);
      for (const row of matched) {
        row.status = "failed";
        row.attempts = 0;
        row.last_error = null;
      }
      return matched.map(publicRow);
    })
  };
}

describe("parseRequeueArgs", () => {
  it("US-02.3 accepts --event-id in dry-run mode by default", () => {
    expect(parseRequeueArgs(["--event-id", "evt_dead_1"])).toEqual({
      eventId: "evt_dead_1",
      allDead: false,
      provider: undefined,
      limit: 100,
      apply: false
    });
  });

  it("US-02.3 accepts --all-dead with --provider, --limit, and --apply", () => {
    expect(
      parseRequeueArgs([
        "--all-dead",
        "--provider",
        "stripe",
        "--limit",
        "25",
        "--apply"
      ])
    ).toEqual({
      eventId: undefined,
      allDead: true,
      provider: "stripe",
      limit: 25,
      apply: true
    });
  });

  it("US-02.3 accepts clerk as --provider", () => {
    expect(
      parseRequeueArgs(["--event-id", "evt_clerk_1", "--provider", "clerk"])
    ).toEqual({
      eventId: "evt_clerk_1",
      allDead: false,
      provider: "clerk",
      limit: 100,
      apply: false
    });
  });

  it.each([
    ["empty args", []],
    ["both --event-id and --all-dead", ["--event-id", "evt_1", "--all-dead"]],
    ["missing --event-id value", ["--event-id"]],
    ["flag as --event-id value", ["--event-id", "--apply"]],
    ["invalid --provider", ["--all-dead", "--provider", "paypal"]],
    ["missing --provider value", ["--all-dead", "--provider"]],
    ["--limit below 1", ["--all-dead", "--limit", "0"]],
    ["--limit above 1000", ["--all-dead", "--limit", "1001"]],
    ["non-integer --limit", ["--all-dead", "--limit", "1.5"]],
    ["unknown flag", ["--all-dead", "--unknown"]],
    ["positional arg", ["--all-dead", "extra"]]
  ])("US-02.3 rejects %s", (_label, argv) => {
    expect(() => parseRequeueArgs(argv)).toThrow();
  });
});

describe("requeueDeadWebhooks", () => {
  it("US-02.3 defaults to dry-run using selectRequeueCandidates without mutating", async () => {
    const store = createRequeueStoreStub([
      {
        provider: "stripe",
        event_id: "evt_dead_1",
        event_type: "checkout.session.completed",
        status: "dead",
        attempts: 5,
        last_error: "Error",
        payload: { secret: "tok_do_not_log" },
        received_at: "2026-12-01T00:00:00Z"
      }
    ]);
    /** @type {string[]} */
    const logs = [];

    const outcome = await requeueDeadWebhooks({
      store,
      eventId: "evt_dead_1",
      allDead: false,
      limit: 100,
      apply: false,
      log: (line) => logs.push(line)
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.rows).toHaveLength(1);
    expect(store.selectRequeueCandidates).toHaveBeenCalledWith({
      eventId: "evt_dead_1",
      provider: undefined,
      limit: 100
    });
    expect(store.requeue).not.toHaveBeenCalled();
    expect(store.rows[0].status).toBe("dead");
    expect(store.rows[0].attempts).toBe(5);
    expect(logs.join("\n")).toContain("dry-run");
    expect(logs.join("\n")).not.toContain("tok_do_not_log");
  });

  it("US-02.3 exits 1 when --event-id matches no eligible row", async () => {
    const store = createRequeueStoreStub([
      {
        provider: "stripe",
        event_id: "evt_processed",
        event_type: "checkout.session.completed",
        status: "processed",
        attempts: 1,
        last_error: null,
        payload: null,
        received_at: "2026-12-01T00:00:00Z"
      }
    ]);
    /** @type {string[]} */
    const errors = [];

    const outcome = await requeueDeadWebhooks({
      store,
      eventId: "evt_processed",
      allDead: false,
      limit: 100,
      apply: true,
      errorLog: (line) => errors.push(line)
    });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.rows).toEqual([]);
    expect(errors.join("\n")).toContain("evt_processed");
  });

  it("US-02.3 exits 0 when --all-dead finds no dead rows", async () => {
    const store = createRequeueStoreStub([]);
    /** @type {string[]} */
    const logs = [];

    const outcome = await requeueDeadWebhooks({
      store,
      allDead: true,
      limit: 100,
      apply: true,
      log: (line) => logs.push(line)
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.rows).toEqual([]);
    expect(store.requeue).toHaveBeenCalledWith({
      eventId: undefined,
      provider: undefined,
      limit: 100
    });
  });

  it("US-02.3 resets dead rows when --all-dead --apply runs", async () => {
    const store = createRequeueStoreStub([
      {
        provider: "stripe",
        event_id: "evt_dead_1",
        event_type: "checkout.session.completed",
        status: "dead",
        attempts: 5,
        last_error: "Error",
        payload: { id: "evt_dead_1" },
        received_at: "2026-12-01T00:00:00Z"
      },
      {
        provider: "clerk",
        event_id: "evt_null",
        event_type: "user.deleted",
        status: "dead",
        attempts: 5,
        last_error: "Error",
        payload: null,
        received_at: "2026-12-01T00:00:01Z"
      }
    ]);
    /** @type {string[]} */
    const logs = [];

    const outcome = await requeueDeadWebhooks({
      store,
      allDead: true,
      provider: "stripe",
      limit: 50,
      apply: true,
      log: (line) => logs.push(line)
    });

    expect(outcome.exitCode).toBe(0);
    expect(outcome.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      status: "failed",
      attempts: 0,
      last_error: null
    });
    expect(store.rows[1].status).toBe("dead");
    expect(logs.join("\n")).toContain("requeued");
  });
});

describe("requeue-dead-webhooks CLI exit codes", () => {
  /** @param {string[]} args @param {Record<string, string | undefined>} [env] */
  function runCli(args, env = {}) {
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        ["scripts/requeue-dead-webhooks.mjs", ...args],
        { env: { ...process.env, ...env } },
        (error, stdout, stderr) => {
          resolve({
            code:
              error && typeof error.code === "number" ? error.code : error ? 1 : 0,
            stdout,
            stderr
          });
        }
      );
    });
  }

  it("US-02.3 exits 2 on unknown flags", async () => {
    const result = await runCli(["--all-dead", "--bogus"]);
    expect(result.code).toBe(2);
  });

  it("US-02.3 exits 2 when DATABASE_URL is missing", async () => {
    const result = await runCli(["--all-dead"], { DATABASE_URL: "" });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("DATABASE_URL");
  });
});
