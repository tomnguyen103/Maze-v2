import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { createGuestDemoStore } from "../server/guest-demo-store.js";
import { createRunAccessHandler } from "../server/run-access-route.js";
import {
  FREE_RUN_LIMIT,
  createRunAccessStore
} from "../server/run-access-store.js";

/**
 * In-memory PostgreSQL pool double implementing the `player_access`,
 * `run_access_grants`, and `rate_limit_counters` queries used by
 * `createRunAccessStore` and `createGuestDemoStore`.
 *
 * @param {{ membershipState?: "none" | "active" }} [options]
 */
function createEntitlementPool({ membershipState = "none" } = {}) {
  const access = {
    free_runs_used: 0,
    membership_state: membershipState,
    membership_mode: "test"
  };
  /** @type {Map<string, { run_id: string, seed: string, level_id: string, labyrinth_number: number, grant_source: string }>} */
  const grants = new Map();
  /** @type {Map<string, { window_start: string, count: number }>} */
  const counters = new Map();

  /** @param {string} sql @param {unknown[]} [values] */
  async function runQuery(sql, values = []) {
    if (sql.includes("FROM run_access_grants")) {
      const runId = sql.includes("WHERE player_id = $1\n           AND run_id = $3")
        ? String(values[2])
        : String(values[1]);
      const grant = grants.get(runId);
      return { rows: grant ? [grant] : [] };
    }
    if (sql.includes("INSERT INTO run_access_grants")) {
      const runId = String(values[1]);
      if (!grants.has(runId)) {
        grants.set(runId, {
          run_id: runId,
          seed: String(values[2]),
          level_id: String(values[3]),
          labyrinth_number: Number(values[4]),
          grant_source: sql.includes("'lifetime'") ? "lifetime" : "free"
        });
      }
      return { rows: [] };
    }
    if (sql.includes("UPDATE player_access")) {
      access.free_runs_used += 1;
      return { rows: [access] };
    }
    if (
      sql.includes("FROM player_access") ||
      sql.includes("FROM available_access")
    ) {
      return { rows: [access] };
    }
    if (sql.includes("SELECT NOT EXISTS")) {
      return { rows: [{ deleted: false }] };
    }
    if (sql.includes("INSERT INTO rate_limit_counters")) {
      const key = String(values[0]);
      const windowStart = String(values[1]);
      const count = sql.includes("VALUES ($1, $2, 1") ? 1 : 0;
      if (!counters.has(key)) {
        counters.set(key, { window_start: windowStart, count });
      }
      return { rows: [] };
    }
    if (sql.includes("SELECT window_start, count")) {
      const row = counters.get(String(values[0]));
      return { rows: row ? [row] : [] };
    }
    if (sql.includes("UPDATE rate_limit_counters") && sql.includes("count = 0")) {
      return { rows: [] };
    }
    if (sql.includes("UPDATE rate_limit_counters") && sql.includes("count = count + 1")) {
      const key = String(values[0]);
      const row = counters.get(key) ?? { window_start: String(values[1]), count: 0 };
      row.count += 1;
      counters.set(key, row);
      return { rows: [{ count: row.count }] };
    }
    if (sql.includes("FROM rate_limit_counters")) {
      const row = counters.get(String(values[0]));
      return { rows: row ? [row] : [] };
    }
    return { rows: [] };
  }

  const client = {
    query: runQuery,
    release: () => {}
  };
  return {
    access,
    grants,
    pool: {
      query: runQuery,
      connect: async () => client
    }
  };
}

/**
 * @param {(
 *   request: import("node:http").IncomingMessage,
 *   response: import("node:http").ServerResponse,
 *   next: (() => void) | undefined
 * ) => void | Promise<void>} handler
 * @param {(origin: string) => Promise<void>} callback
 */
async function withServer(handler, callback) {
  const server = createServer((request, response) =>
    handler(request, response, undefined)
  );
  await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(undefined))
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not start.");
  }
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve(undefined)))
    );
  }
}

/** @param {number} index */
function runLocator(index) {
  return {
    runId: `access_pin_0000${index}`,
    seed: `PIN-SEED-${index}`,
    levelId: /** @type {const} */ ("trail-scout"),
    labyrinthNumber: 2
  };
}

describe("H6 / N-09 entitlement pin (§2.6)", () => {
  it("pins FREE_RUN_LIMIT to exactly 3", () => {
    expect(FREE_RUN_LIMIT).toBe(3);
  });

  it("admits 3 free Personal Runs and blocks the 4th when enforcement is on", async () => {
    const { pool } = createEntitlementPool();
    const store = createRunAccessStore(pool);
    const handler = createRunAccessHandler({
      store,
      getUserId: () => "user_free_1",
      enforcementEnabled: true
    });

    await withServer(handler, async (origin) => {
      for (let i = 1; i <= 3; i += 1) {
        const res = await fetch(`${origin}/api/access/runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(runLocator(i))
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
          allowed: true,
          duplicate: false,
          freeRunsRemaining: 3 - i,
          state: i === 3 ? "blocked" : "free",
          enforcementEnabled: true
        });
      }

      const fourth = await fetch(`${origin}/api/access/runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(runLocator(4))
      });
      expect(fourth.status).toBe(200);
      expect(await fourth.json()).toMatchObject({
        allowed: false,
        duplicate: false,
        freeRunsRemaining: 0,
        state: "blocked",
        enforcementEnabled: true
      });
    });

    await expect(store.authorizeRun("user_free_1", runLocator(5))).resolves.toMatchObject({
      allowed: false,
      freeRunsRemaining: 0,
      state: "blocked"
    });
  });

  it("admits the 4th Personal Run when enforcement is off without consuming a grant", async () => {
    const { access, grants, pool } = createEntitlementPool();
    access.free_runs_used = 3;
    const store = createRunAccessStore(pool);
    const handler = createRunAccessHandler({
      store,
      getUserId: () => "user_free_off",
      enforcementEnabled: false
    });

    await withServer(handler, async (origin) => {
      const res = await fetch(`${origin}/api/access/runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(runLocator(4))
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        allowed: true,
        duplicate: false,
        freeRunsRemaining: 0,
        state: "blocked",
        enforcementEnabled: false
      });
    });
    expect(grants.size).toBe(0);
    expect(access.free_runs_used).toBe(3);
  });

  it("admits a Lifetime Member in good standing unlimited times without consuming free Runs", async () => {
    for (const enforcementEnabled of [true, false]) {
      const { access, pool } = createEntitlementPool({ membershipState: "active" });
      const store = createRunAccessStore(pool);
      const handler = createRunAccessHandler({
        store,
        getUserId: () => "user_member_1",
        enforcementEnabled
      });

      await withServer(handler, async (origin) => {
        for (let i = 1; i <= 5; i += 1) {
          const res = await fetch(`${origin}/api/access/runs`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(runLocator(i))
          });
          expect(res.status).toBe(200);
          expect(await res.json()).toMatchObject({
            allowed: true,
            freeRunsRemaining: 3,
            state: "member",
            enforcementEnabled
          });
        }
      });
      expect(access.free_runs_used).toBe(0);
    }
  });

  it("keeps offline continuation read-only via getRunGrant without spending a Run", async () => {
    const { access, pool } = createEntitlementPool();
    const store = createRunAccessStore(pool);

    const granted = await store.authorizeRun("user_offline_1", runLocator(1));
    expect(granted).toMatchObject({ allowed: true, freeRunsRemaining: 2 });

    const offlineGrant = await store.getRunGrant(
      "user_offline_1",
      runLocator(1).runId
    );
    expect(offlineGrant).toMatchObject({
      runId: runLocator(1).runId,
      seed: runLocator(1).seed,
      levelId: "trail-scout",
      labyrinthNumber: 2,
      grantSource: "free"
    });
    expect(access.free_runs_used).toBe(1);
  });

  it("keeps one guest Run free and enforces/allows the 2nd according to guestDemoEnforcementEnabled", async () => {
    for (const guestDemoEnforcementEnabled of [true, false]) {
      const { pool } = createEntitlementPool();
      const guestStore = createGuestDemoStore(pool, {
        today: () => "2026-11-29"
      });
      const handler = createRunAccessHandler({
        store: createRunAccessStore(pool),
        guestStore,
        addressHashFor: () => "a".repeat(64),
        getUserId: () => null,
        guestDemoEnforcementEnabled
      });

      await withServer(handler, async (origin) => {
        const first = await fetch(`${origin}/api/access/guest-runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(runLocator(1))
        });
        expect(first.status).toBe(200);
        expect(await first.json()).toMatchObject({
          allowed: true,
          state: "guest-demo",
          guestDemoEnforcementEnabled
        });

        const second = await fetch(`${origin}/api/access/guest-runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(runLocator(2))
        });
        expect(second.status).toBe(200);
        expect(await second.json()).toMatchObject({
          allowed: !guestDemoEnforcementEnabled,
          state: "guest-demo",
          guestDemoEnforcementEnabled
        });
      });
    }
  });

  it("keeps Daily, First Light, and Tactics Lab outside /api/access/runs entitlement gates", () => {
    const handler = createRunAccessHandler({
      store: {
        getAccess: async () => ({ freeRunsRemaining: 0, state: "blocked" }),
        authorizeRun: async () => ({
          allowed: false,
          duplicate: false,
          freeRunsRemaining: 0,
          state: "blocked"
        })
      },
      getUserId: () => "user_blocked",
      enforcementEnabled: true
    });
    for (const url of [
      "/api/daily/leaderboard",
      "/api/daily/scores",
      "/api/question"
    ]) {
      let passedThrough = false;
      void handler(
        /** @type {any} */ ({ url, method: "GET" }),
        /** @type {any} */ ({}),
        () => {
          passedThrough = true;
        }
      );
      expect(passedThrough, url).toBe(true);
    }
  });
});

describe("B-118 refunded or disputed Explorer keeps the free Runs that remain", () => {
  it.each(["refunded", "disputed"])(
    "admits a %s Explorer with free Runs left and blocks at the limit",
    async (membershipState) => {
      for (const enforcementEnabled of [true, false]) {
        const { access, pool } = createEntitlementPool();
        Object.assign(access, { membership_state: membershipState });
        const store = createRunAccessStore(pool);
        const handler = createRunAccessHandler({
          store,
          getUserId: () => "user_refunded_1",
          enforcementEnabled
        });

        await expect(store.getAccess("user_refunded_1")).resolves.toEqual({
          freeRunsRemaining: 3,
          state: "free"
        });
        await withServer(handler, async (origin) => {
          const res = await fetch(`${origin}/api/access/runs`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(runLocator(1))
          });
          expect(res.status).toBe(200);
          expect(await res.json()).toMatchObject({
            allowed: true,
            state: "free",
            enforcementEnabled
          });
        });

        access.free_runs_used = FREE_RUN_LIMIT;
        await expect(store.getAccess("user_refunded_1")).resolves.toEqual({
          freeRunsRemaining: 0,
          state: "membership-blocked"
        });
        if (enforcementEnabled) {
          await expect(
            store.authorizeRun("user_refunded_1", runLocator(2))
          ).resolves.toMatchObject({
            allowed: false,
            state: "membership-blocked"
          });
        }
      }
    }
  );
});
