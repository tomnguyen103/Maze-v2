import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { normalizeDatabaseConnectionString } from "../server/database.js";
import { createGeneration2StartCheck } from "../server/generation-2-start-check.js";

const databaseUrl = process.env.DATABASE_URL ?? "";
const runIntegration =
  process.env.RUN_DATABASE_INTEGRATION === "1" && Boolean(databaseUrl);
/** @type {Pool | null} */
let pool = null;

describe.runIf(runIntegration)("Generation 2 start check on PostgreSQL", () => {
  beforeAll(() => {
    pool = new Pool({
      connectionString: normalizeDatabaseConnectionString(databaseUrl),
      max: 1
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("reads absent on a database at migration 0037", async () => {
    if (!pool) throw new Error("Database pool was not initialized.");
    const lane = pool;
    // Missing tables also read "absent", so prove the lane is migrated first.
    const tables = await lane.query(
      `SELECT to_regclass('public.score_entries') IS NOT NULL
          AND to_regclass('public.verified_daily_submissions') IS NOT NULL
          AND to_regclass('public.verified_daily_entries') IS NOT NULL AS migrated`
    );
    expect(tables.rows[0].migrated).toBe(true);
    const check = createGeneration2StartCheck({ query: (sql) => lane.query(sql) });
    expect(await check.read()).toBe("absent");
  });
});
